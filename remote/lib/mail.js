// Gmail over SMTP (send) and IMAP (find replies), signed in with an app
// password, so it runs from Vercel with the PC off.
const nodemailer = require('nodemailer');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

const USER = () => process.env.GMAIL_USER;
const auth = () => {
  if (!USER() || !process.env.GMAIL_APP_PASSWORD) throw new Error('GMAIL_USER and GMAIL_APP_PASSWORD must be set on Vercel');
  return { user: USER(), pass: process.env.GMAIL_APP_PASSWORD };
};

// Sends one message of the errand. After the first, each is a reply in the
// same thread, so the recipient sees the whole pile at once.
async function send(e, text) {
  const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: auth() });
  const ids = e.sends.map((s) => s.messageId);
  const info = await t.sendMail({
    from: USER(), to: e.to,
    subject: ids.length ? `Re: ${e.subject}` : e.subject,
    text,
    ...(ids.length ? { inReplyTo: ids[ids.length - 1], references: ids } : {}),
  });
  return info.messageId;
}

const strip = (s) => s.toLowerCase().replace(/.*</, '').replace(/>.*/, '').trim();

// The new text of a reply, without the quoted history under it.
function newText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const cut = lines.findIndex((l) => /^On .+wrote:\s*$/.test(l) || /^-{2,} ?Original message/i.test(l) || /^>/.test(l));
  return (cut < 0 ? lines : lines.slice(0, cut)).join('\n').trim().slice(0, 2000);
}

async function withImap(fn) {
  const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: auth(), logger: false });
  await c.connect();
  try {
    const all = (await c.list()).find((b) => b.specialUse === '\\All');
    const lock = await c.getMailboxLock(all ? all.path : '[Gmail]/All Mail');
    try { return await fn(c); } finally { lock.release(); }
  } finally { await c.logout().catch(() => {}); }
}

// For each errand that has sent mail: its Gmail thread id, and the first
// message from anyone else in that thread or from the recipient since it
// was last started or resumed. Returns { [id]: { threadId, reply } }.
async function checkReplies(errands) {
  if (!errands.length) return {};
  return withImap(async (c) => {
    const out = {};
    for (const e of errands) {
      let threadId = e.threadId;
      if (!threadId) {
        const [uid] = (await c.search({ gmraw: `rfc822msgid:${e.sends[0].messageId}` }, { uid: true })) || [];
        if (uid) threadId = (await c.fetchOne(uid, { threadId: true }, { uid: true })).threadId || '';
      }
      const since = Math.floor(e.since / 1000);
      const uids = new Set([
        ...(threadId ? (await c.search({ threadId }, { uid: true })) || [] : []),
        ...((await c.search({ gmraw: `from:${e.to} after:${since}` }, { uid: true })) || []),
      ]);
      const mine = new Set(e.sends.map((s) => s.messageId));
      let reply = null;
      for (const uid of [...uids].sort((a, b) => a - b)) {
        const m = await c.fetchOne(uid, { envelope: true }, { uid: true });
        const from = (m.envelope.from || [])[0] || {};
        if (strip(from.address || '') === strip(USER()) || mine.has(m.envelope.messageId)) continue;
        if (new Date(m.envelope.date).getTime() < e.since) continue;
        const { source } = await c.fetchOne(uid, { source: true }, { uid: true });
        const parsed = await simpleParser(source.subarray(0, 300000));
        reply = {
          from: from.name ? `${from.name} <${from.address}>` : from.address,
          at: new Date(m.envelope.date).getTime(),
          subject: m.envelope.subject || '',
          text: newText(parsed.text),
        };
        break;
      }
      out[e.id] = { threadId, reply };
    }
    return out;
  });
}

module.exports = { send, checkReplies, newText };
