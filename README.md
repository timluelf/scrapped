# ShiftFill

**An AI shift-coverage assistant.** Someone calls off — instead of a manager
texting 14 people by hand, ShiftFill figures out who to ask, texts them
conversationally, handles the replies ("only till 9", "already over 40",
"can't tonight but free tomorrow"), and confirms the replacement. It updates the
manager and stops the moment the shift is covered.

It deliberately does **not** try to replace scheduling, payroll, HR, or
timekeeping. It solves exactly one unbelievably annoying workflow: *fill the
damn shift.*

## How it works

1. Manager hits **Need Coverage** with the role + shift details.
2. ShiftFill picks eligible people (role match, sorted by priority) and texts the
   first wave.
3. Employees reply by text. The **AI conversational layer** reads each reply,
   writes a human response, and classifies the outcome (accept / decline /
   partial / question / unclear).
4. No answer in time → it **escalates** to the next person automatically.
5. First acceptance **fills the shift**, notifies the manager, and tells everyone
   else it's handled.

## Architecture

```
web/      React + Vite dashboard (roster, "Need Coverage", live transcripts)
server/   Node + Express
  ai.js         Anthropic SDK — interprets replies & writes the texts (forced
                tool-use for reliable structured output)
  sms.js        Twilio for real SMS (simulated outbox when unconfigured)
  coverage.js   Orchestration: who to contact, escalation, fill-and-notify
  db.js         JSON-file store (no database to set up)
  index.js      REST API + Twilio inbound webhook
```

## Run it

```bash
npm install
cp .env.example .env     # optional — it runs with zero credentials
npm run dev              # server on :4000, dashboard on :5173
```

Open http://localhost:5173.

### Modes (it works with nothing configured)

| Capability | Configured | Not configured |
|---|---|---|
| Replies | `ANTHROPIC_API_KEY` → real model writes/classifies | keyword fallback interpreter |
| Texting | Twilio creds → real SMS | **simulation**: outbound texts shown in-app, and you reply on behalf of each employee right in the dashboard |

So out of the box (no keys) you can click **Need Coverage**, watch the outreach
texts appear, type replies as "Sarah", and see the shift get filled — the whole
loop, end to end.

### Going live with real SMS

1. Set `ANTHROPIC_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
   `TWILIO_FROM_NUMBER` in `.env`.
2. Expose the server (e.g. `ngrok http 4000`) and point your Twilio number's
   **"A message comes in"** webhook at `https://<host>/sms/webhook` (POST).
3. Make sure each employee's `phone` is in E.164 format (`+1...`).

### Config knobs (`.env`)

- `ANTHROPIC_MODEL` — defaults to `claude-opus-4-8`.
- `ESCALATION_SECONDS` — wait before auto-escalating (0 = manual only).
- `OUTREACH_WAVE_SIZE` — how many people to text per wave.
- `MANAGER_PHONE` — texts the manager on fill / when nobody's available.

## Status

MVP. Single-tenant, in-process timers, JSON storage — built to prove the
workflow, not to scale yet. Natural next steps: schedule import, per-org auth,
overtime/availability rules, and a real datastore.
