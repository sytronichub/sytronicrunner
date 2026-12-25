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
  const tracker = new PlaytimeTracker({ dataDir });
  tracker.start({ id: 'game-a', name: 'Game A' });
  assert.equal(tracker.getPublicState().active.length, 1);
  const startedAt = Date.parse(tracker.getPublicState().active[0].startedAt);
  tracker.finish('game-a', startedAt + 90_000);
  assert.equal(tracker.getPublicState().totalSeconds, 90);
  assert.equal(tracker.getPublicState().pendingCount, 1);
  assert.equal(tracker.getPublicState().active.length, 0);

  const pending = tracker.takePending();
  assert.equal(pending[0].durationSeconds, 90);
  tracker.markSynced(pending.map((session) => session.id));
  assert.equal(tracker.getPublicState().pendingCount, 0);

  const reloaded = new PlaytimeTracker({ dataDir }).load();
  assert.equal(reloaded.getPublicState().totalSeconds, 90);
  assert.equal(reloaded.getPublicState().games[0].gameName, 'Game A');
});

test('playtime tracker recovers an interrupted session from its last heartbeat', (t) => {
  const dataDir = makeTempDir(t);
  const tracker = new PlaytimeTracker({ dataDir });
  tracker.start({ id: 'game-b', name: 'Game B' });
  const startedAt = Date.parse(tracker.getPublicState().active[0].startedAt);
  tracker.state.active['game-b'].lastSeenAt = new Date(startedAt + 60_000).toISOString();
  tracker.save();
  const reloaded = new PlaytimeTracker({ dataDir }).load();
  assert.equal(reloaded.getPublicState().active.length, 0);
  assert.equal(reloaded.getPublicState().totalSeconds, 60);
  assert.equal(reloaded.getPublicState().pendingCount, 1);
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
  const stored = fs.readFileSync(path.join(dataDir, 'cloud-account.json'), 'utf8');
  assert.equal(stored.includes('cloud-session-secret'), false, 'raw session token is encrypted at rest');
  const loaded = new CloudAccountManager({ dataDir, safeStorage, fetchImpl, apiBase: 'https://cloud.test' }).load();
  assert.equal(loaded.getPublicState().user.email, 'tester@example.com');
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
    startedAt: '2026-12-25T10:00:00.000Z',
    endedAt: '2026-12-25T10:02:05.000Z',
    durationSeconds: 999_999,
  });
  assert.equal(session.durationSeconds, 125);
  assert.equal(cloudInternals.parsePlaySession({ id: 'bad' }), null);
  assert.doesNotThrow(() => cloudInternals.validateBackup({ schema: 'sytronic-runner-text-backup', version: 1, profiles: [{ id: 'p1', name: 'Game' }], settings: {}, activeProfileId: 'p1' }));
  assert.throws(() => cloudInternals.validateBackup({ schema: 'sytronic-runner-text-backup', version: 1, profiles: [{ id: 'p1', name: 'Game' }, { id: 'p1', name: 'Again' }], settings: {} }), /duplicate/);
  const digest = await cloudInternals.digestHex('abc');
  assert.equal(digest, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
