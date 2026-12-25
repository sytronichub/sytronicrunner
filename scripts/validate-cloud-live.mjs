import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CloudAccountManager } from '../electron/core/cloud-account.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'artifacts', '.cloud-live');
fs.rmSync(dataDir, { recursive: true, force: true });
const apiBase = process.env.SYTRONIC_CLOUD_API_URL || 'https://sytronic-cloud.sytronichub.com';
const manager = new CloudAccountManager({ dataDir, safeStorage: null, apiBase });

const prompt = await manager.startLogin();
console.log(`OPEN: ${prompt.verificationUri}`);
console.log(`CODE: ${prompt.userCode}`);

try {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    const result = await manager.pollLogin();
    if (result.status === 'success') {
      console.log(`SIGNED_IN: ${result.account.displayName}`);
      const before = await manager.getOverview();
      console.log(`OVERVIEW_BEFORE: total=${before.playtime.totalSeconds} backups=${before.backups.length}`);
      await manager.syncPlaySessions([
        {
          id: `live_${Date.now()}`,
          profileId: 'live-test-profile',
          gameName: 'Sytronic Live Test',
          startedAt: new Date(Date.now() - 125_000).toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds: 125,
        },
      ]);
      const afterPlay = await manager.getOverview();
      console.log(`PLAYTIME_TOTAL: ${afterPlay.playtime.totalSeconds}`);
      const created = await manager.createBackup('live-validation', {
        schema: 'sytronic-runner-text-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        activeProfileId: 'live-profile',
        profiles: [{ id: 'live-profile', name: 'Live Validation', presetId: 'custom', loaderFamily: 'SAMPLE' }],
        settings: { language: 'system', autoConfigureD3dx: true, closeBehavior: 'ask', gameLaunchBehavior: 'hide' },
      });
      console.log(`BACKUP_CREATED: ${created.id} ${created.sizeBytes} bytes`);
      const fetched = await manager.getBackup(created.id);
      if (fetched.payload?.profiles?.[0]?.name !== 'Live Validation') throw new Error('Backup round-trip failed.');
      const withBackup = await manager.getOverview();
      console.log(`BACKUP_LIST_BEFORE_DELETE: ${withBackup.backups.length}`);
      await manager.deleteBackup(created.id);
      const afterDelete = await manager.getOverview();
      console.log(`BACKUP_LIST_AFTER_DELETE: ${afterDelete.backups.length}`);
      await manager.deleteAccount();
      console.log('ACCOUNT_DELETED: true');
      fs.rmSync(dataDir, { recursive: true, force: true });
      process.exit(0);
    }
    if (result.status !== 'pending' && result.status !== 'slow_down') throw new Error(`Microsoft sign-in ended with ${result.status}`);
    await new Promise((resolve) => setTimeout(resolve, Math.max(1, prompt.interval) * 1000));
  }
  throw new Error('Timed out waiting for Microsoft sign-in.');
} catch (error) {
  manager.cancelLogin();
  console.error(error?.message || error);
  process.exitCode = 1;
}
