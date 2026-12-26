const SESSION_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_BODY_BYTES = 2_000_000;
const MAX_BACKUPS = 10;
const MAX_SESSION_SECONDS = 7 * 24 * 60 * 60;
const HUB_OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const HUB_PRESENCE_TTL_MS = 3 * 60 * 1000;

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
    `SELECT sessions.token_hash, sessions.expires_at, sessions.method AS auth_method,
            users.id, users.subject, users.display_name, users.email
       FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ?1 AND sessions.expires_at > ?2`,
  )
    .bind(tokenHash, new Date().toISOString())
    .first();
  if (!row) throw new HttpError(401, 'Your Sytronic Cloud session has expired. Sign in again.');
  return { tokenHash, user: row };
}

async function createCloudSession(env, userId, method = 'microsoft') {
  const token = randomToken(32);
  const tokenHash = await digestHex(token);
  const now = new Date();
  const days = Math.max(1, Math.min(180, Number(env.SESSION_DAYS) || 30));
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, method) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(tokenHash, userId, now.toISOString(), expiresAt, method === 'hub' ? 'hub' : 'microsoft')
    .run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?1').bind(now.toISOString()).run();
  return { token, expiresAt };
}

function maskEmail(email) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at <= 0) return value;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (!local || !domain || local.includes('*')) return value;
  if (local.length === 1) return `${local}***@${domain}`;
  if (local.length === 2) return `${local[0]}***${local[1]}@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

function userJson(row) {
  return {
    id: Number(row.id),
    displayName: row.display_name,
    email: maskEmail(row.email || ''),
  };
}

function microsoftLinkedFromSubject(subject) {
  const value = String(subject || '');
  return Boolean(value) && !value.startsWith('hub:');
}

function emptyHubSummary() {
  return { linked: false, hub: null, sharing: { playtime: false, status: false }, linkedAt: null };
}

function hubSummaryFromRow(row) {
  if (!row) return emptyHubSummary();
  return {
    linked: true,
    hub: {
      uid: Number(row.hub_uid),
      username: row.hub_username || '',
      nickname: row.hub_nickname || '',
      avatarUrl: row.hub_avatar || null,
    },
    sharing: {
      playtime: Boolean(row.share_playtime),
      status: Boolean(row.share_status),
    },
    linkedAt: row.linked_at || null,
  };
}

async function hubSummary(env, userId) {
  const row = await env.DB.prepare('SELECT * FROM hub_links WHERE user_id = ?1').bind(userId).first();
  return hubSummaryFromRow(row);
}

function hubConfig(env) {
  const origin = String(env.SYTRONIC_HUB_ORIGIN || 'https://account.sytronichub.com').replace(/\/+$/, '');
  const clientId = String(env.SYTRONIC_HUB_CLIENT_ID || '').trim();
  const clientSecret = String(env.SYTRONIC_HUB_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) throw new HttpError(503, 'Sytronic Hub single sign-on is not configured yet.');
  return { origin, clientId, clientSecret };
}

function hubRedirectUri(env, request) {
  return String(env.SYTRONIC_HUB_REDIRECT_URI || `${new URL(request.url).origin}/api/hub/oauth/callback`);
}

function hubAuthorizeUrl(env, request, state) {
  const config = hubConfig(env);
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: hubRedirectUri(env, request),
    response_type: 'code',
    scope: 'profile email identities',
    state,
  });
  return `${config.origin}/oauth/authorize?${params.toString()}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function htmlPage(title, message, ok = true, status = 200) {
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      `<title>${escapeHtml(title)} · Sytronic Runner</title>` +
      '<style>body{margin:0;background:#f7f5f1;color:#272b2d;font:15px/1.65 system-ui,"Segoe UI",sans-serif}main{max-width:540px;margin:12vh auto;padding:28px 30px;border:1px solid #e5e1d9;border-radius:12px;background:#fff}i{display:block;width:38px;height:6px;margin-bottom:20px;border-radius:99px;background:' +
      (ok ? '#ef5b27' : '#b6462d') +
      '}h1{margin:0 0 8px;font-size:22px;line-height:1.3}p{margin:0;color:#62686b}</style>' +
      `<main><i></i><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    },
  );
}

async function markHubStateError(env, state, message) {
  await env.DB.prepare("UPDATE hub_oauth_states SET status = 'error', error = ?1 WHERE state = ?2")
    .bind(normalizeText(message, 300) || 'Sytronic Hub connection failed.', state)
    .run();
}

async function hubExchangeCode(env, request, code) {
  const config = hubConfig(env);
  let response;
  try {
    response = await fetch(`${config.origin}/oauth/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'user-agent': 'Sytronic-Runner-Cloud/1',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: hubRedirectUri(env, request),
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Sytronic Hub. Please try connecting again.');
  }
  if (!response.ok) throw new HttpError(502, 'Sytronic Hub did not accept the authorization. Please try again.');
  const data = await response.json().catch(() => ({}));
  if (!data.access_token) throw new HttpError(502, 'Sytronic Hub did not issue an access token. Please try again.');
  return data;
}

async function hubUserInfo(env, accessToken) {
  const config = hubConfig(env);
  let response;
  try {
    response = await fetch(`${config.origin}/oauth/userinfo`, {
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
        'user-agent': 'Sytronic-Runner-Cloud/1',
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, 'Could not read your Sytronic Hub profile. Please try connecting again.');
  }
  if (!response.ok) throw new HttpError(502, 'Sytronic Hub did not return your profile. Please try again.');
  const data = await response.json().catch(() => ({}));
  const hubUid = Number(data.uid);
  if (!Number.isSafeInteger(hubUid) || hubUid <= 0) {
    throw new HttpError(502, 'Sytronic Hub returned an invalid account identifier.');
  }
  return {
    uid: hubUid,
    username: normalizeText(data.username, 100),
    nickname: normalizeText(data.nickname || data.username || 'Sytronic Hub user', 120) || 'Sytronic Hub user',
    avatar: normalizeText(data.avatar || '', 500),
    email: normalizeText(data.email || '', 254),
    microsoftSubject: normalizeText(data.linked_microsoft_subject || '', 220),
  };
}

function hubIdentityConfig(env) {
  const origin = String(env.SYTRONIC_HUB_ORIGIN || 'https://account.sytronichub.com').replace(/\/+$/, '');
  const secret = String(env.SYTRONIC_HUB_PROFILE_SECRET || '').trim();
  if (!origin || !secret) return null;
  return { origin, secret };
}

function normalizeHubIdentity(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const uid = Number(raw.uid);
  if (!Number.isSafeInteger(uid) || uid <= 0) return null;
  return {
    uid,
    username: normalizeText(raw.username || '', 100),
    nickname: normalizeText(raw.nickname || raw.username || 'Sytronic Account user', 120) || 'Sytronic Account user',
    avatar: normalizeText(raw.avatar_url || raw.avatar || '', 500),
    microsoftSubject: normalizeText(raw.linked_microsoft_subject || '', 220),
  };
}

async function hubIdentityCall(env, pathname, payload, { includeErrors = false } = {}) {
  const config = hubIdentityConfig(env);
  if (!config) return null;
  try {
    const response = await fetch(config.origin + pathname, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.secret}`,
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'Sytronic-Runner-Cloud/1',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2_500),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (!includeErrors) return null;
      return data && typeof data === 'object' ? data : { ok: false, error: 'hub_identity_request_failed' };
    }
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

async function lookupHubIdentity(env, query) {
  const data = await hubIdentityCall(env, '/api/runner/identity/lookup', query);
  return normalizeHubIdentity(data?.account);
}

async function bindMicrosoftToHubAccount(env, hubUid, subject) {
  const data = await hubIdentityCall(env, '/api/runner/identity/bind-microsoft', {
    uid: hubUid,
    microsoft_subject: subject,
  });
  return data?.ok === true ? normalizeHubIdentity(data.account) : null;
}

async function unbindMicrosoftFromHubAccount(env, hubUid, subject) {
  return hubIdentityCall(env, '/api/runner/identity/unbind-microsoft', {
    uid: hubUid,
    microsoft_subject: subject,
  }, { includeErrors: true });
}

async function adoptMicrosoftSubject(env, userId, subject, now) {
  const value = normalizeText(subject, 220);
  if (!value || value.startsWith('hub:')) return false;
  const owner = await env.DB.prepare('SELECT id FROM users WHERE subject = ?1 AND id <> ?2').bind(value, userId).first();
  if (owner) return false;
  const current = await env.DB.prepare('SELECT subject FROM users WHERE id = ?1').bind(userId).first();
  if (!current) return false;
  if (String(current.subject || '') === value) return true;
  await env.DB.prepare('UPDATE users SET subject = ?1, updated_at = ?2 WHERE id = ?3').bind(value, now, userId).run();
  return true;
}

async function writeHubIdentityFields(env, userId, account, now) {
  await env.DB.prepare(
    'UPDATE hub_links SET hub_username = ?1, hub_nickname = ?2, hub_avatar = ?3, updated_at = ?4 WHERE user_id = ?5',
  ).bind(account.username, account.nickname, account.avatar, now, userId).run();
}

async function syncHubMicrosoftBinding(env, userId, hubUid, profile, now) {
  // A Microsoft binding stored on Sytronic Account is the shared source of
  // truth. Mirror it onto the Runner cloud user keyed by tid:sub.
  if (profile.microsoftSubject) {
    await adoptMicrosoftSubject(env, userId, profile.microsoftSubject, now);
    return profile.microsoftSubject;
  }
  const current = await env.DB.prepare('SELECT subject FROM users WHERE id = ?1').bind(userId).first();
  const subject = String(current?.subject || '');
  if (!microsoftLinkedFromSubject(subject)) return '';
  // A Runner Microsoft login is also proof for Sytronic Account. Link it
  // before returning to the app so both systems show the same binding.
  const account = await bindMicrosoftToHubAccount(env, hubUid, subject);
  if (account?.microsoftSubject) {
    profile.microsoftSubject = account.microsoftSubject;
    await adoptMicrosoftSubject(env, userId, account.microsoftSubject, now);
    return account.microsoftSubject;
  }
  return '';
}

async function reconcileLinkedHubIdentity(env, user) {
  // Only refresh an existing Sytronic Account link here. Recreating a link
  // from the Microsoft subject would undo an explicit "unlink account".
  const link = await env.DB.prepare('SELECT hub_uid FROM hub_links WHERE user_id = ?1').bind(user.id).first();
  if (!link) return user;
  const account = await lookupHubIdentity(env, { uid: Number(link.hub_uid) });
  if (!account || Number(account.uid) !== Number(link.hub_uid)) return user;
  const now = new Date().toISOString();
  await writeHubIdentityFields(env, user.id, account, now);
  if (account.microsoftSubject) await adoptMicrosoftSubject(env, user.id, account.microsoftSubject, now);
  const refreshed = await env.DB.prepare('SELECT subject FROM users WHERE id = ?1').bind(user.id).first();
  if (refreshed?.subject) user.subject = refreshed.subject;
  return user;
}

async function upsertMicrosoftCloudUser(env, subject, displayName, email, now) {
  await env.DB.prepare(
    `INSERT INTO users (subject, display_name, email, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT(subject) DO UPDATE SET display_name = excluded.display_name, email = excluded.email, updated_at = excluded.updated_at`,
  )
    .bind(subject, displayName, email, now)
    .run();
  return env.DB.prepare('SELECT id, subject, display_name, email FROM users WHERE subject = ?1').bind(subject).first();
}

async function resolveMicrosoftCloudUser(env, subject, displayName, email, now) {
  const hubAccount = await lookupHubIdentity(env, { microsoft_subject: subject });
  let user = null;
  if (hubAccount) {
    // This Microsoft identity is already bound to a Sytronic Account.
    // Prefer the cloud account already linked to that Sytronic Account.
    const linked = await env.DB.prepare('SELECT user_id FROM hub_links WHERE hub_uid = ?1').bind(hubAccount.uid).first();
    if (linked) {
      user = await env.DB.prepare('SELECT id, subject, display_name, email FROM users WHERE id = ?1').bind(linked.user_id).first();
      if (user) {
        await adoptMicrosoftSubject(env, user.id, subject, now);
        await writeHubIdentityFields(env, user.id, hubAccount, now);
        user = await env.DB.prepare('SELECT id, subject, display_name, email FROM users WHERE id = ?1').bind(user.id).first();
      }
    }
    if (!user) {
      user = await upsertMicrosoftCloudUser(env, subject, displayName, email, now);
      if (user) {
        const existingLink = await env.DB.prepare('SELECT hub_uid FROM hub_links WHERE user_id = ?1').bind(user.id).first();
        if (!existingLink) {
          await env.DB.prepare(
            `INSERT INTO hub_links
              (user_id, hub_uid, hub_username, hub_nickname, hub_avatar, share_playtime, share_status, linked_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, ?6, ?6)`,
          ).bind(user.id, hubAccount.uid, hubAccount.username, hubAccount.nickname, hubAccount.avatar, now).run();
        }
      }
    }
  }
  if (!user) user = await upsertMicrosoftCloudUser(env, subject, displayName, email, now);
  return user;
}

async function linkMicrosoftToRunnerAccount(env, user, subject, now) {
  const value = normalizeText(subject, 220);
  if (!microsoftLinkedFromSubject(value)) throw new HttpError(400, 'Microsoft sign-in did not return a valid account identity.');
  const link = await env.DB.prepare('SELECT hub_uid FROM hub_links WHERE user_id = ?1').bind(user.id).first();
  if (!link) throw new HttpError(409, 'Connect a Sytronic Account before linking Microsoft.');
  const owner = await env.DB.prepare('SELECT id FROM users WHERE subject = ?1 AND id <> ?2').bind(value, user.id).first();
  if (owner) throw new HttpError(409, 'This Microsoft account is already linked to another Runner Cloud account.');
  const hubUid = Number(link.hub_uid);
  const account = await bindMicrosoftToHubAccount(env, hubUid, value);
  if (!account) throw new HttpError(409, 'This Microsoft account cannot be linked to your Sytronic Account.');
  if (!(await adoptMicrosoftSubject(env, user.id, value, now))) {
    throw new HttpError(409, 'This Microsoft account is already linked to another Runner Cloud account.');
  }
  await writeHubIdentityFields(env, user.id, account, now);
  user.subject = value;
  return user;
}

async function unlinkMicrosoftFromRunnerAccount(env, user, now) {
  const link = await env.DB.prepare('SELECT hub_uid FROM hub_links WHERE user_id = ?1').bind(user.id).first();
  if (!link) throw new HttpError(409, 'Connect a Sytronic Account before unlinking Microsoft.');
  const hubUid = Number(link.hub_uid);
  const subject = String(user.subject || '');
  if (!microsoftLinkedFromSubject(subject)) return { user, changed: false };
  const fallback = `hub:${hubUid}`;
  const owner = await env.DB.prepare('SELECT id FROM users WHERE subject = ?1 AND id <> ?2').bind(fallback, user.id).first();
  if (owner) throw new HttpError(409, 'Could not switch this account back to Sytronic Account sign-in.');
  const result = await unbindMicrosoftFromHubAccount(env, hubUid, subject);
  if (!result || result.ok !== true) {
    const reason = String(result?.error || '');
    if (reason === 'microsoft_is_last_sign_in_method') {
      throw new HttpError(409, 'Microsoft is your only Sytronic Account sign-in method. Set a password or add another sign-in method first.');
    }
    if (reason === 'microsoft_subject_mismatch') {
      throw new HttpError(409, 'The Microsoft account binding in Sytronic Account has changed. Refresh and try again.');
    }
    throw new HttpError(502, 'Could not update the Microsoft binding in Sytronic Account. Try again.');
  }
  await env.DB.prepare('UPDATE users SET subject = ?1, updated_at = ?2 WHERE id = ?3').bind(fallback, now, user.id).run();
  await env.DB.prepare("UPDATE sessions SET method = 'hub' WHERE user_id = ?1 AND method = 'microsoft'").bind(user.id).run();
  const updated = await env.DB.prepare('SELECT id, subject, display_name, email FROM users WHERE id = ?1').bind(user.id).first();
  updated.auth_method = 'hub';
  return { user: updated, changed: true };
}

async function handleHubOAuthCallback(request, env) {
  const url = new URL(request.url);
  const state = normalizeText(url.searchParams.get('state'), 300);
  const code = String(url.searchParams.get('code') || '');
  const oauthError = String(url.searchParams.get('error') || '');
  if (!state) return htmlPage('Could not connect Sytronic Hub', 'The authorization response is missing its state. Please try connecting again from Sytronic Runner.', false, 400);
  const row = await env.DB.prepare('SELECT * FROM hub_oauth_states WHERE state = ?1').bind(state).first();
  if (!row || Date.parse(row.expires_at) <= Date.now()) {
    return htmlPage('Connection expired', 'This Sytronic Hub connection request has expired. Please start again from Sytronic Runner.', false, 400);
  }
  if (row.status !== 'pending') {
    return htmlPage('Connection already handled', 'This Sytronic Hub connection request was already used. Please start again from Sytronic Runner.', false, 409);
  }
  if (oauthError || !code) {
    const message = oauthError === 'access_denied'
      ? 'Sytronic Hub authorization was cancelled.'
      : 'Sytronic Hub did not authorize the connection. Please try again.';
    await markHubStateError(env, state, message);
    return htmlPage('Connection cancelled', message, false, 400);
  }

  try {
    const token = await hubExchangeCode(env, request, code);
    const profile = await hubUserInfo(env, token.access_token);
    const now = new Date().toISOString();
    const hubUid = profile.uid;
    let effectiveUserId = row.user_id ? Number(row.user_id) : null;

    if (row.mode === 'link') {
      if (!effectiveUserId) throw new HttpError(400, 'This link request is missing its cloud account. Start again from Sytronic Runner.');
      const current = await env.DB.prepare('SELECT user_id FROM hub_links WHERE user_id = ?1').bind(effectiveUserId).first();
      if (current) throw new HttpError(409, 'This Sytronic Cloud account is already linked to a Sytronic Hub account. Unlink it first.');
      const other = await env.DB.prepare('SELECT user_id FROM hub_links WHERE hub_uid = ?1').bind(hubUid).first();
      if (other) throw new HttpError(409, 'This Sytronic Hub account is already linked to another Sytronic Cloud account.');
      await env.DB.prepare(
        `INSERT INTO hub_links
          (user_id, hub_uid, hub_username, hub_nickname, hub_avatar, share_playtime, share_status, linked_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, ?6, ?6)`,
      ).bind(effectiveUserId, hubUid, profile.username, profile.nickname, profile.avatar, now).run();
    } else if (row.mode === 'login') {
      const existingLink = await env.DB.prepare('SELECT * FROM hub_links WHERE hub_uid = ?1').bind(hubUid).first();
      if (existingLink) {
        effectiveUserId = Number(existingLink.user_id);
        if (profile.microsoftSubject) {
          const currentUser = await env.DB.prepare('SELECT subject FROM users WHERE id = ?1').bind(effectiveUserId).first();
          if (currentUser && String(currentUser.subject).startsWith('hub:')) {
            const otherUser = await env.DB.prepare('SELECT id FROM users WHERE subject = ?1 AND id <> ?2')
              .bind(profile.microsoftSubject, effectiveUserId).first();
            if (!otherUser) {
              await env.DB.prepare('UPDATE users SET subject = ?1, updated_at = ?2 WHERE id = ?3')
                .bind(profile.microsoftSubject, now, effectiveUserId).run();
            }
          }
        }
        await env.DB.prepare(
          'UPDATE hub_links SET hub_username = ?1, hub_nickname = ?2, hub_avatar = ?3, updated_at = ?4 WHERE user_id = ?5',
        ).bind(profile.username, profile.nickname, profile.avatar, now, effectiveUserId).run();
      } else {
        let cloudUser = null;
        if (profile.microsoftSubject) {
          cloudUser = await env.DB.prepare('SELECT id FROM users WHERE subject = ?1').bind(profile.microsoftSubject).first();
        }
        if (cloudUser) {
          effectiveUserId = Number(cloudUser.id);
        } else {
          const subject = profile.microsoftSubject || `hub:${hubUid}`;
          await env.DB.prepare(
            `INSERT INTO users (subject, display_name, email, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)
             ON CONFLICT(subject) DO UPDATE SET display_name = excluded.display_name, email = excluded.email, updated_at = excluded.updated_at`,
          ).bind(subject, profile.nickname, profile.email, now).run();
          cloudUser = await env.DB.prepare('SELECT id FROM users WHERE subject = ?1').bind(subject).first();
          effectiveUserId = Number(cloudUser.id);
        }
        const current = await env.DB.prepare('SELECT * FROM hub_links WHERE user_id = ?1').bind(effectiveUserId).first();
        if (current) throw new HttpError(409, 'The linked Microsoft account is already connected to a different Sytronic Hub account.');
        await env.DB.prepare(
          `INSERT INTO hub_links
            (user_id, hub_uid, hub_username, hub_nickname, hub_avatar, share_playtime, share_status, linked_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, ?6, ?6)`,
        ).bind(effectiveUserId, hubUid, profile.username, profile.nickname, profile.avatar, now).run();
      }
    } else {
      throw new HttpError(400, 'Unknown Sytronic Hub connection mode.');
    }
    await syncHubMicrosoftBinding(env, effectiveUserId, hubUid, profile, now);
    await env.DB.prepare(
      "UPDATE hub_oauth_states SET status = 'completed', error = NULL, user_id = ?1, hub_uid = ?2 WHERE state = ?3",
    ).bind(effectiveUserId, hubUid, state).run();
    return htmlPage('Sytronic Hub connected', 'Your Sytronic Hub account is connected. You can close this window and return to Sytronic Runner.', true, 200);
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Sytronic Hub connection failed. Please try again.';
    await markHubStateError(env, state, message);
    return htmlPage('Could not connect Sytronic Hub', message, false, error instanceof HttpError ? error.status : 500);
  }
}

async function startHubAuth(request, env, user) {
  const body = await readJson(request, 8_192);
  const mode = body.mode === 'link' ? 'link' : body.mode === 'login' ? 'login' : '';
  if (!mode) throw new HttpError(400, 'Choose Sytronic Hub sign-in or account linking.');
  let userId = null;
  if (mode === 'link') {
    if (!user) throw new HttpError(401, 'Sign in to Sytronic Cloud before connecting a Sytronic Hub account.');
    const current = await env.DB.prepare('SELECT user_id FROM hub_links WHERE user_id = ?1').bind(user.id).first();
    if (current) throw new HttpError(409, 'This Sytronic Cloud account is already linked. Unlink your current Sytronic Hub account first.');
    userId = Number(user.id);
  }
  const state = randomToken(32);
  const pollToken = randomToken(32);
  const pollHash = await digestHex(pollToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + HUB_OAUTH_STATE_TTL_MS).toISOString();
  await env.DB.prepare('DELETE FROM hub_oauth_states WHERE expires_at <= ?1').bind(now.toISOString()).run();
  await env.DB.prepare(
    `INSERT INTO hub_oauth_states (state, poll_hash, mode, user_id, status, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6)`,
  ).bind(state, pollHash, mode, userId, now.toISOString(), expiresAt).run();
  return { authorizeUrl: hubAuthorizeUrl(env, request, state), pollToken, expiresAt };
}

async function pollHubAuth(request, env) {
  const body = await readJson(request, 4_096);
  const pollToken = normalizeText(body.pollToken, 200);
  if (!pollToken) throw new HttpError(400, 'Sytronic Hub sign-in is missing its polling token.');
  const row = await env.DB.prepare('SELECT * FROM hub_oauth_states WHERE poll_hash = ?1').bind(await digestHex(pollToken)).first();
  if (!row) return { status: 'expired' };
  if (Date.parse(row.expires_at) <= Date.now()) {
    await env.DB.prepare('DELETE FROM hub_oauth_states WHERE state = ?1').bind(row.state).run();
    return { status: 'expired' };
  }
  if (row.status === 'pending') return { status: 'pending' };
  if (row.status === 'error') {
    await env.DB.prepare('DELETE FROM hub_oauth_states WHERE state = ?1').bind(row.state).run();
    return { status: 'error', error: row.error || 'Sytronic Hub connection failed. Please try again.' };
  }
  if (row.status !== 'completed') return { status: 'error', error: 'Sytronic Hub connection did not complete.' };
  if (row.mode === 'login') {
    const user = await env.DB.prepare('SELECT id, subject, display_name, email FROM users WHERE id = ?1').bind(row.user_id).first();
    if (!user) {
      await env.DB.prepare('DELETE FROM hub_oauth_states WHERE state = ?1').bind(row.state).run();
      return { status: 'error', error: 'The Sytronic Cloud account for this Sytronic Hub profile could not be found.' };
    }
    const session = await createCloudSession(env, user.id, 'hub');
    const hub = await hubSummary(env, user.id);
    await env.DB.prepare('DELETE FROM hub_oauth_states WHERE state = ?1').bind(row.state).run();
    return {
      status: 'success',
      token: session.token,
      expiresAt: session.expiresAt,
      user: userJson(user),
      hub,
      signInMethod: 'hub',
      microsoftLinked: microsoftLinkedFromSubject(user.subject),
    };
  }
  const hub = await hubSummary(env, row.user_id);
  await env.DB.prepare('DELETE FROM hub_oauth_states WHERE state = ?1').bind(row.state).run();
  return { status: 'success', hub };
}

async function verifyHubProfileSecret(request, env) {
  const expected = String(env.SYTRONIC_HUB_PROFILE_SECRET || '');
  if (!expected) throw new HttpError(503, 'Sytronic Hub profile sharing is not configured yet.');
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ')) throw new HttpError(401, 'Sytronic Hub profile authorization is missing.');
  const presented = new TextEncoder().encode(header.slice(7));
  const wanted = new TextEncoder().encode(expected);
  let difference = presented.length ^ wanted.length;
  const length = Math.max(presented.length, wanted.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (presented[index] || 0) ^ (wanted[index] || 0);
  }
  if (difference !== 0) throw new HttpError(401, 'Sytronic Hub profile authorization is invalid.');
}

async function sharedHubProfile(env, hubUid) {
  const link = await env.DB.prepare('SELECT * FROM hub_links WHERE hub_uid = ?1').bind(hubUid).first();
  if (!link) return { linked: false };
  const playtime = {
    shared: Boolean(link.share_playtime),
    totalSeconds: 0,
    lastPlayedAt: null,
  };
  if (link.share_playtime) {
    const total = await env.DB.prepare(
      'SELECT COALESCE(SUM(duration_seconds), 0) AS totalSeconds, MAX(ended_at) AS lastPlayedAt FROM play_sessions WHERE user_id = ?1',
    ).bind(link.user_id).first();
    playtime.totalSeconds = Number(total?.totalSeconds) || 0;
    playtime.lastPlayedAt = total?.lastPlayedAt || null;
  }
  const status = { shared: Boolean(link.share_status), playing: null };
  if (link.share_status) {
    const presence = await env.DB.prepare('SELECT game_name, started_at, last_seen_at FROM hub_presence WHERE user_id = ?1').bind(link.user_id).first();
    if (presence) {
      const age = Date.now() - Date.parse(presence.last_seen_at);
      if (Number.isFinite(age) && age >= 0 && age <= HUB_PRESENCE_TTL_MS) {
        status.playing = { gameName: presence.game_name, startedAt: presence.started_at, lastSeenAt: presence.last_seen_at };
      }
    }
  }
  return {
    linked: true,
    hubUid: Number(link.hub_uid),
    updatedAt: link.updated_at,
    playtime,
    status,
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
  await reconcileLinkedHubIdentity(env, user);
  const gamesQuery = await env.DB.prepare(
    `SELECT profile_id AS profileId, game_name AS gameName, profile_name AS profileName,
            edition, executable_name AS executableName, device_name AS deviceName,
            SUM(duration_seconds) AS totalSeconds, COUNT(*) AS sessions,
            MAX(ended_at) AS lastPlayedAt
       FROM play_sessions WHERE user_id = ?1
      GROUP BY profile_id, game_name, profile_name, edition, executable_name, device_name
      ORDER BY totalSeconds DESC, lastPlayedAt DESC`,
  )
    .bind(user.id)
    .all();
  const games = (gamesQuery.results || []).map((row) => ({
    profileId: row.profileId,
    gameName: row.gameName,
    profileName: String(row.profileName || ''),
    edition: String(row.edition || ''),
    executableName: String(row.executableName || ''),
    deviceName: String(row.deviceName || ''),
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
    hub: await hubSummary(env, user.id),
    signInMethod: user.auth_method === 'hub' ? 'hub' : 'microsoft',
    microsoftLinked: microsoftLinkedFromSubject(user.subject),
  };
}

function parsePlaySession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = normalizeText(raw.id, 100);
  const profileId = normalizeText(raw.profileId, 100);
  const gameName = normalizeText(raw.gameName, 80);
  const profileName = normalizeText(raw.profileName ?? raw.profile_name, 80) || gameName;
  const edition = normalizeText(raw.edition, 20);
  const executableName = normalizeText(raw.executableName ?? raw.executable_name, 120);
  const deviceName = normalizeText(raw.deviceName ?? raw.device_name, 80);
  const started = Date.parse(raw.startedAt);
  const ended = Date.parse(raw.endedAt);
  if (!id || !profileId || !gameName || !Number.isFinite(started) || !Number.isFinite(ended) || ended < started) return null;
  const durationSeconds = Math.min(MAX_SESSION_SECONDS, Math.max(1, Math.round((ended - started) / 1000)));
  return {
    id,
    profileId,
    gameName,
    profileName,
    edition,
    executableName,
    deviceName,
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

function microsoftTenant(env) {
  return encodeURIComponent(String(env.SYTRONIC_MICROSOFT_TENANT || 'common').trim() || 'common');
}

async function startMicrosoftDeviceAuth(env) {
  if (!env.MICROSOFT_CLIENT_ID) throw new HttpError(503, 'Microsoft sign-in is not configured.');
  let response;
  try {
    response = await fetch(`https://login.microsoftonline.com/${microsoftTenant(env)}/oauth2/v2.0/devicecode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'Sytronic-Runner-Web/1',
      },
      body: new URLSearchParams({
        client_id: env.MICROSOFT_CLIENT_ID,
        scope: 'openid profile email User.Read',
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Microsoft sign-in. Try again shortly.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.device_code || !data.user_code) {
    throw new HttpError(502, data.error_description || data.error || 'Microsoft sign-in could not be started.');
  }
  return {
    deviceCode: String(data.device_code),
    userCode: String(data.user_code),
    verificationUri: String(data.verification_uri || 'https://login.microsoft.com/device'),
    interval: Math.max(1, Number(data.interval) || 5),
    expiresIn: Math.max(60, Number(data.expires_in) || 900),
  };
}

async function pollMicrosoftDeviceAuth(env, deviceCode) {
  if (!env.MICROSOFT_CLIENT_ID) throw new HttpError(503, 'Microsoft sign-in is not configured.');
  let response;
  try {
    response = await fetch(`https://login.microsoftonline.com/${microsoftTenant(env)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'Sytronic-Runner-Web/1',
      },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: env.MICROSOFT_CLIENT_ID,
        device_code: deviceCode,
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Microsoft sign-in. Try again shortly.');
  }
  const data = await response.json().catch(() => ({}));
  const error = String(data.error || '');
  if (error === 'authorization_pending') return { status: 'pending' };
  if (error === 'slow_down') return { status: 'slow_down' };
  if (error === 'expired_token') return { status: 'expired' };
  if (error === 'authorization_declined' || error === 'access_denied') return { status: 'declined' };
  if (!response.ok || !data.id_token) {
    throw new HttpError(502, data.error_description || error || 'Microsoft sign-in failed.');
  }
  let claims;
  try {
    claims = await verifyMicrosoftIdToken(data.id_token, env);
  } catch (tokenError) {
    if (tokenError instanceof HttpError && tokenError.status === 401) throw new HttpError(400, tokenError.message);
    throw tokenError;
  }
  return { status: 'success', claims };
}

function webMicrosoftRedirectUri(env) {
  return String(
    env.SYTRONIC_WEB_MICROSOFT_REDIRECT_URI || 'https://account.sytronichub.com/oauth/complete/microsoft/',
  ).trim();
}

function webMicrosoftConfig(env) {
  if (!env.MICROSOFT_CLIENT_ID) throw new HttpError(503, 'Microsoft sign-in is not configured.');
  const tenant = String(env.SYTRONIC_MICROSOFT_TENANT || 'common').trim() || 'common';
  return {
    clientId: String(env.MICROSOFT_CLIENT_ID),
    tenant,
    redirectUri: webMicrosoftRedirectUri(env),
    scope: 'openid profile email',
  };
}

async function exchangeWebMicrosoftCode(env, code, codeVerifier) {
  if (!env.MICROSOFT_CLIENT_ID) throw new HttpError(503, 'Microsoft sign-in is not configured.');
  let response;
  try {
    response = await fetch(`https://login.microsoftonline.com/${microsoftTenant(env)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'Sytronic-Runner-Web/1',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: env.MICROSOFT_CLIENT_ID,
        code,
        redirect_uri: webMicrosoftRedirectUri(env),
        code_verifier: codeVerifier,
        scope: 'openid profile email',
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Microsoft sign-in. Try again shortly.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.id_token) {
    throw new HttpError(400, data.error_description || data.error || 'Microsoft OAuth sign-in failed.');
  }
  try {
    return await verifyMicrosoftIdToken(data.id_token, env);
  } catch (tokenError) {
    if (tokenError instanceof HttpError && tokenError.status === 401) throw new HttpError(400, tokenError.message);
    throw tokenError;
  }
}

async function finishWebMicrosoftAuth(request, env, mode, claims) {
  const subject = `${claims.tid}:${claims.sub}`;
  const nowIso = new Date().toISOString();
  if (mode === 'link') {
    const { user } = await currentSession(request, env);
    const updated = await linkMicrosoftToRunnerAccount(env, user, subject, nowIso);
    return { status: 'success', ok: true, ...(await summary(env, updated)) };
  }
  const displayName = normalizeText(claims.name || claims.preferred_username || 'Sytronic user', 120) || 'Sytronic user';
  const email = normalizeText(claims.email || claims.preferred_username || '', 254);
  const user = await resolveMicrosoftCloudUser(env, subject, displayName, email, nowIso);
  const session = await createCloudSession(env, user.id, 'microsoft');
  return {
    status: 'success',
    token: session.token,
    expiresAt: session.expiresAt,
    user: userJson(user),
    hub: await hubSummary(env, user.id),
    signInMethod: 'microsoft',
    microsoftLinked: microsoftLinkedFromSubject(user.subject),
  };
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
    const user = await resolveMicrosoftCloudUser(env, subject, displayName, email, nowIso);
    const session = await createCloudSession(env, user.id, 'microsoft');
    return json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: userJson(user),
      hub: await hubSummary(env, user.id),
      signInMethod: 'microsoft',
      microsoftLinked: microsoftLinkedFromSubject(user.subject),
    });
  }
  if (path === '/api/web/auth/microsoft/start') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const body = await readJson(request, 1_024);
    if (body.mode === 'link') await currentSession(request, env);
    return json(await startMicrosoftDeviceAuth(env));
  }
  if (path === '/api/web/auth/microsoft/poll') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const body = await readJson(request, 4_096);
    const deviceCode = normalizeText(body.deviceCode, 300);
    if (!deviceCode) throw new HttpError(400, 'Microsoft sign-in is missing its device code.');
    const result = await pollMicrosoftDeviceAuth(env, deviceCode);
    if (result.status !== 'success') return json(result);
    return json(await finishWebMicrosoftAuth(request, env, body.mode, result.claims));
  }
  if (path === '/api/web/auth/microsoft/config') {
    if (method !== 'GET') return methodNotAllowed(['GET']);
    return json(webMicrosoftConfig(env));
  }
  if (path === '/api/web/auth/microsoft/exchange') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const body = await readJson(request, 16_384);
    const code = normalizeText(body.code, 4_096);
    const codeVerifier = normalizeText(body.codeVerifier, 200);
    if (!code || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
      throw new HttpError(400, 'A valid Microsoft authorization code and PKCE verifier are required.');
    }
    const claims = await exchangeWebMicrosoftCode(env, code, codeVerifier);
    return json(await finishWebMicrosoftAuth(request, env, body.mode === 'link' ? 'link' : 'login', claims));
  }
  if (path === '/api/auth/logout') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const { tokenHash } = await currentSession(request, env);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash).run();
    return json({ ok: true });
  }

  if (path === '/api/hub/oauth/callback') {
    if (method !== 'GET') return methodNotAllowed(['GET']);
    return handleHubOAuthCallback(request, env);
  }
  if (path === '/api/hub/auth/poll') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    return json(await pollHubAuth(request, env));
  }
  if (path === '/api/hub/auth/start') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    let hubAuthUser = null;
    if ((request.headers.get('authorization') || '').startsWith('Bearer ')) {
      hubAuthUser = (await currentSession(request, env)).user;
    }
    return json(await startHubAuth(request, env, hubAuthUser));
  }
  if (path.startsWith('/api/hub/profile/')) {
    if (method !== 'GET') return methodNotAllowed(['GET']);
    await verifyHubProfileSecret(request, env);
    const rawUid = decodeURIComponent(path.slice('/api/hub/profile/'.length));
    const hubUid = Number(rawUid);
    if (!Number.isSafeInteger(hubUid) || hubUid <= 0) throw new HttpError(404, 'Sytronic Hub profile not found.');
    return json(await sharedHubProfile(env, hubUid));
  }
  if (path === '/api/hub/microsoft-binding/released') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    await verifyHubProfileSecret(request, env);
    const body = await readJson(request, 4_096);
    const hubUid = Number(body.hub_uid);
    const subject = normalizeText(body.microsoft_subject, 220);
    if (!Number.isSafeInteger(hubUid) || hubUid <= 0 || !subject) {
      throw new HttpError(400, 'A valid Sytronic Account and Microsoft subject are required.');
    }
    const link = await env.DB.prepare('SELECT user_id FROM hub_links WHERE hub_uid = ?1').bind(hubUid).first();
    if (!link) return json({ ok: true, changed: false });
    const user = await env.DB.prepare('SELECT id, subject FROM users WHERE id = ?1').bind(link.user_id).first();
    let changed = false;
    if (user && String(user.subject || '') === subject) {
      const fallback = `hub:${hubUid}`;
      const owner = await env.DB.prepare('SELECT id FROM users WHERE subject = ?1 AND id <> ?2').bind(fallback, user.id).first();
      if (!owner) {
        await env.DB.prepare('UPDATE users SET subject = ?1, updated_at = ?2 WHERE id = ?3')
          .bind(fallback, new Date().toISOString(), user.id).run();
        changed = true;
      }
    }
    return json({ ok: true, changed });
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
          (user_id, client_session_id, profile_id, game_name, profile_name, edition, executable_name, device_name, started_at, ended_at, duration_seconds, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(user_id, client_session_id) DO NOTHING`,
      ).bind(
        user.id,
        session.id,
        session.profileId,
        session.gameName,
        session.profileName,
        session.edition,
        session.executableName,
        session.deviceName,
        session.startedAt,
        session.endedAt,
        session.durationSeconds,
        now,
      ),
    );
    await env.DB.batch(statements);
    return json({ ok: true, accepted: sessions.length });
  }
  if (path === '/api/hub/sharing') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const body = await readJson(request, 4_096);
    if (typeof body.sharePlaytime !== 'boolean' || typeof body.shareStatus !== 'boolean') {
      throw new HttpError(400, 'Choose whether to share playtime and current game status.');
    }
    const link = await env.DB.prepare('SELECT user_id FROM hub_links WHERE user_id = ?1').bind(user.id).first();
    if (!link) throw new HttpError(409, 'Connect a Sytronic Hub account first.');
    const now = new Date().toISOString();
    await env.DB.prepare(
      'UPDATE hub_links SET share_playtime = ?1, share_status = ?2, updated_at = ?3 WHERE user_id = ?4',
    ).bind(body.sharePlaytime ? 1 : 0, body.shareStatus ? 1 : 0, now, user.id).run();
    if (!body.shareStatus) {
      await env.DB.prepare('DELETE FROM hub_presence WHERE user_id = ?1').bind(user.id).run();
    }
    return json({ hub: await hubSummary(env, user.id) });
  }
  if (path === '/api/hub/link') {
    if (method !== 'DELETE') return methodNotAllowed(['DELETE']);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM hub_links WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM hub_presence WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM hub_oauth_states WHERE user_id = ?1').bind(user.id),
    ]);
    return json({ ok: true, hub: emptyHubSummary() });
  }
  if (path === '/api/hub/presence') {
    if (method !== 'POST') return methodNotAllowed(['POST']);
    const body = await readJson(request, 4_096);
    if (body.playing === null || body.playing === undefined) {
      await env.DB.prepare('DELETE FROM hub_presence WHERE user_id = ?1').bind(user.id).run();
      return json({ ok: true });
    }
    const profileId = normalizeText(body.playing.profileId, 100);
    const gameName = normalizeText(body.playing.gameName, 80);
    const started = Date.parse(body.playing.startedAt);
    if (!profileId || !gameName || !Number.isFinite(started)) throw new HttpError(400, 'Invalid current game status.');
    const link = await env.DB.prepare('SELECT user_id, share_status FROM hub_links WHERE user_id = ?1').bind(user.id).first();
    if (!link || !link.share_status) return json({ ok: true });
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO hub_presence (user_id, profile_id, game_name, started_at, last_seen_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(user_id) DO UPDATE SET
         profile_id = excluded.profile_id,
         game_name = excluded.game_name,
         started_at = excluded.started_at,
         last_seen_at = excluded.last_seen_at`,
    ).bind(user.id, profileId, gameName, new Date(started).toISOString(), now).run();
    return json({ ok: true });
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
  if (path === '/api/account/microsoft') {
    if (method === 'POST') {
      const body = await readJson(request, 65_536);
      let claims;
      try {
        claims = await verifyMicrosoftIdToken(body.idToken, env);
      } catch (error) {
        // Do not let a mistyped/expired Microsoft link token look like an
        // expired Sytronic Cloud session to the account manager.
        if (error instanceof HttpError && error.status === 401) throw new HttpError(400, error.message);
        throw error;
      }
      const subject = `${claims.tid}:${claims.sub}`;
      const updated = await linkMicrosoftToRunnerAccount(env, user, subject, new Date().toISOString());
      return json({ ok: true, ...(await summary(env, updated)) });
    }
    if (method === 'DELETE') {
      const result = await unlinkMicrosoftFromRunnerAccount(env, user, new Date().toISOString());
      return json({ ok: true, ...result, ...(await summary(env, result.user)) });
    }
    return methodNotAllowed(['POST', 'DELETE']);
  }
  if (path === '/api/account') {
    if (method !== 'DELETE') return methodNotAllowed(['DELETE']);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM backups WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM play_sessions WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM hub_presence WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM hub_links WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM hub_oauth_states WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(user.id),
    ]);
    return json({ ok: true });
  }
  throw new HttpError(404, 'Not found.');
}

function allowedWebOrigin(request, env) {
  const origin = request.headers.get('origin') || '';
  if (!origin) return '';
  const allowed = String(env?.SYTRONIC_WEB_ORIGINS || 'https://runner.sytronichub.com')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return allowed.includes(origin) ? origin : '';
}

function corsHeaders(origin) {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function withWebCors(response, origin) {
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set('access-control-allow-origin', origin);
  const vary = headers.get('vary');
  headers.set('vary', vary ? `${vary}, Origin` : 'Origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env) {
    const origin = allowedWebOrigin(request, env);
    if (request.method.toUpperCase() === 'OPTIONS' && origin) {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let response;
    try {
      response = await handle(request, env);
    } catch (error) {
      if (error instanceof HttpError) {
        response = json({ error: error.message }, error.status);
      } else {
        console.error('sytronic-cloud error', error?.message || error);
        response = json({ error: 'Sytronic Cloud is temporarily unavailable. Try again shortly.' }, 500);
      }
    }
    return withWebCors(response, origin);
  },
};

export const cloudInternals = {
  verifyMicrosoftIdToken,
  parsePlaySession,
  validateBackup,
  digestHex,
  base64UrlBytes,
  hubSummaryFromRow,
  hubAuthorizeUrl,
  emptyHubSummary,
  escapeHtml,
  resolveMicrosoftCloudUser,
  syncHubMicrosoftBinding,
  linkMicrosoftToRunnerAccount,
  unlinkMicrosoftFromRunnerAccount,
  finishWebMicrosoftAuth,
  maskEmail,
};
