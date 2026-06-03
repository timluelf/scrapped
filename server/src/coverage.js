// The orchestrator: decides who to contact, escalates when nobody answers, and
// closes out the shift the moment someone accepts.
import { nanoid } from 'nanoid';
import { db, save, findEmployee } from './db.js';
import { interpret, openingMessage } from './ai.js';
import { sendSms } from './sms.js';

const ESCALATION_SECONDS = Number(process.env.ESCALATION_SECONDS ?? 300);
const WAVE_SIZE = Math.max(1, Number(process.env.OUTREACH_WAVE_SIZE ?? 1));
const MANAGER_PHONE = process.env.MANAGER_PHONE;

const timers = new Map(); // coverageId -> timeout handle

function managerNote(coverage, text) {
  coverage.managerNotes.push({ at: new Date().toISOString(), text });
}

async function notifyManager(coverage, text) {
  managerNote(coverage, text);
  if (MANAGER_PHONE) {
    await sendSms(MANAGER_PHONE, text, { coverageId: coverage.id, kind: 'manager' });
  }
}

function eligible(shift) {
  return db()
    .employees.filter((e) => e.active && (!shift.role || e.role === shift.role))
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
}

export async function createCoverage(shift) {
  const coverage = {
    id: nanoid(8),
    status: 'open',
    shift,
    createdAt: new Date().toISOString(),
    filledBy: null,
    outreach: [],
    managerNotes: [],
  };
  db().coverage.unshift(coverage);
  save();
  await contactNextWave(coverage);
  return coverage;
}

// Contact the next batch of people who haven't been reached yet.
export async function contactNextWave(coverage) {
  if (coverage.status !== 'open') return;
  const alreadyContacted = new Set(coverage.outreach.map((o) => o.employeeId));
  const next = eligible(coverage.shift)
    .filter((e) => !alreadyContacted.has(e.id))
    .slice(0, WAVE_SIZE);

  if (next.length === 0) {
    // Nobody left to ask.
    if (!coverage.outreach.some((o) => o.status === 'accepted')) {
      coverage.status = 'exhausted';
      save();
      await notifyManager(
        coverage,
        `⚠️ No one available to cover ${coverage.shift.role} on ${coverage.shift.date || 'the requested shift'}. ${coverage.outreach.length} people contacted, all unavailable.`,
      );
    }
    return;
  }

  for (const emp of next) {
    const text = await openingMessage(coverage.shift, emp);
    const o = {
      employeeId: emp.id,
      name: emp.name,
      phone: emp.phone,
      status: 'contacted',
      contactedAt: new Date().toISOString(),
      conversation: [{ role: 'assistant', text, at: new Date().toISOString() }],
    };
    coverage.outreach.push(o);
    await sendSms(emp.phone, text, { coverageId: coverage.id, employeeId: emp.id });
  }
  save();
  armEscalation(coverage);
}

function armEscalation(coverage) {
  clearTimer(coverage.id);
  if (ESCALATION_SECONDS <= 0) return;
  const handle = setTimeout(() => {
    if (coverage.status === 'open') contactNextWave(coverage).catch((e) => console.error(e));
  }, ESCALATION_SECONDS * 1000);
  timers.set(coverage.id, handle);
}

function clearTimer(id) {
  const h = timers.get(id);
  if (h) clearTimeout(h);
  timers.delete(id);
}

// Manual "contact next person now" from the dashboard.
export async function escalate(coverage) {
  if (coverage.status !== 'open') return;
  await contactNextWave(coverage);
}

export async function cancelCoverage(coverage) {
  if (coverage.status !== 'open') return;
  coverage.status = 'cancelled';
  clearTimer(coverage.id);
  save();
}

// Find the open shift this employee is currently being asked about.
export function activeOutreachForEmployee(employeeId) {
  for (const coverage of db().coverage) {
    if (coverage.status !== 'open') continue;
    const o = coverage.outreach.find(
      (x) => x.employeeId === employeeId && !['declined'].includes(x.status),
    );
    if (o) return { coverage, outreach: o };
  }
  return null;
}

// An employee texted back.
export async function handleInbound(employee, text) {
  const match = activeOutreachForEmployee(employee.id);
  if (!match) {
    // They texted but we have nothing open for them — politely no-op.
    await sendSms(employee.phone, `Thanks ${employee.name.split(' ')[0]} — there's no open shift on our end right now.`, {
      employeeId: employee.id,
    });
    return null;
  }
  const { coverage, outreach } = match;
  outreach.conversation.push({ role: 'employee', text, at: new Date().toISOString() });

  const result = await interpret(coverage.shift, employee, outreach.conversation);
  outreach.conversation.push({ role: 'assistant', text: result.reply, at: new Date().toISOString() });
  outreach.status = result.outcome;
  if (result.outcome === 'partial') {
    outreach.partial = { from: result.available_from, to: result.available_to };
  }
  if (result.manager_note) managerNote(coverage, `${employee.name}: ${result.manager_note}`);

  await sendSms(employee.phone, result.reply, { coverageId: coverage.id, employeeId: employee.id });

  if (result.outcome === 'accepted') {
    await fillShift(coverage, employee);
  } else if (['declined', 'partial', 'question', 'unclear'].includes(result.outcome)) {
    // A hard no means move on; partials/questions wait for the manager but we
    // still keep looking so the shift isn't blocked.
    if (result.outcome === 'declined') await contactNextWave(coverage);
  }
  save();
  return { coverage, outreach, result };
}

async function fillShift(coverage, employee) {
  coverage.status = 'filled';
  coverage.filledBy = employee.id;
  coverage.filledAt = new Date().toISOString();
  clearTimer(coverage.id);

  await notifyManager(
    coverage,
    `✅ ${employee.name} accepted the ${coverage.shift.role} shift${coverage.shift.date ? ` on ${coverage.shift.date}` : ''}. Coverage confirmed.`,
  );

  // Let anyone else we were actively asking know it's handled.
  for (const o of coverage.outreach) {
    if (o.employeeId === employee.id) continue;
    if (['contacted', 'question', 'unclear', 'partial'].includes(o.status)) {
      const emp = findEmployee(o.employeeId);
      const closer = `Thanks ${o.name.split(' ')[0]} — this one's covered now. Appreciate you!`;
      o.conversation.push({ role: 'assistant', text: closer, at: new Date().toISOString() });
      o.status = 'closed';
      if (emp) await sendSms(emp.phone, closer, { coverageId: coverage.id, employeeId: emp.id });
    }
  }
  save();
}
