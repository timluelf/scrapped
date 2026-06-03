// Sends texts. Real Twilio when configured; otherwise a simulated outbox the
// dashboard renders, so the whole flow works with zero credentials.
import twilio from 'twilio';

const sid = process.env.TWILIO_ACCOUNT_SID;
const token = process.env.TWILIO_AUTH_TOKEN;
const from = process.env.TWILIO_FROM_NUMBER;

export const smsLive = !!(sid && token && from);
const client = smsLive ? twilio(sid, token) : null;

// Every message we send is also recorded here so the UI can show the live
// transcript (and, in sim mode, this is the only "delivery").
export const outbox = [];

export async function sendSms(to, body, meta = {}) {
  const record = {
    id: `m${Date.now()}${Math.floor(Math.random() * 1000)}`,
    to,
    body,
    at: new Date().toISOString(),
    live: smsLive,
    ...meta,
  };
  outbox.push(record);
  if (outbox.length > 500) outbox.shift();

  if (smsLive) {
    try {
      await client.messages.create({ to, from, body });
    } catch (err) {
      record.error = err.message;
      console.error(`[sms] failed to ${to}:`, err.message);
    }
  } else {
    console.log(`[sms:sim] -> ${to}: ${body}`);
  }
  return record;
}
