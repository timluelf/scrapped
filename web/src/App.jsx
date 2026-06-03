import React, { useEffect, useState, useCallback } from 'react';
import { api } from './api.js';

const OUTCOME_LABELS = {
  contacted: 'Waiting…',
  accepted: 'Accepted',
  declined: 'Declined',
  partial: 'Partial',
  question: 'Asked a question',
  unclear: 'Unclear',
  closed: 'Covered elsewhere',
};

export default function App() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('coverage');
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setData(await api.state());
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  if (!data) {
    return <div className="loading">{error ? `Can't reach the server: ${error}` : 'Loading…'}</div>;
  }

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="logo">▰</span>
          <div>
            <h1>ShiftFill</h1>
            <p className="tagline">Someone called off. We'll text the right people.</p>
          </div>
        </div>
        <div className="modes">
          <ModeBadge on={data.config.aiEnabled} onLabel="AI: live" offLabel="AI: fallback" />
          <ModeBadge on={data.config.smsLive} onLabel="SMS: live" offLabel="SMS: simulated" />
        </div>
      </header>

      <nav className="tabs">
        <button className={tab === 'coverage' ? 'active' : ''} onClick={() => setTab('coverage')}>
          Coverage
        </button>
        <button className={tab === 'roster' ? 'active' : ''} onClick={() => setTab('roster')}>
          Roster <span className="count">{data.employees.length}</span>
        </button>
      </nav>

      {error && <div className="error-banner">{error}</div>}

      {tab === 'coverage' ? (
        <CoverageView data={data} refresh={refresh} />
      ) : (
        <RosterView data={data} refresh={refresh} />
      )}
    </div>
  );
}

function ModeBadge({ on, onLabel, offLabel }) {
  return <span className={`badge ${on ? 'live' : 'sim'}`}>{on ? onLabel : offLabel}</span>;
}

/* ---------------- Coverage ---------------- */

function CoverageView({ data, refresh }) {
  const roles = [...new Set(data.employees.map((e) => e.role))];
  return (
    <div className="grid">
      <section className="panel">
        <h2>Need coverage</h2>
        <NeedCoverageForm roles={roles} onDone={refresh} />
      </section>
      <section className="panel wide">
        <h2>Active &amp; recent</h2>
        {data.coverage.length === 0 && <p className="empty">No coverage requests yet. Start one on the left.</p>}
        <div className="cards">
          {data.coverage.map((c) => (
            <CoverageCard key={c.id} coverage={c} simMode={!data.config.smsLive} refresh={refresh} />
          ))}
        </div>
      </section>
    </div>
  );
}

function NeedCoverageForm({ roles, onDone }) {
  const [form, setForm] = useState({ role: roles[0] || '', location: '', date: '', start: '', end: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.needCoverage(form);
      setForm({ ...form, notes: '' });
      onDone();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form">
      <label>
        Role
        <input list="roles" value={form.role} onChange={set('role')} placeholder="CNA" required />
        <datalist id="roles">
          {roles.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      </label>
      <label>
        Location
        <input value={form.location} onChange={set('location')} placeholder="Westview" />
      </label>
      <div className="row">
        <label>
          Date
          <input value={form.date} onChange={set('date')} placeholder="tonight" />
        </label>
        <label>
          Start
          <input value={form.start} onChange={set('start')} placeholder="6p" />
        </label>
        <label>
          End
          <input value={form.end} onChange={set('end')} placeholder="10p" />
        </label>
      </div>
      <label>
        Notes
        <input value={form.notes} onChange={set('notes')} placeholder="No overtime triggered" />
      </label>
      <button className="primary big" disabled={busy}>
        {busy ? 'Reaching out…' : '📣 Fill this shift'}
      </button>
    </form>
  );
}

function CoverageCard({ coverage, simMode, refresh }) {
  const statusClass = {
    open: 'open',
    filled: 'filled',
    cancelled: 'cancelled',
    exhausted: 'exhausted',
  }[coverage.status];

  const filledBy = coverage.outreach.find((o) => o.employeeId === coverage.filledBy);

  async function act(fn) {
    try {
      await fn();
      refresh();
    } catch (e) {
      alert(e.message);
    }
  }

  return (
    <div className={`card ${statusClass}`}>
      <div className="card-head">
        <div>
          <strong>{coverage.shift.role}</strong>{' '}
          <span className="muted">
            {[coverage.shift.location, coverage.shift.date, coverage.shift.start && `${coverage.shift.start}–${coverage.shift.end}`]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <span className={`status-pill ${statusClass}`}>{coverage.status}</span>
      </div>
      {coverage.shift.notes && <p className="notes">“{coverage.shift.notes}”</p>}

      {coverage.status === 'filled' && filledBy && (
        <div className="filled-banner">✅ Covered by {filledBy.name}</div>
      )}

      <div className="outreach">
        {coverage.outreach.map((o) => (
          <OutreachThread key={o.employeeId} o={o} simMode={simMode && coverage.status === 'open'} refresh={refresh} />
        ))}
      </div>

      {coverage.managerNotes.length > 0 && (
        <div className="mgr-notes">
          <span className="mgr-head">Manager updates</span>
          {coverage.managerNotes.map((n, i) => (
            <div key={i} className="mgr-note">
              {n.text}
            </div>
          ))}
        </div>
      )}

      {coverage.status === 'open' && (
        <div className="card-actions">
          <button onClick={() => act(() => api.escalate(coverage.id))}>Contact next person</button>
          <button className="ghost" onClick={() => act(() => api.cancel(coverage.id))}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

function OutreachThread({ o, simMode, refresh }) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(e) {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    try {
      await api.simulateInbound(o.employeeId, reply.trim());
      setReply('');
      refresh();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  const canReply = simMode && !['declined', 'closed', 'accepted'].includes(o.status);

  return (
    <div className="thread">
      <div className="thread-head">
        <span className="who">{o.name}</span>
        <span className={`outcome ${o.status}`}>{OUTCOME_LABELS[o.status] || o.status}</span>
      </div>
      <div className="bubbles">
        {o.conversation.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.text}
          </div>
        ))}
      </div>
      {canReply && (
        <form className="reply" onSubmit={send}>
          <input
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder={`Reply as ${o.name.split(' ')[0]}… (e.g. "yes", "only till 9", "can't tonight")`}
          />
          <button disabled={busy}>{busy ? '…' : 'Send'}</button>
        </form>
      )}
    </div>
  );
}

/* ---------------- Roster ---------------- */

function RosterView({ data, refresh }) {
  return (
    <div className="grid">
      <section className="panel">
        <h2>Add someone</h2>
        <AddEmployeeForm onDone={refresh} />
      </section>
      <section className="panel wide">
        <h2>Team</h2>
        <table className="roster">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Phone</th>
              <th>Priority</th>
              <th>Active</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.employees.map((e) => (
              <EmployeeRow key={e.id} e={e} refresh={refresh} />
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function AddEmployeeForm({ onDone }) {
  const [form, setForm] = useState({ name: '', phone: '', role: '', priority: 5 });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    try {
      await api.addEmployee(form);
      setForm({ name: '', phone: '', role: form.role, priority: 5 });
      onDone();
    } catch (err) {
      alert(err.message);
    }
  }
  return (
    <form onSubmit={submit} className="form">
      <label>
        Name
        <input value={form.name} onChange={set('name')} placeholder="Sarah Chen" required />
      </label>
      <label>
        Phone
        <input value={form.phone} onChange={set('phone')} placeholder="+15551234567" required />
      </label>
      <div className="row">
        <label>
          Role
          <input value={form.role} onChange={set('role')} placeholder="CNA" required />
        </label>
        <label>
          Priority
          <input type="number" min="1" value={form.priority} onChange={set('priority')} />
        </label>
      </div>
      <button className="primary">Add to roster</button>
    </form>
  );
}

function EmployeeRow({ e, refresh }) {
  async function toggle() {
    await api.updateEmployee(e.id, { active: !e.active });
    refresh();
  }
  async function remove() {
    if (!confirm(`Remove ${e.name}?`)) return;
    await api.removeEmployee(e.id);
    refresh();
  }
  return (
    <tr className={e.active ? '' : 'inactive'}>
      <td>{e.name}</td>
      <td>{e.role}</td>
      <td className="muted">{e.phone}</td>
      <td>{e.priority}</td>
      <td>
        <button className="toggle" onClick={toggle}>
          {e.active ? '✓' : '—'}
        </button>
      </td>
      <td>
        <button className="ghost small" onClick={remove}>
          Remove
        </button>
      </td>
    </tr>
  );
}
