// The conversational brain. Given the shift context and the back-and-forth with
// one employee, it decides (a) what to text back and (b) what the outcome was,
// so the orchestrator can act on it.
import Anthropic from '@anthropic-ai/sdk';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-4-8';
const hasKey = !!process.env.ANTHROPIC_API_KEY;
const client = hasKey ? new Anthropic() : null;

export const aiEnabled = hasKey;

// Outcomes the orchestrator knows how to handle.
export const OUTCOMES = ['accepted', 'declined', 'partial', 'question', 'unclear'];

const SYSTEM = `You are ShiftFill, an assistant that texts hourly employees to cover an open shift.
You are warm, brief, and human — like a good shift manager, not a corporate bot. Texts are 1-2 short sentences, no emoji unless the employee uses them first.

Your job each turn: read the conversation and the shift details, then decide what to text back and classify the employee's latest message.

Outcomes:
- accepted: they can work the full shift as offered.
- partial: they can help but not the whole shift (e.g. "only till 9", "I can do the first half"). Capture the window in available_from / available_to when stated.
- declined: they can't or won't take it.
- question: they asked something before deciding (pay, overtime, who else is on, etc.) — answer if you can from the shift details, otherwise say you'll check with the manager.
- unclear: you genuinely can't tell what they mean — ask one short clarifying question.

Never promise overtime, pay rates, or anything not in the shift details. If asked something you don't know, say you'll check with the manager and set a manager_note.
When they accept, confirm warmly and tell them the manager will be notified.`;

const TOOL = {
  name: 'record_response',
  description: 'Record the reply to send and the classified outcome of the employee message.',
  input_schema: {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'The SMS to send back to the employee.' },
      outcome: { type: 'string', enum: OUTCOMES },
      available_from: { type: 'string', description: 'If partial, start time they offered (free text, e.g. "6p"). Empty if N/A.' },
      available_to: { type: 'string', description: 'If partial, end time they offered (e.g. "9p"). Empty if N/A.' },
      manager_note: { type: 'string', description: 'Anything the manager should know (a question you could not answer, a caveat). Empty if none.' },
    },
    required: ['reply', 'outcome'],
  },
};

function shiftBlurb(shift) {
  const parts = [
    `${shift.role} needed`,
    shift.location && `at ${shift.location}`,
    shift.date && `on ${shift.date}`,
    shift.start && shift.end && `from ${shift.start} to ${shift.end}`,
    shift.notes && `Notes: ${shift.notes}`,
  ].filter(Boolean);
  return parts.join(' ');
}

/**
 * @param {object} shift   shift details
 * @param {object} employee  { name, role }
 * @param {Array<{role:'employee'|'assistant', text:string}>} conversation
 * @returns {Promise<{reply,outcome,available_from,available_to,manager_note}>}
 */
export async function interpret(shift, employee, conversation) {
  if (!client) return keywordInterpret(shift, employee, conversation);

  const messages = [
    {
      role: 'user',
      content: `Shift: ${shiftBlurb(shift)}\nEmployee: ${employee.name} (${employee.role})\n\nConversation so far:\n${conversation
        .map((m) => `${m.role === 'employee' ? employee.name : 'You'}: ${m.text}`)
        .join('\n')}\n\nDecide the reply and outcome.`,
    },
  ];

  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    tools: [TOOL],
    tool_choice: { type: 'tool', name: 'record_response' },
    messages,
  });

  const block = res.content.find((b) => b.type === 'tool_use');
  if (!block) return keywordInterpret(shift, employee, conversation);
  const out = block.input;
  return {
    reply: out.reply,
    outcome: OUTCOMES.includes(out.outcome) ? out.outcome : 'unclear',
    available_from: out.available_from || '',
    available_to: out.available_to || '',
    manager_note: out.manager_note || '',
  };
}

// The opening outreach text — also AI-written when available, so it sounds human.
export async function openingMessage(shift, employee) {
  const fallback = `Hi ${employee.name.split(' ')[0]}, ${shiftBlurb(shift)}. Any chance you can cover? Reply here either way — thanks!`;
  if (!client) return fallback;
  try {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 300,
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages: [
        {
          role: 'user',
          content: `Write the FIRST text reaching out to ${employee.name} to ask them to cover this shift. One or two sentences, friendly, ask them to reply either way.\n\nShift: ${shiftBlurb(shift)}\n\nReply with only the text message, nothing else.`,
        },
      ],
    });
    const text = res.content.find((b) => b.type === 'text')?.text?.trim();
    return text || fallback;
  } catch {
    return fallback;
  }
}

// --- Fallback when no ANTHROPIC_API_KEY: crude but keeps the demo flowing. ---
function keywordInterpret(shift, employee, conversation) {
  const last = (conversation.filter((m) => m.role === 'employee').pop()?.text || '').toLowerCase();
  const first = employee.name.split(' ')[0];

  // Order matters: check the specific signals (decline, partial) before the broad
  // "yes/I can" accept, so "I can only do until 9" reads as partial, not accept.
  if (/\b(no|can'?t|cant|unable|sorry|busy|already over|over 40)\b/.test(last)) {
    return { reply: `No worries ${first}, thanks for the quick reply!`, outcome: 'declined', available_from: '', available_to: '', manager_note: '' };
  }
  if (/\b(until|till|til|only|half|after|before|tomorrow)\b|by \d/.test(last)) {
    return { reply: `That still helps — I'll pass it to the manager and see if we can make it work.`, outcome: 'partial', available_from: '', available_to: '', manager_note: `Partial availability: "${last}"` };
  }
  if (last.includes('?') || /\b(pay|overtime|ot|who|how much|where)\b/.test(last)) {
    return { reply: `Good question — let me check with the manager and get right back to you.`, outcome: 'question', available_from: '', available_to: '', manager_note: `Asked: "${last}"` };
  }
  if (/\b(yes|yep|yeah|sure|i can|i'?ll take|i'?ll do|got it|ok|okay|sounds good)\b|👍/.test(last)) {
    return { reply: `Awesome, thank you ${first}! You're on for the shift — I'll let the manager know.`, outcome: 'accepted', available_from: '', available_to: '', manager_note: '' };
  }
  return { reply: `Sorry ${first}, just to confirm — are you able to take the shift?`, outcome: 'unclear', available_from: '', available_to: '', manager_note: '' };
}
