// Run by Vercel Schedules every 30 minutes: look for replies, send the
// follow-ups that are due, and push Josh anything that changed.
const { redis } = require('../lib/redis');
const { safeEqual } = require('../lib/auth');
const E = require('../lib/errands');
const mail = require('../lib/mail');
const push = require('../lib/push');

const LOCK = 'butler:tick-lock';

async function tick(now = Date.now(), deps = { mail, push }) {
  const report = { replied: [], sent: [], expired: [], failed: [] };
  const active = (await E.store.all()).filter((e) => e.status === 'active');

  for (const e of active.filter((x) => E.expired(x, now))) {
    await E.store.put({ ...e, status: 'stopped', error: `stopped after ${e.maxDays} days with no reply` });
    await deps.push.notify({ title: `Gave up: ${e.label}`, body: `No reply in ${e.maxDays} days. Resume it from the app if you want to keep going.`, tag: e.id });
    report.expired.push(e.id);
  }
  const live = active.filter((x) => !E.expired(x, now) && x.sends.length);

  let found = {};
  try { found = await deps.mail.checkReplies(live); } catch (err) { report.failed.push(`imap: ${err.message}`); return report; }

  for (const e of live) {
    const { threadId = e.threadId, reply = null } = found[e.id] || {};
    let next = { ...e, threadId };
    if (reply) {
      next = { ...next, status: 'replied', reply };
      await deps.push.notify({ title: `${e.label}: they replied`, body: `${reply.from}: ${reply.text || reply.subject}`, tag: e.id });
      report.replied.push(e.id);
    } else if (!E.blocker(e, now)) {
      try {
        const messageId = await deps.mail.send(e, E.followUpText(e, e.sends.length));
        next = { ...next, sends: [...e.sends, { at: now, messageId }], error: '' };
        report.sent.push(e.id);
      } catch (err) {
        if (err.message !== e.error) await deps.push.notify({ title: `${e.label}: send failed`, body: err.message, tag: e.id });
        next = { ...next, error: err.message };
        report.failed.push(`${e.id}: ${err.message}`);
      }
    }
    await E.store.put(next);
  }
  return report;
}

const handler = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(req.headers.authorization, `Bearer ${secret}`)) return res.status(401).json({ error: 'unauthorized' });
  // Two overlapping runs must never both send the same follow-up.
  if ((await redis.cmd('SET', LOCK, '1', 'NX', 'EX', 240)) !== 'OK') return res.status(200).json({ skipped: 'already running' });
  try {
    res.status(200).json(await tick());
  } finally {
    await redis.cmd('DEL', LOCK);
  }
};

module.exports = handler;
module.exports.tick = tick;
