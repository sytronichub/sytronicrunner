import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlaytimeTracker } from '../electron/core/playtime.js';
import { CloudAccountManager } from '../electron/core/cloud-account.js';
import { WorkspaceStore } from '../electron/core/store.js';
import { RunnerService } from '../electron/core/services.js';
import { cloudInternals } from '../cloud/src/index.js';
import { accountDisplayName } from '../shared/account-name.js';
import { maskEmail } from '../shared/privacy.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resourcesDir = path.join(root, 'resources');
const tempParent = path.join(root, 'tests', '.tmp');
fs.mkdirSync(tempParent, { recursive: true });

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(tempParent, 'cloud-case-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeService(t) {
  const dataDir = path.join(makeTempDir(t), 'data');
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.16' });
  return { dataDir, store, service };
}

test('playtime tracker records completed sessions locally, persists totals and uploads pending once', (t) => {
  const dataDir = makeTempDir(t);
  const tracker = new PlaytimeTracker({ dataDir, deviceName: 'STUDIO-PC' });
  tracker.start({ id: 'game-a', name: '游戏配置 A' }, {
    profileName: '游戏配置 A', gameName: 'Game A', edition: 'cn', executableName: 'GameA.exe',
  });
  assert.equal(tracker.getPublicState().active.length, 1);
  const startedAt = Date.parse(tracker.getPublicState().active[0].startedAt);
  tracker.finish('game-a', startedAt + 90_000);
  assert.equal(tracker.getPublicState().totalSeconds, 90);
  assert.equal(tracker.getPublicState().pendingCount, 1);
  assert.equal(tracker.getPublicState().active.length, 0);

  const pending = tracker.takePending();
  assert.equal(pending[0].durationSeconds, 90);
  assert.equal(pending[0].deviceName, 'STUDIO-PC');
  assert.equal(pending[0].profileName, '游戏配置 A');
  assert.equal(pending[0].gameName, 'Game A');
  assert.equal(pending[0].edition, 'cn');
  assert.equal(pending[0].executableName, 'GameA.exe');
  tracker.markSynced(pending.map((session) => session.id));
  assert.equal(tracker.getPublicState().pendingCount, 0);

  const reloaded = new PlaytimeTracker({ dataDir }).load();
  assert.equal(reloaded.getPublicState().totalSeconds, 90);
  assert.equal(reloaded.getPublicState().games[0].gameName, '游戏配置 A');
});

test('playtime tracker recovers an interrupted session from its last heartbeat', (t) => {
  const dataDir = makeTempDir(t);
  const tracker = new PlaytimeTracker({ dataDir, deviceName: 'STUDIO-PC' });
  tracker.start({ id: 'game-b', name: 'Game B' });
  const startedAt = Date.parse(tracker.getPublicState().active[0].startedAt);
  tracker.state.active['game-b'].lastSeenAt = new Date(startedAt + 60_000).toISOString();
  tracker.save();
  const reloaded = new PlaytimeTracker({ dataDir, deviceName: 'OTHER-PC' }).load();
  assert.equal(reloaded.getPublicState().active.length, 0);
  assert.equal(reloaded.getPublicState().totalSeconds, 60);
  assert.equal(reloaded.getPublicState().pendingCount, 1);
  assert.equal(reloaded.takePending()[0].deviceName, 'STUDIO-PC');
});

test('cloud account manager exchanges a Microsoft device-code ID token for a Sytronic Cloud session', async (t) => {
  const dataDir = makeTempDir(t);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text, 'utf8'),
    decryptString: (buffer) => buffer.toString('utf8'),
  };
  let polls = 0;
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/devicecode')) {
      return new Response(JSON.stringify({ device_code: 'device-1', user_code: 'CODE', verification_uri: 'https://login.microsoft.com/device', interval: 5, expires_in: 900 }), { status: 200 });
    }
    if (target.endsWith('/token')) {
      polls += 1;
      if (polls === 1) return new Response(JSON.stringify({ error: 'authorization_pending' }), { status: 400 });
      return new Response(JSON.stringify({ id_token: 'id-token-1', access_token: 'access-1' }), { status: 200 });
    }
    if (target.endsWith('/api/auth/microsoft')) {
      assert.equal(JSON.parse(options.body).idToken, 'id-token-1');
      return new Response(JSON.stringify({
        token: 'cloud-session-secret',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        user: { id: 7, displayName: 'Cloud Tester', email: 'tester@example.com' },
      }), { status: 200 });
    }
    if (target.endsWith('/api/auth/logout')) return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (target === 'https://graph.microsoft.com/v1.0/me/photo/$value') {
      assert.equal(options.headers.Authorization, 'Bearer access-1');
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    throw new Error(`unexpected cloud test URL ${target}`);
  };
  const manager = new CloudAccountManager({ dataDir, safeStorage, fetchImpl, apiBase: 'https://cloud.test' });
  const prompt = await manager.startLogin();
  assert.equal(prompt.userCode, 'CODE');
  assert.equal((await manager.pollLogin()).status, 'pending');
  const success = await manager.pollLogin();
  assert.equal(success.status, 'success');
  assert.equal(success.account.displayName, 'Cloud Tester');
  assert.equal(manager.getPublicState().signedIn, true);
  assert.equal(manager.getPublicState().avatarDataUrl, `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`);
  const stored = fs.readFileSync(path.join(dataDir, 'cloud-account.json'), 'utf8');
  assert.equal(stored.includes('cloud-session-secret'), false, 'raw session token is encrypted at rest');
  const loaded = new CloudAccountManager({ dataDir, safeStorage, fetchImpl, apiBase: 'https://cloud.test' }).load();
  assert.equal(loaded.getPublicState().user.email, 't***r@example.com');
});

test('text configuration backup restores profiles/settings and refuses invalid or active restores', (t) => {
  const { service, store } = makeService(t);
  store.state.settings.autoConfigureD3dx = false;
  const backup = service.exportTextConfigBackup();
  assert.equal(backup.schema, 'sytronic-runner-text-backup');
  assert.equal(backup.profiles.length, 1);
  store.state.settings.autoConfigureD3dx = true;
  service.restoreTextConfigBackup(backup);
  assert.equal(store.state.settings.autoConfigureD3dx, false);
  assert.throws(() => service.restoreTextConfigBackup({ schema: 'wrong', version: 1, profiles: [], settings: {} }), /not a supported/i);
  service.running.set('demo-profile', {});
  assert.throws(() => service.restoreTextConfigBackup(backup), /Close running games/);
  service.running.delete('demo-profile');
});

test('cloud Worker helpers clamp play sessions and validate text backups', async () => {
  const session = cloudInternals.parsePlaySession({
    id: 's1',
    profileId: 'p1',
    gameName: 'Game',
    profileName: 'My Config',
    edition: 'cn',
    executableName: 'Game.exe',
    deviceName: ' DESKTOP-ALICE ',
    startedAt: '2026-12-25T10:00:00.000Z',
    endedAt: '2026-12-25T10:02:05.000Z',
    durationSeconds: 999_999,
  });
  assert.equal(session.durationSeconds, 125);
  assert.equal(session.deviceName, 'DESKTOP-ALICE');
  assert.equal(session.profileName, 'My Config');
  assert.equal(session.gameName, 'Game');
  assert.equal(session.edition, 'cn');
  assert.equal(session.executableName, 'Game.exe');
  assert.equal(cloudInternals.parsePlaySession({ id: 'bad' }), null);
  assert.doesNotThrow(() => cloudInternals.validateBackup({ schema: 'sytronic-runner-text-backup', version: 1, profiles: [{ id: 'p1', name: 'Game' }], settings: {}, activeProfileId: 'p1' }));
  assert.throws(() => cloudInternals.validateBackup({ schema: 'sytronic-runner-text-backup', version: 1, profiles: [{ id: 'p1', name: 'Game' }, { id: 'p1', name: 'Again' }], settings: {} }), /duplicate/);
  const digest = await cloudInternals.digestHex('abc');
  assert.equal(digest, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const hub = cloudInternals.hubSummaryFromRow({
    hub_uid: 42,
    hub_username: 'alice',
    hub_nickname: 'Alice',
    hub_avatar: '',
    share_playtime: 1,
    share_status: 0,
    linked_at: '2026-12-26T00:00:00.000Z',
  });
  assert.equal(hub.linked, true);
  assert.equal(hub.hub.uid, 42);
  assert.equal(hub.sharing.playtime, true);
  assert.equal(hub.sharing.status, false);
  const authorize = new URL(cloudInternals.hubAuthorizeUrl({
    SYTRONIC_HUB_ORIGIN: 'https://account.example',
    SYTRONIC_HUB_CLIENT_ID: 'runner-client',
    SYTRONIC_HUB_CLIENT_SECRET: 'runner-secret',
    SYTRONIC_HUB_REDIRECT_URI: 'https://cloud.example/api/hub/oauth/callback',
  }, new Request('https://cloud.example/api/hub/auth/start'), 'state-123'));
  assert.equal(authorize.origin, 'https://account.example');
  assert.equal(authorize.pathname, '/oauth/authorize');
  assert.equal(authorize.searchParams.get('client_id'), 'runner-client');
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://cloud.example/api/hub/oauth/callback');
  assert.equal(authorize.searchParams.get('state'), 'state-123');
  assert.equal(authorize.searchParams.get('scope'), 'profile email identities');
});

test('cloud account manager links a Sytronic Hub account and updates sharing/presence', async (t) => {
  const dataDir = makeTempDir(t);
  let changes = 0;
  let presenceBody = null;
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/api/hub/auth/start')) {
      assert.equal(options.headers.Authorization, 'Bearer cloud-session-secret');
      assert.equal(JSON.parse(options.body).mode, 'link');
      return new Response(JSON.stringify({ authorizeUrl: 'https://account.example/oauth/authorize?state=s', pollToken: 'poll-secret', expiresAt: '2099-01-01T00:00:00.000Z' }), { status: 200 });
    }
    if (target.endsWith('/api/hub/auth/poll')) {
      assert.equal(options.headers.Authorization, undefined);
      return new Response(JSON.stringify({
        status: 'success',
        hub: { linked: true, hub: { uid: 42, username: 'alice', nickname: 'Alice', avatarUrl: null }, sharing: { playtime: false, status: false }, linkedAt: '2026-12-26T00:00:00.000Z' },
      }), { status: 200 });
    }
    if (target.endsWith('/api/hub/sharing')) {
      const body = JSON.parse(options.body);
      assert.equal(body.sharePlaytime, true);
      assert.equal(body.shareStatus, true);
      return new Response(JSON.stringify({
        hub: { linked: true, hub: { uid: 42, username: 'alice', nickname: 'Alice', avatarUrl: null }, sharing: { playtime: true, status: true }, linkedAt: '2026-12-26T00:00:00.000Z' },
      }), { status: 200 });
    }
    if (target.endsWith('/api/hub/presence')) {
      presenceBody = JSON.parse(options.body);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (target.endsWith('/api/hub/link') && options.method === 'DELETE') {
      return new Response(JSON.stringify({ ok: true, hub: cloudInternals.emptyHubSummary() }), { status: 200 });
    }
    throw new Error(`unexpected hub test URL ${target}`);
  };
  const manager = new CloudAccountManager({ dataDir, fetchImpl, apiBase: 'https://cloud.test' });
  manager.state = { token: 'cloud-session-secret', expiresAt: '2099-01-01T00:00:00.000Z', user: { id: 7, displayName: 'Cloud Tester', email: '' } };
  manager.onChange = () => { changes += 1; };
  const started = await manager.startHubAuth('link');
  assert.equal(started.pollToken, 'poll-secret');
  const result = await manager.pollHubAuth('poll-secret');
  assert.equal(result.status, 'success');
  assert.equal(manager.getPublicState().hub.hub.username, 'alice');
  assert.equal(manager.getPublicState().user.displayName, 'Alice');
  assert.equal(changes, 1);
  await manager.setHubSharing(true, true);
  assert.deepEqual(manager.getPublicState().hub.sharing, { playtime: true, status: true });
  await manager.syncPresence({ profileId: 'game-1', gameName: 'Starlit Echo', startedAt: '2026-12-26T00:00:00.000Z' });
  assert.equal(presenceBody.playing.gameName, 'Starlit Echo');
  await manager.unlinkHub();
  assert.equal(manager.getPublicState().hub.linked, false);
  assert.equal(manager.getPublicState().user.displayName, 'Cloud Tester');
});

test('Sytronic Hub login flow stores the returned cloud session and does not require an existing token', async (t) => {
  const dataDir = makeTempDir(t);
  let startAuthHeader = 'not-called';
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/api/hub/auth/start')) {
      startAuthHeader = options.headers.Authorization;
      assert.equal(JSON.parse(options.body).mode, 'login');
      return new Response(JSON.stringify({ authorizeUrl: 'https://account.example/oauth/authorize?state=s', pollToken: 'poll-login', expiresAt: '2099-01-01T00:00:00.000Z' }), { status: 200 });
    }
    if (target.endsWith('/api/hub/auth/poll')) {
      return new Response(JSON.stringify({
        status: 'success',
        token: 'hub-cloud-session',
        expiresAt: '2099-01-01T00:00:00.000Z',
        user: { id: 8, displayName: 'Hub Tester', email: '' },
        hub: { linked: true, hub: { uid: 77, username: 'hubtester', nickname: 'Hub Tester', avatarUrl: null }, sharing: { playtime: false, status: false }, linkedAt: '2026-12-26T00:00:00.000Z' },
      }), { status: 200 });
    }
    throw new Error(`unexpected hub login test URL ${target}`);
  };
  const manager = new CloudAccountManager({ dataDir, fetchImpl, apiBase: 'https://cloud.test' });
  await manager.startHubAuth('login');
  assert.equal(startAuthHeader, undefined);
  const result = await manager.pollHubAuth('poll-login');
  assert.equal(result.status, 'success');
  assert.equal(manager.getPublicState().signedIn, true);
  assert.equal(manager.getPublicState().user.displayName, 'Hub Tester');
  assert.equal(manager.getPublicState().hub.hub.uid, 77);
  assert.equal(manager.getPublicState().signInMethod, 'hub');
});

test('game display labels combine the profile name, real game name and optional region', async () => {
  const { gameDisplayLabel, gameSessionInfo } = await import('../shared/game-display.js');
  const presets = [{ id: 'starrail', name: 'Honkai: Star Rail' }];
  assert.equal(gameDisplayLabel({ name: '崩铁CN', presetId: 'starrail', edition: 'cn' }, presets), '崩铁CN（Honkai: Star Rail (CN)）');
  assert.equal(gameDisplayLabel({ name: '星铁国际', presetId: 'starrail', edition: 'global' }, presets), '星铁国际（Honkai: Star Rail (Global)）');
  assert.equal(gameDisplayLabel({ name: '星铁', presetId: 'starrail', edition: 'unspecified' }, presets), '星铁（Honkai: Star Rail）');
  assert.equal(gameDisplayLabel({ name: 'Honkai: Star Rail', presetId: 'starrail', edition: 'unspecified' }, presets), 'Honkai: Star Rail');
  assert.equal(gameDisplayLabel({ name: 'Custom', presetId: 'custom', edition: 'cn' }, presets), 'Custom');
  const custom = gameSessionInfo({
    name: '我的星铁', presetId: 'custom', exePath: 'D:\\Games\\HonkaiStarRail\\StarRail.exe', edition: 'cn',
  }, presets);
  assert.deepEqual(custom, {
    profileName: '我的星铁', gameName: 'Honkai: Star Rail', edition: 'cn', executableName: 'StarRail.exe',
  });
  assert.equal(
    gameDisplayLabel({ name: '我的星铁', presetId: 'custom', exePath: 'D:\\Games\\StarRail.exe', edition: 'cn' }, presets),
    '我的星铁（Honkai: Star Rail (CN)）',
  );
  assert.deepEqual(
    gameSessionInfo({ name: '原神国服', presetId: 'custom', exePath: 'C:\\Genshin\\YuanShen.exe' }, presets),
    { profileName: '原神国服', gameName: 'Genshin Impact', edition: 'cn', executableName: 'YuanShen.exe' },
  );
  assert.deepEqual(
    gameSessionInfo({ name: '自定义', presetId: 'custom', exePath: 'C:\\Games\\my_cool_game.exe' }, presets),
    { profileName: '自定义', gameName: 'My Cool Game', edition: '', executableName: 'my_cool_game.exe' },
  );
  assert.equal(
    gameSessionInfo({ name: '崩铁国服', presetId: 'starrail', exePath: 'C:\\StarRail.exe' }, presets).gameName,
    'Honkai: Star Rail',
  );
});

test('cloud account manager links and unlinks Microsoft on the signed-in account', async (t) => {
  const dataDir = makeTempDir(t);
  let linkCalls = 0;
  let unlinkCalls = 0;
  const user = { id: 8, displayName: 'Hub Tester', email: 'hub@example.com' };
  const hub = {
    linked: true,
    hub: { uid: 77, username: 'hubtester', nickname: 'Hub Tester', avatarUrl: null },
    sharing: { playtime: false, status: false },
    linkedAt: '2026-12-26T00:00:00.000Z',
  };
  const summary = (microsoftLinked) => ({
    ok: true,
    changed: microsoftLinked === false,
    user,
    playtime: { totalSeconds: 0, games: [] },
    backups: [],
    hub,
    signInMethod: 'hub',
    microsoftLinked,
  });
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/devicecode')) {
      return new Response(JSON.stringify({ device_code: 'device-link', user_code: 'LINK', verification_uri: 'https://login.microsoft.com/device', interval: 5, expires_in: 900 }), { status: 200 });
    }
    if (target.endsWith('/token')) {
      return new Response(JSON.stringify({ id_token: 'link-id-token', access_token: 'link-access-token' }), { status: 200 });
    }
    if (target === 'https://graph.microsoft.com/v1.0/me/photo/$value') return new Response('', { status: 404 });
    if (target.endsWith('/api/account/microsoft')) {
      assert.equal(options.headers.Authorization, 'Bearer cloud-session-secret');
      if (options.method === 'POST') {
        linkCalls += 1;
        assert.equal(JSON.parse(options.body).idToken, 'link-id-token');
        return new Response(JSON.stringify(summary(true)), { status: 200 });
      }
      if (options.method === 'DELETE') {
        unlinkCalls += 1;
        return new Response(JSON.stringify(summary(false)), { status: 200 });
      }
    }
    throw new Error(`unexpected Microsoft link test URL ${target}`);
  };
  const manager = new CloudAccountManager({ dataDir, fetchImpl, apiBase: 'https://cloud.test' });
  manager.state = {
    token: 'cloud-session-secret',
    expiresAt: '2099-01-01T00:00:00.000Z',
    user,
    hub,
    signInMethod: 'hub',
    microsoftLinked: false,
    avatarDataUrl: 'data:image/png;base64,old',
  };
  const prompt = await manager.startMicrosoftLink();
  assert.equal(prompt.userCode, 'LINK');
  await assert.rejects(manager.pollLogin(), /Start the Microsoft account action first/);
  const linked = await manager.pollMicrosoftLink();
  assert.equal(linked.status, 'success');
  assert.equal(linkCalls, 1);
  assert.equal(manager.getPublicState().microsoftLinked, true);
  assert.equal(manager.getPublicState().signInMethod, 'hub');
  await manager.unlinkMicrosoft();
  assert.equal(unlinkCalls, 1);
  assert.equal(manager.getPublicState().microsoftLinked, false);
  assert.equal(manager.getPublicState().avatarDataUrl, null);
  assert.equal(manager.getPublicState().hub.hub.uid, 77);
});

test('account display name prefers Hub nickname, then Hub username, then Microsoft name', () => {
  const microsoft = { displayName: 'Microsoft Ada', email: 'ada@example.com' };
  assert.equal(
    accountDisplayName(microsoft, { linked: true, hub: { uid: 1, nickname: 'Ada on Hub', username: 'ada_hub' } }),
    'Ada on Hub',
  );
  assert.equal(
    accountDisplayName(microsoft, { linked: true, hub: { uid: 1, nickname: '   ', username: 'ada_hub' } }),
    'ada_hub',
  );
  assert.equal(
    accountDisplayName(microsoft, { linked: false, hub: { uid: 1, nickname: 'Not linked', username: 'ignored' } }),
    'Microsoft Ada',
  );
  assert.equal(accountDisplayName(microsoft, null), 'Microsoft Ada');
});

test('email masks follow the Hub format with exactly three asterisks', () => {
  assert.equal(maskEmail('kasonlos@163.com'), 'k***s@163.com');
  assert.equal(maskEmail('ab@example.com'), 'a***b@example.com');
  assert.equal(maskEmail('a@example.com'), 'a***@example.com');
  assert.equal(maskEmail('already***masked@example.com'), 'already***masked@example.com');
  assert.equal(maskEmail('not-an-email'), 'not-an-email');
  assert.equal(cloudInternals.maskEmail('kasonlos@163.com'), 'k***s@163.com');
});
