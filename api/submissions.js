'use strict';
const crypto = require('crypto');
const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const PREFIX = 'igro:submissions:v1:';
async function redis(...command) {
  if (!REDIS_URL || !REDIS_TOKEN) throw new Error('database_unavailable');
  const response = await fetch(REDIS_URL, { method: 'POST', headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(command.map(String)) });
  if (!response.ok) throw new Error('database_unavailable');
  const data = await response.json();
  if (data.error) throw new Error('database_unavailable');
  return data.result;
}
function send(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}
function bodyOf(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (_) { return null; } }
  return {};
}
function clean(value, max) { return String(value || '').normalize('NFKC').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max); }
function validOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === (req.headers['x-forwarded-host'] || req.headers.host); } catch (_) { return false; }
}
function ipHash(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 32);
}
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false, error: 'method_not_allowed' }); }
  if (!validOrigin(req)) return send(res, 403, { ok: false, error: 'origin_not_allowed' });
  const body = bodyOf(req);
  if (!body) return send(res, 400, { ok: false, error: 'invalid_json' });
  const name = clean(body.name, 60);
  const author = clean(body.author, 40);
  const category = clean(body.category, 30);
  const description = clean(body.description, 1200);
  const contact = clean(body.contact, 120);
  const gameUrl = clean(body.gameUrl, 500);
  if (name.length < 2 || author.length < 2 || description.length < 30 || !category || contact.length < 3) return send(res, 400, { ok: false, error: 'required_fields_invalid' });
  let parsed;
  try { parsed = new URL(gameUrl); } catch (_) { return send(res, 400, { ok: false, error: 'invalid_game_url' }); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || gameUrl.length > 500) return send(res, 400, { ok: false, error: 'https_url_required' });
  if (/\.(zip|rar|7z|exe|apk|dmg|msi)(?:$|\?)/i.test(parsed.pathname + parsed.search)) return send(res, 400, { ok: false, error: 'submit_playable_page_not_download' });
  try {
    const rateKey = PREFIX + 'rate:' + ipHash(req);
    const count = Number(await redis('INCR', rateKey)) || 0;
    if (count === 1) await redis('EXPIRE', rateKey, 86400);
    if (count > 5) return send(res, 429, { ok: false, error: 'rate_limited' });
    const id = crypto.randomBytes(5).toString('hex').toUpperCase();
    const item = { id, name, author, category, description, contact, gameUrl: parsed.toString(), status: 'pending', createdAt: new Date().toISOString() };
    await redis('LPUSH', PREFIX + 'queue', JSON.stringify(item));
    await redis('LTRIM', PREFIX + 'queue', 0, 999);
    return send(res, 201, { ok: true, id });
  } catch (error) {
    console.error('game submission:', error && error.message);
    return send(res, 503, { ok: false, error: 'database_unavailable' });
  }
};
