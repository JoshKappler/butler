const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const kv = new Map();
const redis = {
  cmd: async (c, k, ...a) => {
    const h = () => { if (!kv.has(k)) kv.set(k, new Map()); return kv.get(k); };
    switch (c) {
      case 'HGETALL': return [...h()].flat();
      case 'HGET': return h().get(a[0]) ?? null;
      case 'HSET': h().set(a[0], a[1]); return 1;
      case 'HDEL': h().delete(a[0]); return 1;
      case 'SET': if (a.includes('NX') && kv.has(k)) return null; kv.set(k, a[0]); return 'OK';
      case 'DEL': kv.delete(k); return 1;
      default: throw new Error(`fake redis: ${c}`);
    }
  },
};
const stub = (rel, exports) => {
  const file = require.resolve(path.join('..', 'remote', 'lib', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub('redis', { redis });
const sent = [];
const mail = {
  send: async (e, text) => { sent.push({ to: e.to, text, thread: e.sends.length }); return `<m${sent.length}@test>`; },
  checkReplies: async () => ({}),
  newText: require('../remote/lib/mail').newText,
};
stub('mail', mail);
stub('draft', { draft: async (text) => ({ label: 'Missing package', to: '', subject: 'Missing package', body: `About: ${text}` }) });
process.env.BUTLER_TZ = 'America/Los_Angeles';
process.env.BUTLER_SESSION_SECRET = 's'.repeat(40);
process.env.CRON_SECRET = 'c'.repeat(40);

const E = require('../remote/lib/errands');
const { tick } = require('../remote/api/tick');
const errandsApi = require('../remote/api/errands');
const { mintSession, COOKIE } = require('../remote/lib/auth');

const at = (iso) => Date.parse(iso);
const active = (over = {}) => ({
  ...E.make({ label: 'Pkg', to: 'desk@building.example', subject: 'Missing package', body: 'Where is my box?' }, at('2026-12-01T17:00:00Z')),
  status: 'active', startedAt: at('2026-12-01T17:00:00Z'), since: at('2026-12-01T17:00:00Z'), ...over,
});

test('sending hours follow Los Angeles time, not UTC', () => {
  const e = active({ sends: [{ at: at('2026-12-07T00:00:00Z'), messageId: '<a>' }] });
  // December is PST (UTC-8): 15:59Z is 07:59 local, 16:00Z is 08:00.
  assert.strictEqual(E.blocker(e, at('2026-12-07T15:59:00Z')), 'outside hours');
  assert.strictEqual(E.blocker(e, at('2026-12-07T16:00:00Z')), null);
  // The window ends before 20:00 local (04:00Z next day).
  assert.strictEqual(E.blocker(e, at('2026-12-08T03:59:00Z')), null);
  assert.strictEqual(E.blocker(e, at('2026-12-08T04:00:00Z')), 'outside hours');
});

test('summer time shifts the window by an hour', () => {
  const e = active({ sends: [{ at: at('2026-07-07T00:00:00Z'), messageId: '<a>' }] });
  // July is PDT (UTC-7): 15:00Z is 08:00 local.
  assert.strictEqual(E.blocker(e, at('2026-07-07T15:00:00Z')), null);
  assert.strictEqual(E.blocker(e, at('2026-07-07T14:59:00Z')), 'outside hours');
});

test('a follow-up waits for the gap, with slack for a late schedule run', () => {
  const last = at('2026-12-07T18:00:00Z');
  const e = active({ sends: [{ at: last, messageId: '<a>' }] });
  assert.strictEqual(E.blocker(e, last + 2.5 * 3600000), 'not due');
  assert.strictEqual(E.blocker(e, last + 3 * 3600000 - 20 * 60000), null);
});

test('the daily cap counts sends since local midnight', () => {
  // 07:30Z on Dec 7 is 23:30 PST on Dec 6: yesterday's sends must not count today.
  const yesterday = Array.from({ length: 6 }, (_, i) => ({ at: at('2026-12-07T07:30:00Z') - i * 60000, messageId: `<y${i}>` }));
  const e = active({ everyHours: 1, sends: yesterday });
  assert.strictEqual(E.blocker(e, at('2026-12-07T16:30:00Z')), null);
  const today = Array.from({ length: 6 }, (_, i) => ({ at: at('2026-12-07T16:00:00Z') + i * 60000, messageId: `<t${i}>` }));
  assert.strictEqual(E.blocker({ ...e, sends: today }, at('2026-12-07T18:00:00Z')), 'daily cap');
});

test('follow-ups get firmer and quote the original', () => {
  const e = active({ sends: [{ at: at('2026-12-01T17:00:00Z'), messageId: '<a>' }] });
  assert.match(E.followUpText(e, 1), /^Following up on my email below/);
  assert.match(E.followUpText(e, 2), /^Following up again/);
  const third = E.followUpText(e, 3);
  assert.match(third, /^This is follow-up number 3\. I first wrote on Dec 1/);
  assert.match(third, /Where is my box\?$/);
});

test('reply text drops the quoted history', () => {
  assert.strictEqual(mail.newText('We found it, come by.\n\nOn Mon, Dec 7, Josh wrote:\n> Where is my box?'), 'We found it, come by.');
});

test('the runner sends a due follow-up in the thread and stops on a reply', async () => {
  kv.clear(); sent.length = 0;
  const e = active({ sends: [{ at: at('2026-12-07T16:00:00Z'), messageId: '<m0@test>' }] });
  await E.store.put(e);
  const notes = [];
  const push = { notify: async (n) => { notes.push(n); return 1; } };
  const r1 = await tick(at('2026-12-07T19:05:00Z'), { mail, push });
  assert.deepStrictEqual(r1.sent, [e.id]);
  assert.strictEqual(sent[0].thread, 1);
  assert.match(sent[0].text, /^Following up on my email below/);
  assert.strictEqual((await E.store.get(e.id)).sends.length, 2);

  const replying = { ...mail, checkReplies: async () => ({ [e.id]: { threadId: 't1', reply: { from: 'Desk', at: 1, subject: 'Re', text: 'Found it' } } }) };
  await tick(at('2026-12-07T22:10:00Z'), { mail: replying, push });
  const after = await E.store.get(e.id);
  assert.strictEqual(after.status, 'replied');
  assert.strictEqual(sent.length, 1, 'no follow-up once they replied');
  assert.match(notes[0].body, /Found it/);
});

test('the runner gives up after the time limit and says so', async () => {
  kv.clear(); sent.length = 0;
  const e = active({ sends: [{ at: at('2026-12-01T17:00:00Z'), messageId: '<a>' }] });
  await E.store.put(e);
  const notes = [];
  await tick(at('2026-12-15T18:00:00Z'), { mail, push: { notify: async (n) => notes.push(n) } });
  assert.strictEqual((await E.store.get(e.id)).status, 'stopped');
  assert.strictEqual(sent.length, 0);
  assert.match(notes[0].title, /^Gave up/);
});

function call(body) {
  return new Promise((resolve) => {
    const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
    errandsApi({
      method: 'POST', body,
      headers: { cookie: `${COOKIE}=${mintSession()}`, 'x-butler': '1', 'content-type': 'application/json' },
    }, res);
  });
}

test('drafting never sends; start sends once and only with a recipient', async () => {
  kv.clear(); sent.length = 0;
  const d = await call({ action: 'draft', text: 'my box is missing' });
  assert.strictEqual(d.body.errand.status, 'draft');
  assert.strictEqual(sent.length, 0);
  const id = d.body.errand.id;
  const noTo = await call({ action: 'start', id });
  assert.strictEqual(noTo.code, 400);
  assert.match(noTo.body.error, /valid To address/);
  await call({ action: 'save', id, fields: { to: 'desk@building.example' } });
  const ok = await call({ action: 'start', id });
  assert.strictEqual(ok.body.errand.status, 'active');
  assert.strictEqual(sent.length, 1);
  assert.strictEqual((await call({ action: 'start', id })).code, 409);
  assert.strictEqual(sent.length, 1);
});

test('the phone cannot set status or send history through save', async () => {
  const e = E.update(active(), { status: 'replied', sends: [1, 2], everyHours: 99 });
  assert.strictEqual(e.status, 'active');
  assert.deepStrictEqual(e.sends, []);
  assert.strictEqual(e.everyHours, 24);
});
