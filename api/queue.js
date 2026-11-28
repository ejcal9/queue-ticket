'use strict';
// Queue Ticket API for Vercel. One function handles every request: /api/queue?op=...
// Storage: an Upstash Redis database added from the Vercel Marketplace (Storage tab).

const crypto = require('crypto');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const ADMIN_PIN = process.env.ADMIN_PIN || '';
const CLINIC = (process.env.CLINIC_NAME || 'Queue Ticket').slice(0, 30);
const JOIN_LIMIT = Number(process.env.JOIN_LIMIT) || 5; // numbers one device/network may take per 10 minutes
const ALERT_GAP = 2;                                     // alert the patient when this many numbers away
const ADMIN_TOKEN = ADMIN_PIN ? crypto.createHmac('sha256', 'queue-ticket:' + ADMIN_PIN).update('admin').digest('hex') : '';

async function redis(...cmd) {
  const r = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

const fresh = (waitMin) => ({ serving: 0, epoch: Date.now(), calledAt: 0, waitMin: waitMin || 5, arrived: 0, skipped: [] });

async function load() {
  const [raw, last] = await redis('MGET', 'qt:state', 'qt:last');
  let q = null;
  try { q = raw ? JSON.parse(raw) : null; } catch (e) { q = null; }
  if (!q) { q = fresh(); q.epoch = 1; }
  return { q, last: Number(last) || 0 };
}
const saveState = (q) => redis('SET', 'qt:state', JSON.stringify(q));

function view(q, last) {
  return {
    clinic: CLINIC, now: Date.now(), serving: q.serving, last, epoch: q.epoch, waitMin: q.waitMin, calledAt: q.calledAt,
    arrived: q.serving > 0 && q.arrived === q.serving, skipped: q.skipped, alertGap: ALERT_GAP,
  };
}

async function limited(key, max) {
  const n = await redis('INCR', key);
  if (n === 1) await redis('EXPIRE', key, 600);
  return n > max;
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function isAdmin(req) {
  const h = req.headers.authorization || '';
  return !!ADMIN_TOKEN && h.startsWith('Bearer ') && safeEqual(h.slice(7), ADMIN_TOKEN);
}
function send(res, status, obj, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache || 'no-store');
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string') { try { return Promise.resolve(JSON.parse(req.body) || {}); } catch (e) { return Promise.resolve({}); } }
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 4096) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}') || {}); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

module.exports = async function handler(req, res) {
  try {
    const op = new URL(req.url, 'http://x').searchParams.get('op') || '';
    if (!REDIS_URL || !REDIS_TOKEN) return send(res, 503, { error: 'The queue storage is not connected yet. See README.md, step 3.' });

    if (req.method === 'GET' && op === 'state') {
      const { q, last } = await load();
      // the same answer for everyone, so Vercel's network may reuse it for 2 seconds
      return send(res, 200, view(q, last), 'public, max-age=0, s-maxage=2');
    }
    if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });

    const body = await readBody(req);
    const ip = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();

    if (op === 'join') {
      if (await limited('qt:rl:join:' + ip, JOIN_LIMIT)) return send(res, 429, { error: 'Too many numbers taken from this device. Please ask at the counter.' });
      const n = await redis('INCR', 'qt:last');
      const { q, last } = await load();
      return send(res, 200, Object.assign(view(q, last), { n }));
    }
    if (op === 'login') {
      if (!ADMIN_PIN) return send(res, 503, { error: 'No counter PIN is set yet. Add ADMIN_PIN in the Vercel project settings.' });
      if (await limited('qt:rl:login:' + ip, 10)) return send(res, 429, { error: 'Too many tries. Wait 10 minutes.' });
      if (!safeEqual(body.pin || '', ADMIN_PIN)) return send(res, 401, { error: 'Wrong PIN.' });
      return send(res, 200, { token: ADMIN_TOKEN });
    }

    // everything below is for the counter
    if (!isAdmin(req)) return send(res, 401, { error: 'Enter the counter PIN again.' });
    if (op === 'check') return send(res, 200, { ok: true });

    let { q, last } = await load();
    const curSkipped = q.skipped.includes(q.serving);
    const curArrived = q.serving > 0 && q.arrived === q.serving;
    if (op === 'next') {
      if (q.serving < last) { q.serving += 1; q.calledAt = Date.now(); }
    } else if (op === 'skip') {
      if (q.serving > 0 && !curSkipped && !curArrived) {
        q.skipped.push(q.serving);
        if (q.serving < last) { q.serving += 1; q.calledAt = Date.now(); } else q.calledAt = 0;
      }
    } else if (op === 'arrived') {
      if (q.serving > 0 && !curSkipped) q.arrived = q.serving;
    } else if (op === 'wait') {
      const m = Math.round(Number(body.minutes));
      if (!(m >= 1 && m <= 120)) return send(res, 400, { error: 'Waiting time must be 1 to 120 minutes.' });
      q.waitMin = m;
    } else if (op === 'add') {
      last = await redis('INCR', 'qt:last');
      return send(res, 200, Object.assign(view(q, last), { added: last }));
    } else if (op === 'reset') {
      q = fresh(q.waitMin); last = 0;
      await redis('SET', 'qt:last', 0);
    } else return send(res, 404, { error: 'Not found' });
    await saveState(q);
    return send(res, 200, view(q, last));
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: 'Something went wrong. Try again.' });
  }
};
