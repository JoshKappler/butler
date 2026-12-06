// POST {subscription}: the phone app asks to be notified (errand replies).
const { isPhone, sameSite } = require('../lib/auth');
const { subscribe } = require('../lib/push');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!isPhone(req)) return res.status(401).json({ error: 'sign in' });
  if (!sameSite(req)) return res.status(403).json({ error: 'bad request origin' });
  try {
    await subscribe((req.body || {}).subscription);
    res.status(200).json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};
