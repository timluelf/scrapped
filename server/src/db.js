// Tiny JSON-file-backed store. No database to set up — the whole point of this
// product is low setup friction, and that starts with the dev experience.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const DB_PATH = join(DATA_DIR, 'db.json');

function seed() {
  return {
    employees: [
      { id: 'e1', name: 'Sarah Chen', phone: '+15550100', role: 'CNA', priority: 1, active: true },
      { id: 'e2', name: 'Marcus Webb', phone: '+15550101', role: 'CNA', priority: 2, active: true },
      { id: 'e3', name: 'Priya Nair', phone: '+15550102', role: 'CNA', priority: 3, active: true },
      { id: 'e4', name: 'Devon Hayes', phone: '+15550103', role: 'RN', priority: 1, active: true },
      { id: 'e5', name: 'Tasha Brooks', phone: '+15550104', role: 'CNA', priority: 4, active: true },
    ],
    coverage: [],
  };
}

let state;

export function load() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(DB_PATH)) {
    try {
      state = JSON.parse(readFileSync(DB_PATH, 'utf8'));
    } catch {
      state = seed();
    }
  } else {
    state = seed();
    save();
  }
  return state;
}

export function save() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(DB_PATH, JSON.stringify(state, null, 2));
}

export function db() {
  if (!state) load();
  return state;
}

// --- employee helpers ---
export function findEmployee(id) {
  return db().employees.find((e) => e.id === id);
}

export function findEmployeeByPhone(phone) {
  const norm = (p) => (p || '').replace(/[^\d+]/g, '');
  return db().employees.find((e) => norm(e.phone) === norm(phone));
}

// --- coverage helpers ---
export function findCoverage(id) {
  return db().coverage.find((c) => c.id === id);
}
