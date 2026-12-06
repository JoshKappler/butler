// Web push to the phone's home-screen app, so Butler can reach Josh with the
// app closed and the PC off.
const webpush = require('web-push');
const { redis } = require('./redis');

const KEY = 'butler:push'; // set of subscription JSON

function ready() {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  webpush.setVapidDetails(host ? `https://${host}` : 'https://vercel.app', pub, priv);
  return true;
}

async function subscribe(sub) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint)) throw new Error('bad subscription');
  await redis.cmd('SADD', KEY, JSON.stringify({ endpoint: sub.endpoint, keys: sub.keys }));
}

// Sends to every subscribed device and drops the ones the push service says
// are gone. Returns how many devices took it.
async function notify({ title, body, tag }) {
  if (!ready()) return 0;
  const subs = (await redis.cmd('SMEMBERS', KEY)) || [];
  let ok = 0;
  await Promise.all(subs.map(async (raw) => {
    try {
      await webpush.sendNotification(JSON.parse(raw), JSON.stringify({ title, body: String(body).slice(0, 400), tag }), { TTL: 86400 });
      ok++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) await redis.cmd('SREM', KEY, raw);
    }
  }));
  return ok;
}

module.exports = { subscribe, notify };
