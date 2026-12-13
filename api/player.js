'use strict';

const crypto = require('crypto');

const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const COOKIE = 'igro_player_v1';
const SESSION_TTL = 60 * 60 * 24 * 30;
const RECOVERY_TTL = 60 * 60 * 24 * 365;
const PROFILE_PREFIX = 'player:v1:profile:';
const SESSION_PREFIX = 'player:v1:session:';
const RECOVERY_PREFIX = 'player:v1:recovery:';
const FIELDS = ['id', 'nickname', 'level', 'xp', 'createdAt', 'updatedAt', 'schemaVersion', 'recoveryHash'];
const NICKNAME_RE = /^[\p{L}\p{N} _.-]{2,20}$/u;

async function redis(...command) {
  if (!REDIS_URL || !REDIS_TOKEN) throw new Error('database_not_configured');
  const response = await fetch(REDIS_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + REDIS_TOKEN,
      'Content-Type': 'application/json'
    },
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

function cookieValue(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    if (part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return '';
}

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie',
    COOKIE + '=' + token +
    '; Path=/; Max-Age=' + SESSION_TTL +
    '; HttpOnly; Secure; SameSite=Lax');
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie',
    COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
}

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function makeRecoveryCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(12);
  let value = '';
  for (const byte of bytes) value += alphabet[byte % alphabet.length];
  return value.slice(0, 4) + '-' + value.slice(4, 8) + '-' + value.slice(8);
}

function normalizeRecoveryCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (_) { return null; }
  }
  return {};
}

function safeSaveValue(value, depth) {
  if (depth > 12) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (value.length > 5000) return false;
    return value.every(function (item) { return safeSaveValue(item, depth + 1); });
  }
  if (typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Object.keys(value);
  if (keys.length > 1000) return false;
  return keys.every(function (key) {
    return key !== '__proto__' && key !== 'prototype' && key !== 'constructor' &&
      safeSaveValue(value[key], depth + 1);
  });
}

function safeProfile(values) {
  if (!values || !values[0]) return null;
  return {
    id: values[0],
    nickname: values[1] || 'Игрок',
    level: Math.max(1, Number(values[2]) || 1),
    xp: Math.max(0, Number(values[3]) || 0),
    createdAt: Number(values[4]) || 0,
    updatedAt: Number(values[5]) || 0,
    schemaVersion: Number(values[6]) || 1,
    hasRecoveryCode: Boolean(values[7])
  };
}

async function readProfile(id) {
  const values = await redis('HMGET', PROFILE_PREFIX + id, ...FIELDS);
  return safeProfile(values);
}

async function sessionPlayer(req, res) {
  const token = cookieValue(req);
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) return null;
  const sessionKey = SESSION_PREFIX + hash(token);
  const id = await redis('GET', sessionKey);
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const profile = await readProfile(id);
  if (!profile) return null;
  await redis('EXPIRE', sessionKey, SESSION_TTL);
  setSessionCookie(res, token); // keep browser cookie and Redis session on the same sliding 30-day expiry
  return profile;
}

async function issueSession(res, id) {
  const token = crypto.randomBytes(32).toString('base64url');
  await redis('SET', SESSION_PREFIX + hash(token), id, 'EX', SESSION_TTL);
  setSessionCookie(res, token);
}

function validOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return parsed.host === host;
  } catch (_) {
    return false;
  }
}

function clientAddress(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '');
  const address = forwarded.split(',')[0].trim() || 'unknown';
  return hash(address).slice(0, 24);
}

async function rateLimitRestore(req) {
  const key = 'player:v1:restore-rate:' + clientAddress(req);
  const count = Number(await redis('INCR', key)) || 0;
  if (count === 1) await redis('EXPIRE', key, 900);
  return count <= 10;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'method_not_allowed' });
  }
  if (!validOrigin(req)) return send(res, 403, { ok: false, error: 'origin_not_allowed' });

  const body = parseBody(req);
  if (!body) return send(res, 400, { ok: false, error: 'invalid_json' });
  const action = String((req.query && req.query.action) || body.action || '');

  try {
    if (action === 'restore') {
      if (!await rateLimitRestore(req)) return send(res, 429, { ok: false, error: 'too_many_attempts' });
      const code = normalizeRecoveryCode(body.code);
      if (!/^[A-Z0-9]{12}$/.test(code)) return send(res, 400, { ok: false, error: 'invalid_recovery_code' });
      const id = await redis('GET', RECOVERY_PREFIX + hash(code));
      if (!id) return send(res, 404, { ok: false, error: 'recovery_code_not_found' });
      const profile = await readProfile(id);
      if (!profile) return send(res, 404, { ok: false, error: 'profile_not_found' });
      await issueSession(res, id);
      return send(res, 200, { ok: true, profile });
    }

    let profile = await sessionPlayer(req, res);

    if (action === 'init') {
      if (profile) return send(res, 200, { ok: true, created: false, profile });
      const id = crypto.randomUUID();
      const now = Date.now();
      const nickname = 'Игрок-' + id.slice(0, 4).toUpperCase();
      await redis(
        'HSET', PROFILE_PREFIX + id,
        'id', id,
        'nickname', nickname,
        'level', '1',
        'xp', '0',
        'createdAt', String(now),
        'updatedAt', String(now),
        'schemaVersion', '1'
      );
      profile = await readProfile(id);
      await issueSession(res, id);
      return send(res, 201, { ok: true, created: true, profile });
    }

    if (!profile) return send(res, 401, { ok: false, error: 'player_session_required' });

    if (action === 'me') {
      return send(res, 200, { ok: true, profile });
    }

    if (action === 'nickname') {
      const nickname = String(body.nickname || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
      if (!NICKNAME_RE.test(nickname)) {
        return send(res, 400, { ok: false, error: 'nickname_must_be_2_to_20_characters' });
      }
      const now = Date.now();
      await redis('HSET', PROFILE_PREFIX + profile.id, 'nickname', nickname, 'updatedAt', String(now));
      profile = await readProfile(profile.id);
      return send(res, 200, { ok: true, profile });
    }

    if (action === 'recovery') {
      const code = makeRecoveryCode();
      const recoveryHash = hash(normalizeRecoveryCode(code));
      const script = [
        "local old = redis.call('HGET', KEYS[1], 'recoveryHash')",
        "if old then redis.call('DEL', ARGV[1] .. old) end",
        "redis.call('SET', ARGV[1] .. ARGV[2], ARGV[3], 'EX', ARGV[4])",
        "redis.call('HSET', KEYS[1], 'recoveryHash', ARGV[2], 'updatedAt', ARGV[5])",
        'return 1'
      ].join('\n');
      await redis(
        'EVAL', script, '1', PROFILE_PREFIX + profile.id,
        RECOVERY_PREFIX, recoveryHash, profile.id, String(RECOVERY_TTL), String(Date.now())
      );
      profile = await readProfile(profile.id);
      return send(res, 200, { ok: true, recoveryCode: code, profile });
    }

    if (action === 'saves') {
      const rows = await redis('HGETALL', 'player:v1:saves:' + profile.id);
      const saves = {};
      if (Array.isArray(rows)) {
        for (let i = 0; i < rows.length; i += 2) {
          const key = rows[i];
          if (!['mine_v1', 'farm_v1', 'orda_v1', 'spot_v1', 'quiz_seen2', 'quiz_name'].includes(key)) continue;
          try {
            saves[key] = JSON.parse(rows[i + 1]);
          } catch (_) {}
        }
      }
      return send(res, 200, { ok: true, saves });
    }

    if (action === 'save') {
      const key = String(body.key || '');
      const allowed = ['mine_v1', 'farm_v1', 'orda_v1', 'spot_v1', 'quiz_seen2', 'quiz_name'];
      if (!allowed.includes(key)) return send(res, 400, { ok: false, error: 'save_key_not_allowed' });
      if (key === 'quiz_name') {
        if (typeof body.value !== 'string' || body.value.length > 60) {
          return send(res, 400, { ok: false, error: 'invalid_save_data' });
        }
      } else if (!body.value || typeof body.value !== 'object' || Array.isArray(body.value) ||
          !safeSaveValue(body.value, 0)) {
        return send(res, 400, { ok: false, error: 'invalid_save_data' });
      }
      let value;
      try { value = JSON.stringify(body.value); } catch (_) {
        return send(res, 400, { ok: false, error: 'invalid_save_data' });
      }
      if (typeof value !== 'string' || value.length > 65536) {
        return send(res, 413, { ok: false, error: 'save_too_large' });
      }
      const now = Date.now();
      await redis('HSET', 'player:v1:saves:' + profile.id, key, value, key + ':updatedAt', String(now));
      return send(res, 200, { ok: true, key, updatedAt: now });
    }

    if (action === 'logout') {
      const token = cookieValue(req);
      if (token) await redis('DEL', SESSION_PREFIX + hash(token));
      clearSessionCookie(res);
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { ok: false, error: 'unknown_action' });
  } catch (error) {
    console.error('player api:', error && error.message);
    return send(res, 503, { ok: false, error: 'player_service_unavailable' });
  }
};
