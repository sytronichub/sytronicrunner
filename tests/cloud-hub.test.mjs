import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import worker, { cloudInternals } from '../cloud/src/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class Statement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.args = [];
  }

  bind(...args) {
    this.args = args;
    return this;
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.args) ?? null;
  }

  async all() {
    return { success: true, results: this.db.prepare(this.sql).all(...this.args) };
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
  }
}

function makeD1() {
  const db = new DatabaseSync(':memory:');
  for (const name of ['0001_initial.sql', '0002_hub_sso.sql', '0003_session_auth_method.sql', '0004_play_session_device.sql', '0005_play_session_game_metadata.sql']) {
    db.exec(fs.readFileSync(path.join(root, 'cloud', 'migrations', name), 'utf8'));
  }
  return {
    db,
    DB: {
      prepare(sql) {
        return new Statement(db, sql);
      },
      async batch(statements) {
        db.exec('BEGIN');
        try {
          const results = statements.map((statement) => statement.db.prepare(statement.sql).run(...statement.args));
          db.exec('COMMIT');
          return results;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
}

async function callWorker(env, pathname, { method = 'GET', token = null, body = undefined } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return worker.fetch(new Request(`https://cloud.test${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
}

test('Worker links Hub OAuth, shares opted-in stats/presence by hub UID, and supports Hub login', async (t) => {
  const { db, DB } = makeD1();
  const now = new Date().toISOString();
  const alice = db.prepare(
    'INSERT INTO users (subject, display_name, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
  ).run('ms:alice', 'Alice', 'alice@example.com', now);
  const aliceId = Number(alice.lastInsertRowid);
  const cloudToken = 'alice-cloud-session';
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .run(await cloudInternals.digestHex(cloudToken), aliceId, now, '2099-01-01T00:00:00.000Z');
  db.prepare(
    `INSERT INTO play_sessions
      (user_id, client_session_id, profile_id, game_name, started_at, ended_at, duration_seconds, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).run(aliceId, 'session-1', 'game-1', 'Starlit Echo', '2026-12-26T00:00:00.000Z', '2026-12-26T00:01:30.000Z', 90, now);
  db.prepare(
    `INSERT INTO play_sessions
      (user_id, client_session_id, profile_id, game_name, started_at, ended_at, duration_seconds, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).run(aliceId, 'session-2', 'game-2', 'Other Game', '2026-12-26T00:02:00.000Z', '2026-12-26T00:03:00.000Z', 60, now);

  const env = {
    DB,
    SESSION_DAYS: '30',
    SYTRONIC_HUB_ORIGIN: 'https://hub.test',
    SYTRONIC_HUB_CLIENT_ID: 'runner-client',
    SYTRONIC_HUB_CLIENT_SECRET: 'runner-secret',
    SYTRONIC_HUB_REDIRECT_URI: 'https://cloud.test/api/hub/oauth/callback',
    SYTRONIC_HUB_PROFILE_SECRET: 'profile-secret',
  };
  const originalFetch = globalThis.fetch;
  let hubProfile = { uid: 4242, username: 'alice_hub', nickname: 'Alice on Hub', avatar: null, email: 'alice@hub.example' };
  const tokenBodies = [];
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target === 'https://hub.test/oauth/token') {
      const form = new URLSearchParams(init.body);
      tokenBodies.push(Object.fromEntries(form));
      assert.equal(form.get('client_id'), 'runner-client');
      assert.equal(form.get('client_secret'), 'runner-secret');
      assert.equal(form.get('redirect_uri'), 'https://cloud.test/api/hub/oauth/callback');
      return new Response(JSON.stringify({ access_token: 'hub-access', token_type: 'Bearer' }), { status: 200 });
    }
    if (target === 'https://hub.test/oauth/userinfo') {
      assert.equal(init.headers.authorization || init.headers.Authorization, 'Bearer hub-access');
      return new Response(JSON.stringify(hubProfile), { status: 200 });
    }
    throw new Error(`Unexpected fetch in Worker Hub test: ${target}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const before = await (await callWorker(env, '/api/me', { token: cloudToken })).json();
  assert.equal(before.hub.linked, false);
  assert.equal(before.signInMethod, 'microsoft');
  assert.equal(before.microsoftLinked, true);
  assert.equal(before.user.email, 'a***e@example.com');

  const linkStartResponse = await callWorker(env, '/api/hub/auth/start', { method: 'POST', token: cloudToken, body: { mode: 'link' } });
  assert.equal(linkStartResponse.status, 200);
  const linkStart = await linkStartResponse.json();
  assert.equal(linkStart.authorizeUrl.startsWith('https://hub.test/oauth/authorize?'), true);
  const linkAuthorize = new URL(linkStart.authorizeUrl);
  assert.equal(linkAuthorize.searchParams.get('client_id'), 'runner-client');
  assert.equal(linkAuthorize.searchParams.get('scope'), 'profile email identities');
  assert.equal(linkAuthorize.searchParams.get('redirect_uri'), 'https://cloud.test/api/hub/oauth/callback');
  const linkState = linkAuthorize.searchParams.get('state');

  const callback = await worker.fetch(
    new Request(`https://cloud.test/api/hub/oauth/callback?code=link-code&state=${linkState}`),
    env,
  );
  const callbackHtml = await callback.text();
  assert.equal(callback.status, 200, callbackHtml);
  assert.match(callbackHtml, /Sytronic Hub connected/);
  assert.equal(tokenBodies[0].redirect_uri, 'https://cloud.test/api/hub/oauth/callback');
  assert.equal(tokenBodies[0].grant_type, 'authorization_code');
  assert.equal(tokenBodies[0].code, 'link-code');

  const poll = await (await callWorker(env, '/api/hub/auth/poll', { method: 'POST', body: { pollToken: linkStart.pollToken } })).json();
  assert.equal(poll.status, 'success');
  assert.equal(poll.hub.linked, true);
  assert.equal(poll.hub.hub.uid, 4242);
  assert.equal(poll.hub.sharing.playtime, false);

  const duplicate = await callWorker(env, '/api/hub/auth/start', { method: 'POST', token: cloudToken, body: { mode: 'link' } });
  assert.equal(duplicate.status, 409);

  const profileBefore = await callWorker(env, '/api/hub/profile/4242', { token: 'profile-secret' });
  assert.equal((await profileBefore.json()).linked, true);
  assert.equal((await (await callWorker(env, '/api/hub/profile/4242', { token: 'profile-secret' })).json()).playtime.shared, false);
  assert.equal((await callWorker(env, '/api/hub/profile/4242')).status, 401);
  assert.equal((await callWorker(env, '/api/hub/profile/4242', { token: 'wrong' })).status, 401);

  const shareResponse = await callWorker(env, '/api/hub/sharing', {
    method: 'POST', token: cloudToken, body: { sharePlaytime: true, shareStatus: true },
  });
  assert.equal(shareResponse.status, 200);
  const sharedHub = (await shareResponse.json()).hub;
  assert.deepEqual(sharedHub.sharing, { playtime: true, status: true });

  const presence = await callWorker(env, '/api/hub/presence', {
    method: 'POST',
    token: cloudToken,
    body: { playing: { profileId: 'game-1', gameName: 'Starlit Echo', startedAt: '2026-12-26T01:00:00.000Z' } },
  });
  assert.equal(presence.status, 200);
  let profile = await (await callWorker(env, '/api/hub/profile/4242', { token: 'profile-secret' })).json();
  assert.equal(profile.linked, true);
  assert.equal(profile.playtime.shared, true);
  assert.equal(profile.playtime.totalSeconds, 150);
  assert.equal(profile.status.shared, true);
  assert.equal(profile.status.playing.gameName, 'Starlit Echo');

  await callWorker(env, '/api/hub/presence', { method: 'POST', token: cloudToken, body: { playing: null } });
  profile = await (await callWorker(env, '/api/hub/profile/4242', { token: 'profile-secret' })).json();
  assert.equal(profile.status.playing, null);

  const afterShare = await (await callWorker(env, '/api/me', { token: cloudToken })).json();
  assert.equal(afterShare.hub.linked, true);
  assert.equal(afterShare.hub.sharing.playtime, true);

  const unlink = await callWorker(env, '/api/hub/link', { method: 'DELETE', token: cloudToken });
  assert.equal(unlink.status, 200);
  assert.equal((await unlink.json()).hub.linked, false);
  assert.equal((await (await callWorker(env, '/api/hub/profile/4242', { token: 'profile-secret' })).json()).linked, false);

  hubProfile = { uid: 5151, username: 'hub_login_tester', nickname: 'Hub Login Tester', avatar: null, email: 'hub-login@example.com' };
  const loginStart = await (await callWorker(env, '/api/hub/auth/start', { method: 'POST', body: { mode: 'login' } })).json();
  const loginState = new URL(loginStart.authorizeUrl).searchParams.get('state');
  const loginCallback = await worker.fetch(new Request(`https://cloud.test/api/hub/oauth/callback?code=login-code&state=${loginState}`), env);
  assert.equal(loginCallback.status, 200);
  const loginResult = await (await callWorker(env, '/api/hub/auth/poll', { method: 'POST', body: { pollToken: loginStart.pollToken } })).json();
  assert.equal(loginResult.status, 'success');
  assert.equal(loginResult.signInMethod, 'hub');
  assert.equal(loginResult.microsoftLinked, false);
  assert.equal(loginResult.user.displayName, 'Hub Login Tester');
  assert.equal(loginResult.hub.hub.uid, 5151);
  assert.equal(typeof loginResult.token, 'string');
  const loginMe = await (await callWorker(env, '/api/me', { token: loginResult.token })).json();
  assert.equal(loginMe.user.displayName, 'Hub Login Tester');
  assert.equal(loginMe.hub.linked, true);
  assert.equal(loginMe.signInMethod, 'hub');
  assert.equal(loginMe.microsoftLinked, false);
  assert.equal(db.prepare('SELECT subject FROM users WHERE id = ?1').get(loginMe.user.id).subject, 'hub:5151');

  const deleteAccount = await callWorker(env, '/api/account', { method: 'DELETE', token: loginResult.token });
  assert.equal(deleteAccount.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM hub_links WHERE hub_uid = ?1').get(5151).count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users WHERE id = ?1').get(loginMe.user.id).count, 0);

  // A Hub account that linked Microsoft is matched to its existing Runner
  // Microsoft cloud account instead of starting with an empty data set.
  hubProfile = {
    uid: 6060,
    username: 'alice_hub_again',
    nickname: 'Alice via Hub',
    avatar: null,
    email: 'alice@hub.example',
    linked_microsoft_subject: 'ms:alice',
  };
  const matchedStart = await (await callWorker(env, '/api/hub/auth/start', { method: 'POST', body: { mode: 'login' } })).json();
  const matchedState = new URL(matchedStart.authorizeUrl).searchParams.get('state');
  const matchedCallback = await worker.fetch(
    new Request(`https://cloud.test/api/hub/oauth/callback?code=matched-code&state=${matchedState}`),
    env,
  );
  assert.equal(matchedCallback.status, 200);
  const matchedResult = await (await callWorker(env, '/api/hub/auth/poll', { method: 'POST', body: { pollToken: matchedStart.pollToken } })).json();
  assert.equal(matchedResult.status, 'success');
  assert.equal(matchedResult.user.id, aliceId);
  assert.equal(matchedResult.hub.hub.uid, 6060);
  const matchedMe = await (await callWorker(env, '/api/me', { token: matchedResult.token })).json();
  assert.equal(matchedMe.playtime.totalSeconds, 150);
  assert.equal(matchedMe.signInMethod, 'hub');
  assert.equal(matchedMe.microsoftLinked, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users WHERE id = ?1').get(aliceId).count, 1);

  // A brand-new Hub login with a linked Microsoft identity uses that subject
  // as the cloud account key, so later Microsoft sign-in reaches the same data.
  hubProfile = {
    uid: 7070,
    username: 'new_hub_user',
    nickname: 'New Hub User',
    avatar: null,
    email: 'new-hub@example.com',
    linked_microsoft_subject: 'tenant-new:subject-new',
  };
  const newStart = await (await callWorker(env, '/api/hub/auth/start', { method: 'POST', body: { mode: 'login' } })).json();
  const newState = new URL(newStart.authorizeUrl).searchParams.get('state');
  const newCallback = await worker.fetch(
    new Request(`https://cloud.test/api/hub/oauth/callback?code=new-code&state=${newState}`),
    env,
  );
  assert.equal(newCallback.status, 200);
  const newResult = await (await callWorker(env, '/api/hub/auth/poll', { method: 'POST', body: { pollToken: newStart.pollToken } })).json();
  assert.equal(newResult.status, 'success');
  assert.equal(newResult.microsoftLinked, true);
  assert.notEqual(newResult.user.id, aliceId);
  assert.equal(db.prepare('SELECT subject FROM users WHERE id = ?1').get(newResult.user.id).subject, 'tenant-new:subject-new');

  const invalidCallback = await worker.fetch(new Request('https://cloud.test/api/hub/oauth/callback?code=x&state=missing'), env);
  assert.equal(invalidCallback.status, 400);
});

test('Microsoft identity binding is shared between Sytronic Account and Runner Cloud', async (t) => {
  const { db, DB } = makeD1();
  const now = new Date().toISOString();
  const env = {
    DB,
    SESSION_DAYS: '30',
    SYTRONIC_HUB_ORIGIN: 'https://hub.test',
    SYTRONIC_HUB_PROFILE_SECRET: 'profile-secret',
  };
  const accounts = new Map([
    [777, { uid: 777, username: 'shared_account', nickname: 'Shared Account', avatar_url: null, linked_microsoft_subject: 'ms:shared' }],
    [888, { uid: 888, username: 'existing_hub_user', nickname: 'Existing Hub User', avatar_url: null, linked_microsoft_subject: 'ms:new' }],
    [999, { uid: 999, username: 'late_binder', nickname: 'Late Binder', avatar_url: null, linked_microsoft_subject: null }],
    [1000, { uid: 1000, username: 'runner_first', nickname: 'Runner First', avatar_url: null, linked_microsoft_subject: null }],
  ]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = new URL(String(url));
    if (target.origin !== 'https://hub.test') throw new Error(`Unexpected fetch in identity bridge test: ${url}`);
    assert.equal(
      ['/api/runner/identity/lookup', '/api/runner/identity/bind-microsoft', '/api/runner/identity/unbind-microsoft'].includes(target.pathname),
      true,
    );
    assert.equal(init.headers.authorization || init.headers.Authorization, 'Bearer profile-secret');
    const body = JSON.parse(init.body);
    let account = null;
    if (target.pathname === '/api/runner/identity/lookup') {
      if (body.microsoft_subject) {
        account = [...accounts.values()].find((item) => item.linked_microsoft_subject === body.microsoft_subject) || null;
      } else {
        account = accounts.get(Number(body.uid)) || null;
      }
      return new Response(JSON.stringify({ account }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    account = accounts.get(Number(body.uid)) || null;
    if (!account) return new Response(JSON.stringify({ ok: false, error: 'hub_account_not_found' }), { status: 404 });
    if (target.pathname === '/api/runner/identity/unbind-microsoft') {
      if (!account.linked_microsoft_subject) {
        return new Response(JSON.stringify({ ok: true, changed: false }), { status: 200 });
      }
      if (account.linked_microsoft_subject !== body.microsoft_subject) {
        return new Response(JSON.stringify({ ok: false, error: 'microsoft_subject_mismatch' }), { status: 409 });
      }
      account.linked_microsoft_subject = null;
      return new Response(JSON.stringify({ ok: true, changed: true }), { status: 200 });
    }
    if (account.linked_microsoft_subject && account.linked_microsoft_subject !== body.microsoft_subject) {
      return new Response(JSON.stringify({ ok: false, error: 'hub_already_has_different_microsoft' }), { status: 409 });
    }
    account.linked_microsoft_subject = body.microsoft_subject;
    return new Response(JSON.stringify({ ok: true, changed: true, account }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // A Microsoft sign-in in Runner resolves the Sytronic Account already bound
  // to the same tid:sub and links the cloud account automatically.
  const shared = await cloudInternals.resolveMicrosoftCloudUser(env, 'ms:shared', 'Shared MS', 'shared@example.com', now);
  assert.equal(shared.subject, 'ms:shared');
  const link777 = db.prepare('SELECT * FROM hub_links WHERE user_id = ?1').get(shared.id);
  assert.equal(Number(link777.hub_uid), 777);
  assert.equal(link777.share_playtime, 0);
  const sharedToken = 'shared-cloud-session';
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, method) VALUES (?1, ?2, ?3, ?4, ?5)')
    .run(await cloudInternals.digestHex(sharedToken), shared.id, now, '2099-01-01T00:00:00.000Z', 'microsoft');
  const sharedMe = await (await callWorker(env, '/api/me', { token: sharedToken })).json();
  assert.equal(sharedMe.hub.linked, true);
  assert.equal(sharedMe.hub.hub.uid, 777);
  assert.equal(sharedMe.signInMethod, 'microsoft');
  assert.equal(sharedMe.microsoftLinked, true);

  // If the Sytronic Account was already linked to a Hub-only cloud user, a
  // later Microsoft login adopts that existing data instead of creating a
  // duplicate account.
  const existingHubOnly = db.prepare(
    'INSERT INTO users (subject, display_name, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
  ).run('hub:888', 'Existing Hub User', 'existing@example.com', now);
  const existingId = Number(existingHubOnly.lastInsertRowid);
  db.prepare(
    `INSERT INTO hub_links (user_id, hub_uid, hub_username, hub_nickname, hub_avatar, share_playtime, share_status, linked_at, updated_at)
     VALUES (?1, 888, 'existing_hub_user', 'Existing Hub User', '', 0, 0, ?2, ?2)`,
  ).run(existingId, now);
  const matched = await cloudInternals.resolveMicrosoftCloudUser(env, 'ms:new', 'New MS Name', 'new@example.com', now);
  assert.equal(Number(matched.id), existingId);
  assert.equal(db.prepare('SELECT subject FROM users WHERE id = ?1').get(existingId).subject, 'ms:new');

  // Binding Microsoft in Sytronic Account after the cloud link exists is
  // picked up by the next /api/me refresh without re-signing in.
  const lateUser = db.prepare(
    'INSERT INTO users (subject, display_name, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
  ).run('hub:999', 'Late Binder', 'late@example.com', now);
  const lateId = Number(lateUser.lastInsertRowid);
  db.prepare(
    `INSERT INTO hub_links (user_id, hub_uid, hub_username, hub_nickname, hub_avatar, share_playtime, share_status, linked_at, updated_at)
     VALUES (?1, 999, 'late_binder', 'Late Binder', '', 0, 0, ?2, ?2)`,
  ).run(lateId, now);
  const lateToken = 'late-cloud-session';
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, method) VALUES (?1, ?2, ?3, ?4, ?5)')
    .run(await cloudInternals.digestHex(lateToken), lateId, now, '2099-01-01T00:00:00.000Z', 'hub');
  const beforeBind = await (await callWorker(env, '/api/me', { token: lateToken })).json();
  assert.equal(beforeBind.microsoftLinked, false);
  accounts.get(999).linked_microsoft_subject = 'ms:late';
  const afterBind = await (await callWorker(env, '/api/me', { token: lateToken })).json();
  assert.equal(afterBind.microsoftLinked, true);
  assert.equal(db.prepare('SELECT subject FROM users WHERE id = ?1').get(lateId).subject, 'ms:late');

  // A Microsoft sign-in from Runner is mirrored into Sytronic Account, and
  // unlinking Microsoft there clears the mirrored Runner sign-in subject.
  const pushUser = db.prepare(
    'INSERT INTO users (subject, display_name, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
  ).run('ms:runnerpush', 'Runner First', 'runnerfirst@example.com', now);
  const pushId = Number(pushUser.lastInsertRowid);
  db.prepare(
    `INSERT INTO hub_links (user_id, hub_uid, hub_username, hub_nickname, hub_avatar, share_playtime, share_status, linked_at, updated_at)
     VALUES (?1, 1000, 'runner_first', 'Runner First', '', 0, 0, ?2, ?2)`,
  ).run(pushId, now);
  const profile = { microsoftSubject: '' };
  const pushed = await cloudInternals.syncHubMicrosoftBinding(env, pushId, 1000, profile, now);
  assert.equal(pushed, 'ms:runnerpush');
  assert.equal(profile.microsoftSubject, 'ms:runnerpush');
  assert.equal(accounts.get(1000).linked_microsoft_subject, 'ms:runnerpush');

  const unlinkedRunner = await cloudInternals.unlinkMicrosoftFromRunnerAccount(
    env, { id: pushId, subject: 'ms:runnerpush' }, now,
  );
  assert.equal(unlinkedRunner.changed, true);
  assert.equal(unlinkedRunner.user.subject, 'hub:1000');
  assert.equal(accounts.get(1000).linked_microsoft_subject, null);
  assert.equal(db.prepare('SELECT subject FROM users WHERE id = ?1').get(pushId).subject, 'hub:1000');

  const relinked = await cloudInternals.linkMicrosoftToRunnerAccount(
    env, { id: pushId, subject: 'hub:1000' }, 'ms:newbind', now,
  );
  assert.equal(relinked.subject, 'ms:newbind');
  assert.equal(accounts.get(1000).linked_microsoft_subject, 'ms:newbind');
  assert.equal(db.prepare('SELECT subject FROM users WHERE id = ?1').get(pushId).subject, 'ms:newbind');

  accounts.get(1000).linked_microsoft_subject = null;
  db.prepare('UPDATE users SET subject = ?1 WHERE id = ?2').run('ms:runnerpush', pushId);
  const wrongSecret = await callWorker(env, '/api/hub/microsoft-binding/released', {
    method: 'POST', token: 'wrong', body: { hub_uid: 1000, microsoft_subject: 'ms:runnerpush' },
  });
  assert.equal(wrongSecret.status, 401);
  const released = await callWorker(env, '/api/hub/microsoft-binding/released', {
    method: 'POST', token: 'profile-secret', body: { hub_uid: 1000, microsoft_subject: 'ms:runnerpush' },
  });
  assert.equal(released.status, 200);
  assert.equal((await released.json()).changed, true);
  assert.equal(db.prepare('SELECT subject FROM users WHERE id = ?1').get(pushId).subject, 'hub:1000');
});

test('Runner web console can sign in through Microsoft with CORS enabled', async () => {
  const { db, DB } = makeD1();
  const env = {
    DB, SESSION_DAYS: '30', MICROSOFT_CLIENT_ID: 'client-web',
    SYTRONIC_WEB_MICROSOFT_REDIRECT_URI: 'https://account.sytronichub.com/oauth/complete/microsoft/',
  };
  const origin = 'https://runner.sytronichub.com';
  const preflight = await worker.fetch(new Request('https://cloud.test/api/me', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'DELETE',
      'Access-Control-Request-Headers': 'authorization, content-type',
    },
  }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.match(preflight.headers.get('access-control-allow-methods'), /DELETE/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/i);

  const unauthorized = await worker.fetch(new Request('https://cloud.test/api/me', {
    headers: { Origin: origin },
  }), env);
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('access-control-allow-origin'), origin);
  const untrusted = await worker.fetch(new Request('https://cloud.test/api/health', {
    headers: { Origin: 'https://evil.example' },
  }), env);
  assert.equal(untrusted.headers.get('access-control-allow-origin'), null);

  const originalFetch = globalThis.fetch;
  let tokenPolls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith('/oauth2/v2.0/devicecode')) {
      const form = new URLSearchParams(init.body);
      assert.equal(form.get('client_id'), 'client-web');
      assert.equal(form.get('scope'), 'openid profile email User.Read');
      return new Response(JSON.stringify({
        device_code: 'device-web', user_code: 'WEB-CODE',
        verification_uri: 'https://login.microsoft.com/device', interval: 5, expires_in: 900,
      }), { status: 200 });
    }
    if (target.endsWith('/oauth2/v2.0/token')) {
      const form = new URLSearchParams(init.body);
      if (form.get('grant_type') === 'authorization_code') {
        assert.equal(form.get('client_id'), 'client-web');
        assert.equal(form.get('code'), 'auth-code');
        assert.equal(form.get('redirect_uri'), 'https://account.sytronichub.com/oauth/complete/microsoft/');
        assert.match(form.get('code_verifier') || '', /^[A-Za-z0-9._~-]{43,128}$/);
        return new Response(JSON.stringify({ id_token: 'not-a-jwt' }), { status: 200 });
      }
      tokenPolls += 1;
      assert.equal(form.get('client_id'), 'client-web');
      assert.equal(form.get('device_code'), 'device-web');
      return new Response(JSON.stringify({ error: 'authorization_pending' }), { status: 400 });
    }
    throw new Error(`Unexpected web Microsoft auth fetch: ${target}`);
  };
  try {
    const configResponse = await callWorker(env, '/api/web/auth/microsoft/config');
    assert.equal(configResponse.status, 200);
    const config = await configResponse.json();
    assert.equal(config.clientId, 'client-web');
    assert.equal(config.tenant, 'common');
    assert.equal(config.redirectUri, 'https://account.sytronichub.com/oauth/complete/microsoft/');
    assert.equal(config.scope, 'openid profile email');
    const badVerifier = await callWorker(env, '/api/web/auth/microsoft/exchange', {
      method: 'POST', body: { code: 'auth-code', codeVerifier: 'too-short', mode: 'login' },
    });
    assert.equal(badVerifier.status, 400);
    const exchanged = await callWorker(env, '/api/web/auth/microsoft/exchange', {
      method: 'POST', body: { code: 'auth-code', codeVerifier: 'a'.repeat(48), mode: 'login' },
    });
    assert.equal(exchanged.status, 400);
    assert.match((await exchanged.json()).error, /valid ID token/);
    const startedResponse = await callWorker(env, '/api/web/auth/microsoft/start', {
      method: 'POST', body: { mode: 'login' },
    });
    assert.equal(startedResponse.status, 200);
    const started = await startedResponse.json();
    assert.equal(started.userCode, 'WEB-CODE');
    assert.equal(started.deviceCode, 'device-web');
    assert.equal(started.verificationUri, 'https://login.microsoft.com/device');
    const pendingResponse = await callWorker(env, '/api/web/auth/microsoft/poll', {
      method: 'POST', body: { deviceCode: 'device-web', mode: 'login' },
    });
    assert.equal(pendingResponse.status, 200);
    assert.equal((await pendingResponse.json()).status, 'pending');
    assert.equal(tokenPolls, 1);
    const linkWithoutSession = await callWorker(env, '/api/web/auth/microsoft/start', {
      method: 'POST', body: { mode: 'link' },
    });
    assert.equal(linkWithoutSession.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const login = await cloudInternals.finishWebMicrosoftAuth(
    new Request('https://cloud.test/api/web/auth/microsoft/poll'),
    env,
    'login',
    { tid: 'tenant-web', sub: 'subject-web', name: 'Web Ada', preferred_username: 'web@example.com' },
  );
  assert.equal(login.status, 'success');
  assert.equal(login.signInMethod, 'microsoft');
  assert.equal(login.microsoftLinked, true);
  assert.equal(login.user.displayName, 'Web Ada');
  assert.equal(typeof login.token, 'string');
  assert.equal(login.hub.linked, false);
  const saved = await (await callWorker(env, '/api/me', { token: login.token })).json();
  assert.equal(saved.user.displayName, 'Web Ada');
  assert.equal(saved.microsoftLinked, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
  await assert.rejects(
    cloudInternals.finishWebMicrosoftAuth(
      new Request('https://cloud.test/api/web/auth/microsoft/poll'),
      env,
      'link',
      { tid: 'tenant-web', sub: 'subject-web', name: 'Web Ada' },
    ),
    /Sign in to Sytronic Cloud first/,
  );
});

test('play-session sync records the computer name and groups records by device', async () => {
  const { db, DB } = makeD1();
  const now = new Date().toISOString();
  const info = db.prepare(
    'INSERT INTO users (subject, display_name, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
  ).run('ms:device-user', 'Device Tester', 'device@example.com', now);
  const token = 'device-user-session';
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .run(await cloudInternals.digestHex(token), Number(info.lastInsertRowid), now, '2099-01-01T00:00:00.000Z');
  const env = { DB, SESSION_DAYS: '30' };
  const session = (id, deviceName, startedAt, endedAt) => ({
    id, profileId: 'starrail-cn',
    profileName: '崩铁CN', gameName: 'Honkai: Star Rail',
    edition: 'cn', executableName: 'StarRail.exe',
    deviceName, startedAt, endedAt,
  });
  const uploaded = await callWorker(env, '/api/play-sessions', {
    method: 'POST', token,
    body: {
      sessions: [
        session('device-1', 'DESKTOP-ALICE', '2026-12-25T10:00:00.000Z', '2026-12-25T10:01:00.000Z'),
        session('device-2', 'DESKTOP-ALICE', '2026-12-25T10:02:00.000Z', '2026-12-25T10:03:30.000Z'),
        session('device-3', 'LAPTOP-B', '2026-12-25T10:04:00.000Z', '2026-12-25T10:05:00.000Z'),
      ],
    },
  });
  assert.equal(uploaded.status, 200);
  assert.equal((await uploaded.json()).accepted, 3);
  const me = await (await callWorker(env, '/api/me', { token })).json();
  assert.equal(me.playtime.totalSeconds, 210);
  assert.equal(me.playtime.games.length, 2);
  const desktop = me.playtime.games.find((game) => game.deviceName === 'DESKTOP-ALICE');
  const laptop = me.playtime.games.find((game) => game.deviceName === 'LAPTOP-B');
  assert.equal(desktop.profileName, '崩铁CN');
  assert.equal(desktop.gameName, 'Honkai: Star Rail');
  assert.equal(desktop.edition, 'cn');
  assert.equal(desktop.executableName, 'StarRail.exe');
  assert.equal(desktop.sessions, 2);
  assert.equal(desktop.totalSeconds, 150);
  assert.equal(desktop.lastPlayedAt, '2026-12-25T10:03:30.000Z');
  assert.equal(laptop.sessions, 1);
  assert.equal(laptop.totalSeconds, 60);
});
