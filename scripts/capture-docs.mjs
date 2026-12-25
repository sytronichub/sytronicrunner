import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = path.join(root, 'docs', 'screenshots');
const dataDir = path.join(root, 'artifacts', '.workspace-preview');
const packagedExe = process.env.SYTRONIC_UI_EXE || path.join(root, 'release', 'Sytronic Runner-win32-x64', 'Sytronic Runner.exe');
const usePackaged = fs.existsSync(packagedExe);

fs.mkdirSync(docsDir, { recursive: true });
for (const stale of ['workshop.png', 'downloads.png']) {
  fs.rmSync(path.join(docsDir, stale), { force: true });
}
fs.rmSync(dataDir, { recursive: true, force: true });
const env = {
  ...process.env,
  SYTRONIC_DATA_DIR: dataDir,
  SYTRONIC_SYSTEM_LANGUAGE: process.env.SYTRONIC_SYSTEM_LANGUAGE || 'en',
};
delete env.ELECTRON_RUN_AS_NODE;

const app = await electron.launch({
  executablePath: usePackaged ? packagedExe : path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
  args: usePackaged ? ['--no-sandbox', '--disable-gpu'] : ['--no-sandbox', '--disable-gpu', '.'],
  cwd: root,
  env,
  timeout: 30_000,
});
const page = await app.firstWindow({ timeout: 30_000 });
await page.setViewportSize({ width: 1380, height: 900 });
await page.waitForSelector('.app-shell');
await page.waitForTimeout(350);

const nav = (label) => page.locator('.primary-nav .nav-item').filter({ hasText: label });
const snap = async (name) => {
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(docsDir, name) });
  console.log(`captured docs/screenshots/${name}`);
};

await snap('overview.png');
await nav('Library').click();
await page.waitForSelector('.page--library');
await snap('library.png');
await page.getByRole('button', { name: 'Add mods' }).click();
await page.waitForSelector('.modal-card');
await snap('add-mods.png');
await page.keyboard.press('Escape');
await nav('Activity').click();
await page.waitForSelector('.page--activity');
await snap('activity.png');
await page.locator('.sidebar-footer .settings-link').click();
await page.waitForSelector('.page--settings');
await snap('settings.png');
await nav('Overview').click();
await page.waitForSelector('.page--overview');
await page.locator('.add-game-button').click();
await page.waitForSelector('.modal-card');
await snap('add-game.png');
await page.keyboard.press('Escape');
await app.close();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(`Screenshots captured with ${usePackaged ? 'the packaged app' : 'the source checkout'}.`);
