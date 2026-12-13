'use strict';

const crypto = require('crypto');

const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const COOKIE = 'igro_player_v1';
const SESSION_PREFIX = 'player:v1:session:';
const WALLET_PREFIX = 'player:v1:wallet:';
const LEGACY_PREFIX = 'player:v1:wallet-legacy:';
const NONCE_PREFIX = 'player:v1:wallet-nonce:';
const DEFAULT_PUBLIC_KEY = 'BGB8SSAA5eUf2hfG74-cIF4G0ZJKAJefCivhAjQEA70DfvIFg2trzpCbHFpHOT1InjaVXAXo5JIa7b74u1MdKr0';

async function redis(...command) {
  if (!REDIS_URL || !REDIS_TOKEN) throw new Error('database_not_configured');
  const response = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(command.map(String))
  });
  if (!response.ok) throw new Error('database_unavailable');
  const result = await response.json();
  if (result.error) throw new Error('database_command_failed');
  return result.result;
}

function send(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Cookie');
  return res.status(status).json(payload);
}

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function cookieValue(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at >= 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return '';
}

function validOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return parsed.host === host;
  } catch (_) { return false; }
}

async function playerId(req) {
  const token = cookieValue(req);
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) return null;
  const id = await redis('GET', SESSION_PREFIX + hash(token));
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (_) { return null; }
  }
  return {};
}

function decodeBase64Url(value) {
  const s = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+$/.test(s)) throw new Error('bad_code');
  return Buffer.from(s + '='.repeat((4 - s.length % 4) % 4), 'base64');
}

function verifyDonationCode(code, legacyId) {
  const raw = decodeBase64Url(String(code || '').trim().replace(/^ORDA\./i, '').replace(/\s+/g, ''));
  if (raw.length !== 72) throw new Error('bad_code');
  const crystals = raw.readUInt32BE(0);
  const nonce = raw.readUInt32BE(4);
  if (!Number.isSafeInteger(crystals) || crystals < 1 || crystals > 1000000) throw new Error('bad_amount');

  const publicKey = process.env.DONATION_PUBLIC_KEY || DEFAULT_PUBLIC_KEY;
  const keyBytes = decodeBase64Url(publicKey);
  if (keyBytes.length !== 65 || keyBytes[0] !== 4) throw new Error('donation_key_not_configured');
  const spkiPrefix = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');
  const key = crypto.createPublicKey({ key: Buffer.concat([spkiPrefix, keyBytes]), format: 'der', type: 'spki' });
  const message = Buffer.from(legacyId + '|' + crystals + '|' + nonce, 'utf8');
  const signature = raw.subarray(8);
  if (!crypto.verify('sha256', message, { key, dsaEncoding: 'ieee-p1363' }, signature)) {
    throw new Error('invalid_signature');
  }
  return { crystals, nonce };
}

const CREDIT_SCRIPT = [
  "local owner = redis.call('GET', KEYS[2])",
  "if owner and owner ~= ARGV[1] then return {-1, 0} end",
  "if redis.call('EXISTS', KEYS[3]) == 1 then return {0, tonumber(redis.call('GET', KEYS[1]) or '0')} end",
  "if not owner then redis.call('SET', KEYS[2], ARGV[1]) end",
  "redis.call('SET', KEYS[3], '1', 'EX', 31536000)",
  "local bal = redis.call('INCRBY', KEYS[1], ARGV[2])",
  "redis.call('HSET', KEYS[4], ARGV[3], ARGV[4])",
  "return {1, bal}"
].join('\n');

const SPEND_SCRIPT = [
  "local old = redis.call('GET', KEYS[2])",
  "if old then return {2, tonumber(redis.call('GET', KEYS[1]) or '0')} end",
  "local bal = tonumber(redis.call('GET', KEYS[1]) or '0')",
  "local amount = tonumber(ARGV[1])",
  "if bal < amount then return {0, bal} end",
  "bal = redis.call('DECRBY', KEYS[1], amount)",
  "redis.call('SET', KEYS[2], '1', 'EX', 31536000)",
  "redis.call('HSET', KEYS[3], ARGV[2], ARGV[3])",
  "return {1, bal}"
].join('\n');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'method_not_allowed' });
  }
  if (!validOrigin(req)) return send(res, 403, { ok: false, error: 'origin_not_allowed' });

  const body = parseBody(req);
  if (!body) return send(res, 400, { ok: false, error: 'invalid_json' });

  try {
    const id = await playerId(req);
    if (!id) return send(res, 401, { ok: false, error: 'player_session_required' });

    const action = String((req.query && req.query.a) || body.action || '');
    const balanceKey = WALLET_PREFIX + id + ':balance';
    const ledgerKey = WALLET_PREFIX + id + ':ledger';

    if (action === 'me') {
      const balance = Number(await redis('GET', balanceKey)) || 0;
      return send(res, 200, { ok: true, balance });
    }

    if (action === 'redeem') {
      const legacyId = String(body.legacyId || '').toUpperCase();
      if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(legacyId)) {
        return send(res, 400, { ok: false, error: 'invalid_legacy_id' });
      }
      const rateKey = 'player:v1:wallet-redeem-rate:' + id;
      const attempts = Number(await redis('INCR', rateKey)) || 0;
      if (attempts === 1) await redis('EXPIRE', rateKey, 600);
      if (attempts > 10) return send(res, 429, { ok: false, error: 'too_many_attempts' });

      let verified;
      try { verified = verifyDonationCode(body.code, legacyId); }
      catch (error) {
        const reason = error.message === 'invalid_signature' ? 'invalid_signature' :
          error.message === 'donation_key_not_configured' ? 'donation_key_not_configured' :
          error.message === 'bad_amount' ? 'invalid_amount' : 'invalid_code';
        return send(res, 400, { ok: false, error: reason });
      }

      const nonceKey = NONCE_PREFIX + hash(legacyId + ':' + verified.crystals + ':' + verified.nonce);
      const operationId = 'donation:' + hash(legacyId + ':' + verified.crystals + ':' + verified.nonce);
      const record = JSON.stringify({
        type: 'donation_code', legacyId, crystals: verified.crystals,
        nonce: verified.nonce, createdAt: Date.now()
      });
      const result = await redis(
        'EVAL', CREDIT_SCRIPT, '4',
        balanceKey, LEGACY_PREFIX + legacyId, nonceKey, ledgerKey,
        id, String(verified.crystals), operationId, record
      );
      const status = Number(result && result[0]);
      const balance = Number(result && result[1]) || 0;
      if (status === -1) return send(res, 409, { ok: false, error: 'legacy_wallet_bound_to_another_profile' });
      if (status === 0) return send(res, 409, { ok: false, error: 'code_already_redeemed', balance });
      return send(res, 200, { ok: true, credited: verified.crystals, balance });
    }

    if (action === 'spend') {
      const amount = Math.floor(Number(body.amount));
      const requestId = String(body.requestId || '');
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000 ||
          !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) {
        return send(res, 400, { ok: false, error: 'invalid_spend_request' });
      }
      const record = JSON.stringify({ type: 'spend', amount, createdAt: Date.now() });
      const result = await redis(
        'EVAL', SPEND_SCRIPT, '3',
        balanceKey, WALLET_PREFIX + id + ':op:' + requestId, ledgerKey,
        String(amount), 'spend:' + requestId, record
      );
      const status = Number(result && result[0]);
      const balance = Number(result && result[1]) || 0;
      if (status === 0) return send(res, 409, { ok: false, error: 'insufficient_funds', balance });
      return send(res, 200, { ok: true, duplicate: status === 2, balance });
    }

    return send(res, 404, { ok: false, error: 'unknown_action' });
  } catch (error) {
    console.error('wallet api:', error && error.message);
    return send(res, 503, { ok: false, error: 'wallet_service_unavailable' });
  }
};
