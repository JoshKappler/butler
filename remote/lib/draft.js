// Turns what Josh said ("tell the package room my Amazon box is missing")
// into an email he approves before anything is sent.
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['label', 'to', 'subject', 'body'],
  properties: {
    label: { type: 'string', description: 'Three to six words naming the errand for a list.' },
    to: { type: 'string', description: 'Recipient email address, or empty if unknown.' },
    subject: { type: 'string' },
    body: { type: 'string', description: 'Plain text email body, signed off.' },
  },
};

function instructions(contacts) {
  const about = process.env.BUTLER_ABOUT ? `\nAbout Josh: ${process.env.BUTLER_ABOUT}` : '';
  const sign = process.env.BUTLER_SIGN_NAME || 'Josh';
  const book = contacts.length ? `\nPeople Josh has emailed through Butler:\n${contacts.map((c) => `- ${c.label}: ${c.to}`).join('\n')}` : '';
  return `You write an email for Josh to a person or office he wants an answer from. Butler will resend it as follow-ups until they reply.
Write it the way a firm, busy tenant or customer would: short, specific, polite but pointed. State what is wrong, what he needs, and that he expects a reply. No pleasantries beyond one line, no exclamation marks, no em dashes.
Use only facts Josh gave. Never invent tracking numbers, dates, unit numbers or names. If a fact the reader needs is missing, write around it.
Sign it "${sign}".
For "to": use an address Josh said, or the matching address below, else leave it empty.${about}${book}`;
}

async function draft(text, contacts = []) {
  const key = process.env.OPENAI_API_KEY, model = process.env.BUTLER_DRAFT_MODEL;
  if (!key || !model) throw new Error('OPENAI_API_KEY and BUTLER_DRAFT_MODEL must be set on Vercel');
  const r = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      instructions: instructions(contacts),
      input: String(text).slice(0, 4000),
      text: { format: { type: 'json_schema', name: 'errand', schema: SCHEMA, strict: true } },
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && data.error.message) || `draft ${r.status}`);
  const out = (data.output || []).flatMap((o) => o.content || []).find((c) => c.type === 'output_text');
  if (!out) throw new Error('the model returned no draft');
  return JSON.parse(out.text);
}

module.exports = { draft };
