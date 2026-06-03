import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nanoid } from 'nanoid';

import { db, save, load, findEmployee, findEmployeeByPhone, findCoverage } from './db.js';
import { aiEnabled } from './ai.js';
import { smsLive, outbox } from './sms.js';
import { createCoverage, cancelCoverage, escalate, handleInbound } from './coverage.js';

load();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false })); // Twilio posts form-encoded

const PORT = process.env.PORT || 4000;
const __dirname = dirname(fileURLToPath(import.meta.url));

// ---- meta ----
app.get('/api/health', (req, res) => {
  res.json({ ok: true, aiEnabled, smsLive });
});

// ---- full state for the dashboard ----
app.get('/api/state', (req, res) => {
  res.json({
    employees: db().employees,
    coverage: db().coverage,
    outbox,
    config: { aiEnabled, smsLive },
  });
});

// ---- employees ----
app.post('/api/employees', (req, res) => {
  const { name, phone, role, priority } = req.body || {};
  if (!name || !phone || !role) return res.status(400).json({ error: 'name, phone, role required' });
  const emp = { id: `e${nanoid(6)}`, name, phone, role, priority: Number(priority) || 99, active: true };
  db().employees.push(emp);
  save();
  res.json(emp);
});

app.put('/api/employees/:id', (req, res) => {
  const emp = findEmployee(req.params.id);
  if (!emp) return res.status(404).json({ error: 'not found' });
  const { name, phone, role, priority, active } = req.body || {};
  if (name !== undefined) emp.name = name;
  if (phone !== undefined) emp.phone = phone;
  if (role !== undefined) emp.role = role;
  if (priority !== undefined) emp.priority = Number(priority) || 99;
  if (active !== undefined) emp.active = !!active;
  save();
  res.json(emp);
});

app.delete('/api/employees/:id', (req, res) => {
  const i = db().employees.findIndex((e) => e.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'not found' });
  const [removed] = db().employees.splice(i, 1);
  save();
  res.json(removed);
});

// ---- coverage ----
app.post('/api/coverage', async (req, res) => {
  const { role, location, date, start, end, notes } = req.body || {};
  if (!role) return res.status(400).json({ error: 'role required' });
  try {
    const coverage = await createCoverage({ role, location, date, start, end, notes });
    res.json(coverage);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/coverage/:id/escalate', async (req, res) => {
  const coverage = findCoverage(req.params.id);
  if (!coverage) return res.status(404).json({ error: 'not found' });
  await escalate(coverage);
  res.json(coverage);
});

app.post('/api/coverage/:id/cancel', async (req, res) => {
  const coverage = findCoverage(req.params.id);
  if (!coverage) return res.status(404).json({ error: 'not found' });
  await cancelCoverage(coverage);
  res.json(coverage);
});

// ---- inbound: real Twilio webhook ----
// Point your Twilio number's "A message comes in" webhook here (POST).
app.post('/sms/webhook', async (req, res) => {
  const from = req.body.From;
  const body = req.body.Body;
  // Ack Twilio immediately with empty TwiML; we reply asynchronously via REST.
  res.set('Content-Type', 'text/xml').send('<Response></Response>');

  const employee = findEmployeeByPhone(from);
  if (!employee) {
    console.warn(`[inbound] unknown sender ${from}`);
    return;
  }
  try {
    await handleInbound(employee, body || '');
  } catch (err) {
    console.error('[inbound] error:', err);
  }
});

// ---- inbound: simulation (dashboard "reply as employee") ----
app.post('/api/simulate-inbound', async (req, res) => {
  const { employeeId, phone, body } = req.body || {};
  const employee = employeeId ? findEmployee(employeeId) : findEmployeeByPhone(phone);
  if (!employee) return res.status(404).json({ error: 'employee not found' });
  if (!body) return res.status(400).json({ error: 'body required' });
  try {
    const result = await handleInbound(employee, body);
    res.json(result || { ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ---- serve the built frontend in production ----
const webDist = join(__dirname, '..', '..', 'web', 'dist');
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (req, res) => res.sendFile(join(webDist, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`ShiftFill server on :${PORT}  (AI: ${aiEnabled ? 'live' : 'fallback'}, SMS: ${smsLive ? 'live' : 'sim'})`);
});
