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
  for (const name of ['0001_initial.sql', '0002_hub_sso.sql', '0003_session_auth_method.sql']) {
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
