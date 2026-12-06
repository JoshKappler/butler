// Errands: an email Butler keeps sending, as replies in one thread, until a
// human answers. Pure rules here; mail, push and storage live elsewhere.
const { redis } = require('./redis');

const KEY = 'butler:errands'; // hash: id -> JSON
const DEFAULTS = { everyHours: 3, startHour: 8, endHour: 20, maxPerDay: 6, maxDays: 14 };
const TZ = () => process.env.BUTLER_TZ || 'America/Los_Angeles';
// The schedule fires every 30 minutes, up to 15 minutes late, so a send that
// is almost due counts as due rather than slipping a whole tick.
const SLACK_MS = 20 * 60000;

// Hour of day (0-23) and calendar date at `ms` in the errand's time zone.
function local(ms, tz = TZ()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t).value;
  return { hour: Number(get('hour')), day: `${get('year')}-${get('month')}-${get('day')}` };
}

const inWindow = (e, now) => {
  const { hour } = local(now);
  return hour >= e.startHour && hour < e.endHour;
};

const sentToday = (e, now) => {
  const today = local(now).day;
  return e.sends.filter((s) => local(s.at).day === today).length;
};

// Why an active errand will not send right now, or null when it should.
function blocker(e, now) {
  if (e.status !== 'active') return 'not active';
  const last = e.sends[e.sends.length - 1];
  if (!last) return null;
  if (now - last.at < e.everyHours * 3600000 - SLACK_MS) return 'not due';
  if (!inWindow(e, now)) return 'outside hours';
  if (sentToday(e, now) >= e.maxPerDay) return 'daily cap';
  return null;
}

const expired = (e, now) => e.status === 'active' && e.startedAt && now - e.startedAt > e.maxDays * 86400000;

const fmtDate = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: TZ(), month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

// Follow-up n (1-based) gets firmer each time and always quotes the original.
function followUpText(e, n) {
  const first = fmtDate(e.sends[0].at);
  const line = n === 1
    ? 'Following up on my email below. Please reply to confirm you have seen it.'
    : n === 2
      ? 'Following up again. I still have not had any reply to the message below.'
      : `This is follow-up number ${n}. I first wrote on ${first} and have had no response. Please reply.`;
  const sign = process.env.BUTLER_SIGN_NAME ? `\n\n${process.env.BUTLER_SIGN_NAME}` : '';
  return `${line}${sign}\n\n---- Original message, ${first} ----\n${e.body}`;
}

function make(fields, now = Date.now()) {
  const e = {
    ...DEFAULTS,
    id: `e${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    status: 'draft', createdAt: now, startedAt: 0, since: 0, sends: [], threadId: '', reply: null, error: '',
  };
  return update(e, fields);
}

const clampInt = (v, lo, hi, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };

// Only these fields come from the phone; everything else is Butler's.
function update(e, f = {}) {
  const out = { ...e };
  if (f.label !== undefined) out.label = String(f.label).slice(0, 80);
  if (f.to !== undefined) out.to = String(f.to).trim().slice(0, 200);
  if (f.subject !== undefined) out.subject = String(f.subject).slice(0, 200);
  if (f.body !== undefined) out.body = String(f.body).slice(0, 8000);
  if (f.everyHours !== undefined) out.everyHours = clampInt(f.everyHours, 1, 24, out.everyHours);
  if (f.startHour !== undefined) out.startHour = clampInt(f.startHour, 0, 23, out.startHour);
  if (f.endHour !== undefined) out.endHour = clampInt(f.endHour, 1, 24, out.endHour);
  if (f.maxPerDay !== undefined) out.maxPerDay = clampInt(f.maxPerDay, 1, 12, out.maxPerDay);
  return out;
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
function problems(e) {
  const p = [];
  if (!EMAIL.test(e.to || '')) p.push('a valid To address');
  if (!(e.subject || '').trim()) p.push('a subject');
  if (!(e.body || '').trim()) p.push('a message');
  if (e.startHour >= e.endHour) p.push('a start hour before the end hour');
  return p;
}

const store = {
  async all() {
    const flat = (await redis.cmd('HGETALL', KEY)) || [];
    const out = [];
    for (let i = 1; i < flat.length; i += 2) out.push(JSON.parse(flat[i]));
    return out.sort((a, b) => b.createdAt - a.createdAt);
  },
  async get(id) { const v = await redis.cmd('HGET', KEY, id); return v ? JSON.parse(v) : null; },
  async put(e) { await redis.cmd('HSET', KEY, e.id, JSON.stringify(e)); return e; },
  async del(id) { await redis.cmd('HDEL', KEY, id); },
};

module.exports = { DEFAULTS, local, blocker, expired, followUpText, make, update, problems, store, fmtDate };
