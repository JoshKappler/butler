// The phone's errand controls. GET lists them; POST {action, ...}:
//   draft  {text}          write an email from what Josh said (not sent)
//   save   {id, fields}    edit to, subject, body, cadence
//   start  {id}            send the first email now, then follow up on schedule
//   stop   {id} | resume {id} | delete {id}
// Nothing is ever sent before Josh presses Start on the phone.
const { isPhone, sameSite } = require('../lib/auth');
const E = require('../lib/errands');
const mail = require('../lib/mail');
const { draft } = require('../lib/draft');

const contacts = (all) => {
  const seen = new Map();
  for (const e of all) if (e.to && !seen.has(e.to)) seen.set(e.to, { label: e.label, to: e.to });
  return [...seen.values()];
};

async function act(b, now) {
  if (b.action === 'draft') {
    const fields = await draft(b.text, contacts(await E.store.all()));
    return E.store.put(E.make(fields, now));
  }
  const e = await E.store.get(String(b.id || ''));
  if (!e) throw Object.assign(new Error('no such errand'), { code: 404 });
  switch (b.action) {
    case 'save': return E.store.put(E.update(e, b.fields));
    case 'stop': return E.store.put({ ...e, status: 'stopped' });
    case 'resume': return E.store.put({ ...e, status: 'active', since: now, reply: null, error: '' });
    case 'delete': await E.store.del(e.id); return null;
    case 'start': {
      if (e.status !== 'draft') throw Object.assign(new Error('already started'), { code: 409 });
      const missing = E.problems(e);
      if (missing.length) throw Object.assign(new Error(`needs ${missing.join(', ')}`), { code: 400 });
      const messageId = await mail.send(e, e.body);
      return E.store.put({ ...e, status: 'active', startedAt: now, since: now, sends: [{ at: now, messageId }], error: '' });
    }
    default: throw Object.assign(new Error('unknown action'), { code: 400 });
  }
}

module.exports = async (req, res) => {
  if (!isPhone(req)) return res.status(401).json({ error: 'sign in' });
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    return res.status(200).json({ errands: await E.store.all(), vapidKey: process.env.VAPID_PUBLIC_KEY || '' });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'GET or POST' });
  if (!sameSite(req)) return res.status(403).json({ error: 'bad request origin' });
  try {
    res.status(200).json({ errand: await act(req.body || {}, Date.now()) });
  } catch (err) {
    res.status(err.code || 500).json({ error: err.message });
  }
};
