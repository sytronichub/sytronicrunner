const SESSION_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_BODY_BYTES = 2_000_000;
const MAX_BACKUPS = 10;
const MAX_SESSION_SECONDS = 7 * 24 * 60 * 60;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function base64UrlBytes(value) {
  const padded = `${value}${'='.repeat((4 - (value.length % 4)) % 4)}`.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodePart(value) {
  try {
    return JSON.parse(decoder.decode(base64UrlBytes(value)));
  } catch {
    throw new HttpError(401, 'Microsoft returned an unreadable identity token.');
  }
}

async function digestHex(value) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomToken(bytes = 32) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return base64Url(value);
}

function normalizeText(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function methodNotAllowed(allowed) {
  return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
    status: 405,
    headers: { 'content-type': 'application/json; charset=utf-8', allow: allowed.join(', ') },
  });
}

async function readJson(request, limit = MAX_BODY_BYTES) {
  const raw = await request.text();
  if (encoder.encode(raw).length > limit) throw new HttpError(413, 'Request body is too large.');
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
}

const jwksCache = new Map();

async function signingKeys(tenantId) {
  const now = Date.now();
  const cached = jwksCache.get(tenantId);
  if (cached && now - cached.at < 30 * 60 * 1000) return cached.keys;
  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/discovery/v2.0/keys`,
    { headers: { Accept: 'application/json', 'User-Agent': 'Sytronic-Runner-Cloud/1' }, signal: AbortSignal.timeout(15_000) },
  );
  if (!response.ok) throw new HttpError(503, 'Microsoft signing keys are unavailable. Try again shortly.');
  const body = await response.json();
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(tenantId, { at: now, keys });
  return keys;
}

async function verifyMicrosoftIdToken(idToken, env) {
  const token = String(idToken || '');
  const parts = token.split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Microsoft sign-in did not return a valid ID token.');
  const header = decodePart(parts[0]);
  const claims = decodePart(parts[1]);
  if (header.alg !== 'RS256') throw new HttpError(401, 'Unsupported Microsoft token algorithm.');
  const now = Math.floor(Date.now() / 1000);
  if (!claims.tid || !claims.sub) throw new HttpError(401, 'Microsoft sign-in token is missing its account identity.');
  if (claims.aud !== env.MICROSOFT_CLIENT_ID) throw new HttpError(401, 'Microsoft token audience does not match Sytronic Runner.');
  if (!Number.isFinite(claims.exp) || claims.exp < now - 60) throw new HttpError(401, 'Microsoft sign-in token has expired. Sign in again.');
  if (Number.isFinite(claims.nbf) && claims.nbf > now + 60) throw new HttpError(401, 'Microsoft sign-in token is not valid yet.');
  if (!/^https:\/\/login\.microsoftonline\.com\/[^/]+\/v2\.0$/.test(String(claims.iss || ''))) {
    throw new HttpError(401, 'Microsoft token issuer is not recognized.');
  }
  let keys = await signingKeys(claims.tid);
  let key = keys.find((item) => item.kid === header.kid);
  if (!key) {
    jwksCache.delete(claims.tid);
    keys = await signingKeys(claims.tid);
    key = keys.find((item) => item.kid === header.kid);
  }
  if (!key) throw new HttpError(401, 'Microsoft token signing key was not found.');
  let cryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      'jwk',
      key,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
  } catch {
    throw new HttpError(401, 'Microsoft token signing key is invalid.');
  }
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    base64UrlBytes(parts[2]),
    encoder.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new HttpError(401, 'Microsoft ID token signature could not be verified.');
  return claims;
}

async function currentSession(request, env) {
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ')) throw new HttpError(401, 'Sign in to Sytronic Cloud first.');
  const token = header.slice(7).trim();
  if (!token) throw new HttpError(401, 'Sign in to Sytronic Cloud first.');
  const tokenHash = await digestHex(token);
  const row = await env.DB.prepare(
    `SELECT sessions.token_hash, sessions.expires_at,
            users.id, users.subject, users.display_name, users.email
       FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ?1 AND sessions.expires_at > ?2`,
  )
    .bind(tokenHash, new Date().toISOString())
    .first();
  if (!row) throw new HttpError(401, 'Your Sytronic Cloud session has expired. Sign in again.');
  return { tokenHash, user: row };
}

function userJson(row) {
  return {
    id: Number(row.id),
    displayName: row.display_name,
    email: row.email || '',
  };
}

function backupMeta(row) {
  return {
    id: row.id,
    name: row.name,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    createdAt: row.created_at,
  };
}

async function summary(env, user) {
  const gamesQuery = await env.DB.prepare(
    `SELECT profile_id AS profileId, game_name AS gameName,
            SUM(duration_seconds) AS totalSeconds, COUNT(*) AS sessions,
            MAX(ended_at) AS lastPlayedAt
       FROM play_sessions WHERE user_id = ?1
      GROUP BY profile_id, game_name ORDER BY totalSeconds DESC`,
  )
    .bind(user.id)
    .all();
  const games = (gamesQuery.results || []).map((row) => ({
    profileId: row.profileId,
    gameName: row.gameName,
    totalSeconds: Number(row.totalSeconds) || 0,
    sessions: Number(row.sessions) || 0,
    lastPlayedAt: row.lastPlayedAt || null,
  }));
  const backupsQuery = await env.DB.prepare(
    `SELECT id, name, size_bytes, sha256, created_at FROM backups
      WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 25`,
  )
    .bind(user.id)
    .all();
  return {
    user: userJson(user),
    playtime: {
      totalSeconds: games.reduce((sum, game) => sum + game.totalSeconds, 0),
      games,
    },
    backups: (backupsQuery.results || []).map(backupMeta),
  };
}

function parsePlaySession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = normalizeText(raw.id, 100);
  const profileId = normalizeText(raw.profileId, 100);
  const gameName = normalizeText(raw.gameName, 80);
  const started = Date.parse(raw.startedAt);
  const ended = Date.parse(raw.endedAt);
  if (!id || !profileId || !gameName || !Number.isFinite(started) || !Number.isFinite(ended) || ended < started) return null;
  const durationSeconds = Math.min(MAX_SESSION_SECONDS, Math.max(1, Math.round((ended - started) / 1000)));
  return {
    id,
    profileId,
    gameName,
    startedAt: new Date(started).toISOString(),
    endedAt: new Date(ended).toISOString(),
    durationSeconds,
  };
}

function validateBackup(payload) {
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Backup payload is missing.');
  if (payload.schema !== 'sytronic-runner-text-backup' || payload.version !== 1) {
    throw new HttpError(400, 'Unsupported backup format.');
  }
  if (!Array.isArray(payload.profiles) || payload.profiles.length > 200) {
    throw new HttpError(400, 'Backup has an invalid profile list.');
  }
  const ids = new Set();
  for (const profile of payload.profiles) {
    if (!profile || typeof profile !== 'object' || typeof profile.id !== 'string' || !profile.id || typeof profile.name !== 'string' || !profile.name) {
      throw new HttpError(400, 'Backup contains an invalid profile.');
    }
    if (ids.has(profile.id)) throw new HttpError(400, 'Backup contains duplicate profile ids.');
    ids.add(profile.id);
  }
  if (!payload.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings)) {
    throw new HttpError(400, 'Backup has invalid settings.');
  }
  if (payload.activeProfileId !== null && payload.activeProfileId !== undefined && !ids.has(payload.activeProfileId)) {
    throw new HttpError(400, 'Backup active profile is not in the profile list.');
  }
}

async function createBackup(request, env, user) {
  const body = await readJson(request);
  validateBackup(body.payload);
  const name = normalizeText(body.name, 80) || 'Backup';
  const payloadJson = JSON.stringify(body.payload);
  const sizeBytes = encoder.encode(payloadJson).length;
  if (sizeBytes > MAX_BODY_BYTES) throw new HttpError(413, 'Backup is too large.');
  const id = `bk_${randomToken(12)}`;
  const createdAt = new Date().toISOString();
  const sha256 = await digestHex(payloadJson);
  await env.DB.prepare(
    `INSERT INTO backups (id, user_id, name, payload_json, size_bytes, sha256, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  )
    .bind(id, user.id, name, payloadJson, sizeBytes, sha256, createdAt)
    .run();
  await env.DB.prepare(
    `DELETE FROM backups
      WHERE user_id = ?1 AND id NOT IN (
        SELECT id FROM backups WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ${MAX_BACKUPS}
      )`,
  )
    .bind(user.id)
    .run();
  return json({ backup: { id, name, sizeBytes, sha256, createdAt } }, 201);
}

async function handle(request, env) {
  if (!env.DB) throw new HttpError(500, 'Cloud database is not configured.');
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  if (path === '/api/health') {
    if (method !== 'GET') return methodNotAllowed(['GET']);
    return json({ ok: true, service: 'sytronic-runner-cloud', version: 1 });
  }
  if (path === '/api/auth/microsoft') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const body = await readJson(request, 65_536);
    const claims = await verifyMicrosoftIdToken(body.idToken, env);
    const subject = `${claims.tid}:${claims.sub}`;
    const displayName = normalizeText(claims.name || claims.preferred_username || 'Sytronic user', 120) || 'Sytronic user';
    const email = normalizeText(claims.email || claims.preferred_username || '', 254);
    const now = new Date();
    const nowIso = now.toISOString();
    await env.DB.prepare(
      `INSERT INTO users (subject, display_name, email, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?4)
       ON CONFLICT(subject) DO UPDATE SET display_name = excluded.display_name, email = excluded.email, updated_at = excluded.updated_at`,
    )
      .bind(subject, displayName, email, nowIso)
      .run();
    const user = await env.DB.prepare('SELECT id, subject, display_name, email FROM users WHERE subject = ?1').bind(subject).first();
    const token = randomToken(32);
    const tokenHash = await digestHex(token);
    const days = Math.max(1, Math.min(180, Number(env.SESSION_DAYS) || 30));
    const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(tokenHash, user.id, nowIso, expiresAt)
      .run();
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?1').bind(nowIso).run();
    return json({ token, expiresAt, user: userJson(user) });
  }
  if (path === '/api/auth/logout') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const { tokenHash } = await currentSession(request, env);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash).run();
    return json({ ok: true });
  }

  const auth = await currentSession(request, env);
  const user = auth.user;

  if (path === '/api/me') {
    if (method !== 'GET') return methodNotAllowed(['GET']);
    return json(await summary(env, user));
  }
  if (path === '/api/play-sessions') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const body = await readJson(request, 200_000);
    if (!Array.isArray(body.sessions) || body.sessions.length > 100) {
      throw new HttpError(400, 'Send between 0 and 100 play sessions.');
    }
    const sessions = body.sessions.map(parsePlaySession).filter(Boolean);
    if (!sessions.length) return json({ ok: true, accepted: 0 });
    const now = new Date().toISOString();
    const statements = sessions.map((session) =>
      env.DB.prepare(
        `INSERT INTO play_sessions
          (user_id, client_session_id, profile_id, game_name, started_at, ended_at, duration_seconds, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(user_id, client_session_id) DO NOTHING`,
      ).bind(
        user.id,
        session.id,
        session.profileId,
        session.gameName,
        session.startedAt,
        session.endedAt,
        session.durationSeconds,
        now,
      ),
    );
    await env.DB.batch(statements);
    return json({ ok: true, accepted: sessions.length });
  }
  if (path === '/api/backups') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    return createBackup(request, env, user);
  }
  if (path.startsWith('/api/backups/')) {
    const backupId = decodeURIComponent(path.slice('/api/backups/'.length));
    if (!backupId) throw new HttpError(404, 'Backup not found.');
    if (method === 'GET') {
      const row = await env.DB.prepare('SELECT * FROM backups WHERE id = ?1 AND user_id = ?2').bind(backupId, user.id).first();
      if (!row) throw new HttpError(404, 'Backup not found.');
      let payload = null;
      try {
        payload = JSON.parse(row.payload_json);
      } catch {
        throw new HttpError(500, 'Backup data could not be read.');
      }
      return json({ backup: { ...backupMeta(row), payload } });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM backups WHERE id = ?1 AND user_id = ?2').bind(backupId, user.id).run();
      return json({ ok: true });
    }
    return methodNotAllowed(['GET', 'DELETE']);
  }
  if (path === '/api/account') {
    if (method !== 'DELETE') return methodNotAllowed(['DELETE']);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM backups WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM play_sessions WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(user.id),
    ]);
    return json({ ok: true });
  }
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error('sytronic-cloud error', error?.message || error);
      return json({ error: 'Sytronic Cloud is temporarily unavailable. Try again shortly.' }, 500);
    }
  },
};

export const cloudInternals = {
  verifyMicrosoftIdToken,
  parsePlaySession,
  validateBackup,
  digestHex,
  base64UrlBytes,
};
