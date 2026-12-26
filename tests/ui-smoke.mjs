import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });
const runDir = path.join(root, 'tests', `.ui-run-${Date.now().toString(36)}`);
const dataDir = path.join(runDir, 'data');
const fixtureRoot = path.join(runDir, 'Fixture Glow');
fs.mkdirSync(path.join(fixtureRoot, 'textures'), { recursive: true });
fs.writeFileSync(
  path.join(fixtureRoot, 'mod.ini'),
  '; Name: Fixture Glow\n; Author: Local Tester\n; Version: 1.4.0\n; Description: Imported through the real dialog handler in the UI test.\n\n[Constants]\n',
);
fs.writeFileSync(path.join(fixtureRoot, 'textures', 'note.txt'), 'fixture');
fs.writeFileSync(path.join(fixtureRoot, 'README.md'), '# Fixture Glow\n');

const zipFixture = path.join(runDir, 'Zip Glow.zip');
fs.writeFileSync(
  zipFixture,
  zipSync({
    'Zip Glow/mod.ini': strToU8('; Name: Zip Glow\n; Author: Zip Tester\n; Version: 2.0.0\n; Description: Imported from a local zip in the UI test.\n'),
    'Zip Glow/notes.txt': strToU8('zip fixture'),
    'Bare Mod/mod.ini': strToU8('; Name: Bare Mod\n'),
  }),
);

const env = { ...process.env, SYTRONIC_DATA_DIR: dataDir, SYTRONIC_SYSTEM_LANGUAGE: 'en' };
delete env.ELECTRON_RUN_AS_NODE;

let electronApp = null;
let page = null;
let passed = false;

try {
  const packagedExe = process.env.SYTRONIC_UI_EXE;
  electronApp = await electron.launch({
    executablePath: packagedExe || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: packagedExe ? ['--no-sandbox', '--disable-gpu'] : ['--no-sandbox', '--disable-gpu', '.'],
    cwd: root,
    env,
    timeout: 30_000,
  });
  page = await electronApp.firstWindow({ timeout: 30_000 });
  page.on('pageerror', (error) => console.log('[pageerror]', error.message));
  await page.setViewportSize({ width: 1380, height: 900 });
  await page.waitForSelector('.app-shell', { timeout: 20_000 });
  await page.waitForSelector('.page--overview');

  const nav = (label) => page.locator('.primary-nav .nav-item').filter({ hasText: label });
  const modal = () => page.locator('.modal-card');
  const modRow = (text) => page.locator('.mod-row').filter({ hasText: text });
  const screenshot = async (name) => {
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(artifacts, name) });
  };
  const waitModalClosed = async () => {
    await modal().waitFor({ state: 'detached', timeout: 12_000 });
  };

  // 1. The local-only surface: three navigation entries, no online or download controls.
  assert.equal(await page.title(), 'Sytronic Runner');
  assert.equal(await page.locator('.primary-nav .nav-item').count(), 3);
  assert.equal(await page.locator('.side-section-title--workspace').innerText(), 'WORKSPACE');
  assert.equal(await page.locator('.profile-switcher').count(), 0, 'the topbar should not duplicate the profile picker');
  assert.equal((await page.locator('.crumb-root').innerText()).trim(), 'Starlit Echo');
  assert.equal(await page.getByText('ACTIVE PROFILE').count(), 0);
  assert.equal(await nav('Workshop').count(), 0);
  assert.equal(await nav('Downloads').count(), 0);
  const initialText = await page.locator('body').innerText();
  assert.equal(/workshop|download/i.test(initialText), false);
  assert.equal(/Local Workspace/i.test(initialText), false);
  assert.equal(await page.locator('.art-tile').count(), 0, 'MOD rows and the demo game use real images/no MOD thumbnails');
  const bridgeKeys = await page.evaluate(() => Object.keys(window.sytronic));
  for (const removed of [
    'addSource',
    'refreshSource',
    'removeSource',
    'refreshCatalog',
    'startDownload',
    'cancelDownload',
    'deleteDownload',
    'installDownload',
    'onDownloadProgress',
    'onDownloadDone',
    'onDownloadFailed',
    'openDownloadsFolder',
    'openExternal',
  ]) {
    assert.equal(bridgeKeys.includes(removed), false, `preload should not expose ${removed}`);
  }
  assert.match(await page.locator('.launch-main h2').innerText(), /Starlit Echo/);
  assert.equal(await page.locator('.launch-note').innerText(), '4 mods armed for this launch');
  await screenshot('ui-overview.png');

  await nav('Library').click();
  await page.waitForSelector('.page--library');
  assert.equal(await page.locator('.mod-row').count(), 6);
  assert.equal(await page.locator('.mod-row .art-tile, .mod-row img').count(), 0, 'MODs should not have thumbnails');
  await screenshot('ui-library.png');

  await page.getByRole('button', { name: 'Add mods' }).click();
  await modal().waitFor({ state: 'visible' });
  assert.equal(await modal().locator('.choice-card').count(), 2);
  assert.equal(/workshop|download/i.test(await modal().innerText()), false);
  await screenshot('ui-add-mods.png');
  await page.keyboard.press('Escape');
  await waitModalClosed();

  await nav('Activity').click();
  await page.waitForSelector('.page--activity');
  await screenshot('ui-activity.png');
  await page.locator('.sidebar-footer .settings-link').click();
  await page.waitForSelector('.page--settings');
  const settingsText = await page.locator('.page--settings').innerText();
  const updatesText = await page.locator('.updates-panel').innerText();
  assert.equal(/download/i.test(settingsText.replace(updatesText, '')), false);
  assert.equal(/Local-only mod launcher for anime games|面向二游的纯本地/.test(settingsText), false);
  assert.equal(await page.locator('.about-brand p').count(), 0, 'the settings tagline should be removed');
  assert.equal(await page.locator('.updates-panel').count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Check for updates' }).count(), 1);
  await screenshot('ui-settings.png');

  // 2. Launch the harmless demo and confirm state round-trips plus staging.
  await nav('Overview').click();
  await page.waitForSelector('.page--overview');
  const demoDir = path.join(dataDir, 'demo-game');
  const modsDir = path.join(demoDir, 'Mods');
  await page.getByRole('button', { name: 'Launch game' }).click();
  await page.waitForSelector('.launch-running-text', { timeout: 12_000 });
  assert.equal(await page.locator('.btn-launch').isDisabled(), true);
  const staged = fs.readdirSync(modsDir).filter((name) => name.startsWith('syt_'));
  assert.equal(staged.length, 4, 'four armed mods should be staged for launch');
  for (const name of staged) assert.ok(fs.existsSync(path.join(modsDir, name, 'mod.ini')), `${name} should expose mod.ini`);
  await page.waitForFunction(
    () => {
      const button = document.querySelector('.btn-launch');
      return Boolean(button && !button.disabled && button.textContent?.includes('Launch game'));
    },
    null,
    { timeout: 16_000 },
  );
  const demoReport = fs.readFileSync(path.join(demoDir, 'sytronic-demo-last-launch.txt'), 'utf8');
  assert.match(demoReport, /Staged folders: 4/);

  await nav('Activity').click();
  await page.waitForSelector('.page--activity');
  await page.waitForFunction(() => document.querySelector('.activity-feed')?.textContent?.includes('Session closed'));
  assert.match(await page.locator('.activity-feed').innerText(), /Session closed/);
  assert.equal(/download/i.test(await page.locator('.activity-feed').innerText()), false);

  // 3. Library toggle, search and filters.
  await nav('Library').click();
  await page.waitForSelector('.page--library');
  const paradeRow = modRow('Night Parade');
  await paradeRow.getByRole('switch').click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('.segmented button')].find((b) => b.textContent?.includes('Armed'))?.querySelector('.segment-count')?.textContent?.trim() === '5',
  );
  assert.equal(await paradeRow.getByRole('switch').getAttribute('aria-checked'), 'true');
  await paradeRow.getByRole('switch').click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('.segmented button')].find((b) => b.textContent?.includes('Armed'))?.querySelector('.segment-count')?.textContent?.trim() === '4',
  );

  await page.getByLabel('Search mods').fill('Aurora');
  await page.waitForFunction(() => document.querySelectorAll('.mod-row').length === 1);
  assert.match(await page.locator('.mod-row').innerText(), /Aurora HUD/);
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.mod-row').length === 6);
  await page.locator('.segmented button').filter({ hasText: 'Idle' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.mod-row').length === 2);
  assert.match(await page.locator('.mod-rows').innerText(), /Mint Tea Charm/);
  assert.match(await page.locator('.mod-rows').innerText(), /Night Parade/);
  await page.locator('.segmented button').filter({ hasText: 'All' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.mod-row').length === 6);

  // 4. Import a folder and a .zip through the actual IPC dialog handler.
  await electronApp.evaluate(({ dialog }, fixturePath) => {
    globalThis.__sytronicTestDialogPath = fixturePath;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__sytronicTestDialogPath] });
  }, fixtureRoot);
  await page.getByRole('button', { name: 'Add mods' }).click();
  await modal().waitFor({ state: 'visible' });
  await modal().locator('.choice-card').filter({ hasText: 'Import a folder' }).click();
  await waitModalClosed();
  await modRow('Fixture Glow').waitFor({ state: 'visible', timeout: 12_000 });
  await page.waitForFunction(() => document.querySelectorAll('.mod-row').length === 7);
  assert.equal(await modRow('Fixture Glow').getByRole('switch').getAttribute('aria-checked'), 'false');
  assert.match(await modRow('Fixture Glow').innerText(), /Local Tester/);

  await electronApp.evaluate(({ dialog }, zipPath) => {
    globalThis.__sytronicTestDialogPath = zipPath;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__sytronicTestDialogPath] });
  }, zipFixture);
  await page.getByRole('button', { name: 'Add mods' }).click();
  await modal().waitFor({ state: 'visible' });
  await modal().locator('.choice-card').filter({ hasText: 'Import a .zip archive' }).click();
  await waitModalClosed();
  await modRow('Zip Glow').waitFor({ state: 'visible', timeout: 12_000 });
  await page.waitForFunction(() => document.querySelectorAll('.mod-row').length === 9);
  assert.equal(await modRow('Zip Glow').getByRole('switch').getAttribute('aria-checked'), 'false');
  assert.match(await modRow('Zip Glow').innerText(), /Zip Tester/);
  const bareRow = modRow('Bare Mod');
  await bareRow.waitFor({ state: 'visible' });
  const bareText = await bareRow.innerText();
  assert.equal(/Unknown author|v\d+\.\d+\.\d+/.test(bareText), false, 'missing author/version are not shown as placeholders');
  assert.match(bareText, /Uncategorised/);
  await screenshot('ui-library-imported.png');

  await bareRow.click();
  await page.waitForSelector('.drawer');
  assert.equal(await page.locator('.drawer .drawer-author').count(), 0);
  assert.equal(await page.locator('.drawer .eyebrow-separator').count(), 0);
  assert.equal(/Unknown author|v1\.0\.0/.test(await page.locator('.drawer').innerText()), false);
  await page.keyboard.press('Escape');
  await page.locator('.drawer').waitFor({ state: 'detached' });

  // 5. Inspect and remove the fixture mod.
  await modRow('Fixture Glow').click();
  await page.waitForSelector('.drawer');
  const drawerText = await page.locator('.drawer').innerText();
  assert.match(drawerText, /Fixture Glow/);
  assert.match(drawerText, /Local import/);
  assert.match(drawerText, /Imported through the real dialog handler/);
  assert.match(drawerText, /Local Tester/);
  assert.match(drawerText, /v1\.4\.0/i);
  await screenshot('ui-mod-drawer.png');
  await page.locator('.drawer').getByRole('button', { name: 'Remove mod' }).click();
  await page.waitForFunction(() => document.querySelector('.modal-heading h2')?.textContent?.includes('Remove'));
  await modal().locator('.modal-footer .btn-danger').click();
  await waitModalClosed();
  await page.waitForFunction(() => document.querySelectorAll('.mod-row').length === 8);
  assert.equal(await modRow('Fixture Glow').count(), 0);
  assert.equal(await modRow('Zip Glow').count(), 1);

  // 6. Create and remove a custom profile through the form and confirm modal.
  await nav('Overview').click();
  await page.locator('.add-game-button').click();
  await modal().waitFor({ state: 'visible' });
  assert.equal(await modal().locator('.preset-game-icon').count(), 5, 'known games show their bundled icons');
  await page.locator('#game-name').fill('Test World');
  await page.locator('#game-exe').fill(path.join(demoDir, 'Starlit Echo Demo.exe'));
  await modal().getByRole('button', { name: 'Do not add yet' }).click();
  assert.equal(await modal().locator('#loader-exe').count(), 0, 'loader executable is hidden when launch method is none');
  assert.equal(await modal().locator('#loader-dir').count(), 0);
  assert.equal(await modal().locator('#loader-args').count(), 0);
  assert.equal(await modal().locator('#mods-dir').count(), 0);
  await modal().getByRole('button', { name: 'XXMI / custom launcher' }).click();
  await page.locator('#loader-exe').fill(path.join(demoDir, 'Starlit Echo Demo.exe'));
  await page.locator('#loader-args').fill('--fixture');
  await page.locator('#mods-dir').fill(path.join(dataDir, 'test-world-mods'));
  assert.equal(
    (await modal().locator('.game-edition-control [role="radio"][aria-checked="true"]').innerText()).trim(),
    'Not edition-specific',
  );
  await modal().getByRole('radio', { name: 'China edition' }).click();
  await screenshot('ui-add-game.png');
  await modal().locator('.modal-footer .btn-primary').click();
  await waitModalClosed();
  await page.locator('.profile-row').filter({ hasText: 'Test World' }).waitFor({ state: 'visible' });
  assert.equal(await page.locator('.profile-row').count(), 2);
  const afterCreate = await page.evaluate(() => window.sytronic.bootstrap());
  const testWorld = afterCreate.workspace.profiles.find((profile) => profile.name === 'Test World');
  assert.ok(testWorld, 'custom profile should be persisted');
  assert.equal(testWorld.loaderType, 'custom');
  assert.equal(testWorld.edition, 'cn');
  assert.match(await page.locator('.profile-row').filter({ hasText: 'Test World' }).innerText(), /China edition/);
  assert.equal(testWorld.loaderArgs, '--fixture');
  assert.equal(testWorld.modsDir, path.join(dataDir, 'test-world-mods'));
  assert.ok(
    typeof testWorld.iconDataUrl === 'string' && testWorld.iconDataUrl.startsWith('data:image/png;base64,'),
    'adding a game should extract its executable icon',
  );
  assert.equal(testWorld.imageDataUrl, testWorld.iconDataUrl, 'a custom game falls back to its executable icon');
  assert.ok(fs.existsSync(path.join(dataDir, 'icons', `${testWorld.id}.png`)));

  await page.locator('.profile-row').filter({ hasText: 'Test World' }).click();
  await page.waitForFunction(() => document.querySelector('.launch-main h2')?.textContent === 'Test World');
  assert.equal((await page.locator('.crumb-root').innerText()).trim(), 'Test World');
  assert.match(await page.locator('.launch-note').innerText(), /No mods armed yet/);
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await modal().waitFor({ state: 'visible' });
  assert.match(await modal().locator('.modal-heading h2').innerText(), /Edit game profile/);
  await modal().locator('.btn-danger-quiet').click();
  await page.waitForFunction(() => document.querySelector('.modal-heading h2')?.textContent?.includes('Remove Test World?'));
  await modal().locator('.modal-footer .btn-danger').click();
  await waitModalClosed();
  await page.waitForFunction(() => document.querySelectorAll('.profile-row').length === 1);
  assert.equal(await page.locator('.profile-row').filter({ hasText: 'Test World' }).count(), 0);
  assert.equal(fs.existsSync(path.join(dataDir, 'icons', `${testWorld.id}.png`)), false);
  await page.waitForFunction(() => document.querySelector('.launch-main h2')?.textContent === 'Starlit Echo');
  assert.equal((await page.locator('.crumb-root').innerText()).trim(), 'Starlit Echo');

  // 6b. Batch management: select all, duplicate, select the copy, remove it, and leave batch mode.
  await page.locator('.profile-batch-toggle').click();
  assert.equal(await page.locator('.profile-batch-tools').count(), 1);
  await page.locator('.batch-select-all').click();
  assert.match(await page.locator('.batch-selected-count').innerText(), /^1 selected$/);
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.profile-row').length === 2);
  const copiedProfileRow = page.locator('.profile-row').filter({ hasText: 'Starlit Echo (2)' });
  await copiedProfileRow.waitFor({ state: 'visible' });
  assert.equal(await copiedProfileRow.getAttribute('role'), 'checkbox');
  await copiedProfileRow.click();
  assert.match(await page.locator('.batch-selected-count').innerText(), /^1 selected$/);
  await page.locator('.batch-action--danger').click();
  await page.waitForFunction(() => document.querySelector('.modal-heading h2')?.textContent?.includes('Remove selected games?'));
  await modal().locator('.modal-footer .btn-danger').click();
  await waitModalClosed();
  await page.waitForFunction(() => document.querySelectorAll('.profile-row').length === 1);
  assert.equal(await page.locator('.profile-row').filter({ hasText: 'Starlit Echo (2)' }).count(), 0);
  await page.locator('.profile-batch-toggle').click();
  assert.equal(await page.locator('.profile-batch-tools').count(), 0);
  const afterBatch = await page.evaluate(() => window.sytronic.bootstrap());
  assert.equal(afterBatch.workspace.profiles.length, 1);
  assert.equal(afterBatch.workspace.profiles[0].name, 'Starlit Echo');

  // 6c. The Account page keeps cloud features optional; local playtime needs no sign-in.
  await page.locator('.sidebar-footer .account-link').click();
  await page.waitForSelector('.page--account');
  assert.match(await page.locator('.page--account').innerText(), /Account management/);
  assert.equal(await page.getByRole('button', { name: 'Sign in with Microsoft' }).count(), 1);
  assert.equal(await page.locator('#cloud-hub-sign-in').count(), 1);
  assert.equal(await page.locator('.cloud-playtime-card').count(), 1);
  const cloudState = await page.evaluate(() => window.sytronic.bootstrap());
  assert.equal(cloudState.runtime.cloud.signedIn, false);
  assert.equal(cloudState.runtime.cloud.hub.linked, false);
  assert.ok(cloudState.runtime.playtime.totalSeconds > 0, 'local playtime should be recorded while signed out');
  assert.match(await page.locator('.cloud-playtime-card').innerText(), /Local total/i);

  // 7. The persisted workspace is version 5 and contains no download/feed state.
  const workspace = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8'));
  assert.equal(workspace.version, 5);
  assert.equal('downloads' in workspace, false);
  assert.equal('sources' in workspace, false);
  assert.ok(workspace.mods.every((mod) => !('resourceKey' in mod)));
  assert.ok(workspace.mods.every((mod) => ['sample', 'local'].includes(mod.source)));
  assert.ok(workspace.activity.every((entry) => !['download', 'catalog'].includes(entry.kind)));

  passed = true;
  console.log('UI smoke passed: local-only navigation, launch, library controls, folder + zip import, profiles, and removal.');
} catch (error) {
  if (page) {
    try {
      await page.screenshot({ path: path.join(artifacts, 'ui-smoke-failure.png') });
    } catch {
      /* ignore screenshot failure */
    }
  }
  console.error(error);
  process.exitCode = 1;
} finally {
  if (electronApp) {
    try {
      await electronApp.close();
    } catch {
      /* ignore close failure */
    }
  }
  if (passed && process.env.SYTRONIC_KEEP_TEST_DATA !== '1') {
    fs.rmSync(runDir, { recursive: true, force: true });
  } else {
    console.log(`Test data kept at ${runDir}`);
  }
}
