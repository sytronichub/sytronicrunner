import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runDir = path.join(root, 'tests', `.minecraft-ui-run-${Date.now().toString(36)}`);
fs.mkdirSync(runDir, { recursive: true });
const dataDir = path.join(runDir, 'data');
const gameDir = path.join(runDir, '.minecraft');
const offlineSkinPath = path.join(runDir, 'OfflineAlex.png');
await sharp({
  create: { width: 64, height: 64, channels: 4, background: { r: 31, g: 154, b: 170, alpha: 1 } },
}).png().toFile(offlineSkinPath);
fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
fs.writeFileSync(
  path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'),
  JSON.stringify({ id: '1.20.1', type: 'release', mainClass: 'net.minecraft.client.main.Main', releaseTime: '2023-06-12T00:00:00Z' }),
);
const dummyVersionDir = path.join(gameDir, 'versions', '1.20.2-delete-test');
fs.mkdirSync(dummyVersionDir, { recursive: true });
fs.writeFileSync(
  path.join(dummyVersionDir, '1.20.2-delete-test.json'),
  JSON.stringify({ id: '1.20.2-delete-test', type: 'release', mainClass: 'net.minecraft.client.main.Main', releaseTime: '2023-06-12T00:00:00Z' }),
);
const modJar = path.join(runDir, 'Example-1.2.3.jar');
fs.writeFileSync(
  modJar,
  zipSync({
    'fabric.mod.json': strToU8(
      JSON.stringify({ id: 'example', name: 'Example Mod', version: '1.2.3', authors: ['Alex'], description: 'UI fixture mod' }),
    ),
  }),
);
const resourcePackPath = path.join(runDir, 'FreshPack.zip');
fs.writeFileSync(
  resourcePackPath,
  zipSync({
    'pack.mcmeta': strToU8(JSON.stringify({ pack: { pack_format: 15, description: 'UI texture pack' } })),
    'assets/minecraft/textures/block/stone.png': strToU8('pack fixture'),
  }),
);
const shaderPackPath = path.join(runDir, 'SoftLight.zip');
fs.writeFileSync(shaderPackPath, zipSync({ 'shaders/final.fsh': strToU8('// shader fixture') }));

const env = { ...process.env, SYTRONIC_DATA_DIR: dataDir, SYTRONIC_SYSTEM_LANGUAGE: 'en' };
delete env.ELECTRON_RUN_AS_NODE;
let app = null;
let page = null;
let passed = false;

try {
  const packagedExe = process.env.SYTRONIC_UI_EXE;
  app = await electron.launch({
    executablePath: packagedExe || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: packagedExe ? ['--no-sandbox', '--disable-gpu'] : ['--no-sandbox', '--disable-gpu', '.'],
    cwd: root,
    env,
    timeout: 30_000,
  });
  page = await app.firstWindow({ timeout: 30_000 });
  page.on('pageerror', (error) => console.log('[pageerror]', error.message));
  await page.setViewportSize({ width: 1380, height: 900 });
  await page.waitForSelector('.app-shell', { timeout: 20_000 });
  await page.waitForSelector('.page--overview');
  await page.evaluate(({ gameDir }) => window.sytronic.deleteMinecraftVersion(gameDir, '1.20.2-delete-test'), { gameDir });
  assert.equal(fs.existsSync(dummyVersionDir), false, 'deleteMinecraftVersion removes an unused version folder');
  const modal = () => page.locator('.modal-card');
  const waitModalClosed = () => modal().waitFor({ state: 'detached', timeout: 12_000 });

  // Clean launch is offered for ordinary game profiles.
  assert.equal((await page.locator('.btn-launch-clean').innerText()).trim(), 'Launch without mods');
  assert.equal(await page.locator('.minecraft-account-panel').count(), 0);

  await page.locator('.add-game-button').click();
  await modal().waitFor({ state: 'visible' });
  await modal().getByRole('button', { name: 'Minecraft', exact: true }).click();
  assert.equal(await modal().locator('.preset-button.is-selected .preset-game-icon').count(), 1, 'Minecraft preset shows its icon');
  assert.equal(await modal().locator('.game-edition-control').count(), 0);
  assert.equal(await modal().locator('#game-exe').count(), 0);
  assert.equal(await modal().locator('#mc-dir').count(), 1);
  assert.equal(await page.locator('#mc-isolation').isChecked(), true);
  assert.equal(await page.locator('#mc-memory').inputValue(), '2048');
  await page.locator('#game-name').fill('Block World');
  await page.locator('#mc-dir').fill(gameDir);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('sytronic:minecraft:manifest');
    ipcMain.handle('sytronic:minecraft:manifest', () => ({
      latest: { release: '1.21.4', snapshot: '25w01a' },
      versions: [
        { id: '1.21.4', type: 'release', url: 'https://piston-meta.mojang.com/test.json', time: null, releaseTime: '2024-12-03T10:00:00+00:00' },
        { id: '25w01a', type: 'snapshot', url: 'https://piston-meta.mojang.com/test-snapshot.json', time: null, releaseTime: '2024-12-04T10:00:00+00:00' },
      ],
    }));
  });
  await modal().getByRole('button', { name: 'Online download', exact: true }).click();
  await page.waitForSelector('#mc-download-version option[value="1.21.4"]', { state: 'attached', timeout: 10_000 });
  assert.equal(await page.locator('#mc-download-root').inputValue(), runDir, 'download directory is the parent; .minecraft is appended automatically');
  assert.match(await page.locator('#mc-download-target').innerText(), /\.minecraft/i);
  assert.match(await page.locator('#mc-download-version').innerText(), /1\.21\.4 · release/);
  assert.equal(await page.locator('#mc-download-source').inputValue(), 'official');
  assert.deepEqual(await page.locator('#mc-download-source option').allTextContents(), [
    'Official (Mojang)',
    'BMCLAPI mirror (China)',
  ]);
  assert.deepEqual(await page.locator('#mc-download-loader option').allTextContents(), [
    'None — vanilla only',
    'Fabric (latest stable)',
    'Quilt (latest)',
    'Forge (latest)',
    'Forge + OptiFine (Forge mod mode)',
    'NeoForge (latest)',
    'OptiFine (official installer)',
    'LiteLoader (1.12.2 and supported legacy versions)',
  ]);
  assert.equal(await page.locator('#mc-download-start').isEnabled(), true);
  await page.screenshot({ path: path.join(root, 'artifacts', 'ui-minecraft-download.png') });
  await modal().getByRole('button', { name: 'Installed Minecraft', exact: true }).click();
  await modal().getByRole('button', { name: 'Refresh versions' }).click();
  await page.waitForSelector('#mc-version option[value="1.20.1"]', { state: 'attached', timeout: 10_000 });
  await page.locator('#mc-version').selectOption('1.20.1');
  await modal().locator('.modal-footer .btn-primary').click();
  await waitModalClosed();
  await page.locator('.profile-row').filter({ hasText: 'Block World' }).waitFor({ state: 'visible' });
  const afterCreate = await page.evaluate(() => window.sytronic.bootstrap());
  const mcProfile = afterCreate.workspace.profiles.find((profile) => profile.name === 'Block World');
  assert.equal(mcProfile.presetId, 'minecraft');
  assert.equal(mcProfile.minecraftDir, gameDir);
  assert.equal(mcProfile.minecraftVersion, '1.20.1');
  assert.equal(mcProfile.minecraftIsolation, true);
  assert.equal(mcProfile.minecraftGameDir, path.join(gameDir, 'versions', '1.20.1', 'sytronic'));
  assert.equal(mcProfile.minecraftMemoryMB, 2048);
  assert.equal(mcProfile.edition, null);
  assert.equal(afterCreate.presets.find((preset) => preset.id === 'minecraft').name, 'Minecraft');
  assert.match(await page.locator('.profile-row').filter({ hasText: 'Block World' }).innerText(), /MINECRAFT/);

  // Activating the profile reveals Minecraft account and mod-base controls.
  await page.locator('.profile-row').filter({ hasText: 'Block World' }).click();
  await page.waitForFunction(() => document.querySelector('.launch-main h2')?.textContent === 'Block World');
  assert.equal((await page.locator('.crumb-root').innerText()).trim(), 'Block World');
  assert.equal(await page.locator('.minecraft-account-panel').count(), 1);
  assert.equal(await page.locator('.launch-game-icon').count(), 1, 'Minecraft profile shows the bundled preset icon');
  assert.match(await page.locator('.launch-game-icon').getAttribute('src'), /^data:image\/png;base64,/);
  assert.equal(await page.getByRole('button', { name: 'Sign in with Microsoft' }).count(), 1);
  assert.match(await page.locator('.launch-path').innerText(), /\.minecraft/);
  await page.screenshot({ path: path.join(root, 'artifacts', 'ui-minecraft-profile.png') });

  // The Workspace nav gains a User profile option only while Minecraft is active.
  assert.equal(await page.locator('.primary-nav .nav-item').count(), 4);
  assert.equal(await page.locator('.primary-nav .nav-item').filter({ hasText: 'User profile' }).count(), 1);
  await page.locator('.primary-nav .nav-item').filter({ hasText: 'User profile' }).click();
  await page.waitForSelector('.page--minecraft-profile');
  assert.match(await page.locator('.page-head h1').innerText(), /User profile/);
  assert.equal(await page.locator('.minecraft-account-panel').count(), 1);
  assert.equal(await page.locator('.minecraft-profile-card').count(), 0, 'signed-out profile shows sign-in instead of fake skin data');
  await page.screenshot({ path: path.join(root, 'artifacts', 'ui-minecraft-user-profile.png') });

  // Import a .jar mod through the real Minecraft dialog handler.
  await page.locator('.primary-nav .nav-item').filter({ hasText: 'Library' }).click();
  await page.waitForSelector('.page--library');
  await page.getByRole('button', { name: 'Add mods' }).click();
  await modal().waitFor({ state: 'visible' });
  assert.equal(await modal().locator('.choice-card').count(), 9);
  assert.match(await modal().innerText(), /Add \.jar mods/);
  assert.match(await modal().innerText(), /Add resource packs/);
  assert.match(await modal().innerText(), /Add shader packs/);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('sytronic:minecraft:modrinth-context');
    ipcMain.handle('sytronic:minecraft:modrinth-context', () => ({ loader: 'fabric', gameVersion: '1.20.1' }));
    ipcMain.removeHandler('sytronic:minecraft:search-modrinth');
    ipcMain.handle('sytronic:minecraft:search-modrinth', (_event, input) => ({
      hits: [{
        projectId: 'demo-project', slug: 'demo-project', title: 'Demo Project', description: 'Fixture search result',
        author: 'Tester', downloads: 123, iconUrl: null, categories: ['fabric'], versions: ['1.20.1'],
      }],
      totalHits: 1, loader: 'fabric', gameVersion: '1.20.1', projectType: input?.projectType || 'mod',
    }));
  });
  await modal().locator('.choice-card').last().click();
  await page.waitForSelector('#modrinth-search');
  assert.deepEqual(await page.locator('.modrinth-types button').allTextContents(), ['MODs', 'Resource packs', 'Shaders', 'Modpacks']);
  await page.locator('#modrinth-type-modpack').click();
  const modrinthHit = page.locator('.modrinth-result').first();
  await modrinthHit.waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await modrinthHit.innerText(), /Demo Project/);
  await page.locator('#modrinth-back').click();
  await page.waitForSelector('#modrinth-search', { state: 'detached' });
  await app.evaluate(({ dialog }, jarPath) => {
    globalThis.__sytronicTestDialogPath = jarPath;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__sytronicTestDialogPath] });
  }, modJar);
  await modal().locator('.choice-card').first().click();
  await waitModalClosed();
  const importedRow = page.locator('.mod-row').filter({ hasText: 'Example Mod' });
  await importedRow.waitFor({ state: 'visible', timeout: 12_000 });
  const rowText = await importedRow.innerText();
  assert.match(rowText, /Alex/);
  assert.match(rowText, /v1\.2\.3/);
  assert.match(rowText, /Minecraft/);
  assert.equal(await importedRow.getByRole('switch').getAttribute('aria-checked'), 'false');
  const afterImport = await page.evaluate(() => window.sytronic.bootstrap());
  assert.equal(afterImport.workspace.mods.length, 7);
  assert.ok(fs.existsSync(path.join(dataDir, 'library', mcProfile.id, afterImport.workspace.mods.find((m) => m.name === 'Example Mod').id, 'Example-1.2.3.jar')));

  // Import one resource pack and one shader pack as separate Minecraft content kinds.
  await page.getByRole('button', { name: 'Add mods' }).click();
  await modal().waitFor({ state: 'visible' });
  await app.evaluate(({ dialog }, packPath) => {
    globalThis.__sytronicTestDialogPath = packPath;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__sytronicTestDialogPath] });
  }, resourcePackPath);
  await modal().locator('.choice-card').nth(1).click();
  await waitModalClosed();
  const resourceRow = page.locator('.mod-row').filter({ hasText: 'FreshPack' });
  await resourceRow.waitFor({ state: 'visible', timeout: 12_000 });
  assert.match(await resourceRow.innerText(), /Resource packs/);

  await page.getByRole('button', { name: 'Add mods' }).click();
  await modal().waitFor({ state: 'visible' });
  await app.evaluate(({ dialog }, packPath) => {
    globalThis.__sytronicTestDialogPath = packPath;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__sytronicTestDialogPath] });
  }, shaderPackPath);
  await modal().locator('.choice-card').nth(2).click();
  await waitModalClosed();
  const shaderRow = page.locator('.mod-row').filter({ hasText: 'SoftLight' });
  await shaderRow.waitFor({ state: 'visible', timeout: 12_000 });
  assert.match(await shaderRow.innerText(), /Shader packs/);
  const afterPacks = await page.evaluate(() => window.sytronic.bootstrap());
  assert.equal(afterPacks.workspace.mods.length, 9);
  assert.equal(afterPacks.workspace.mods.find((mod) => mod.name === 'FreshPack').minecraftKind, 'resourcepack');
  assert.equal(afterPacks.workspace.mods.find((mod) => mod.name === 'FreshPack').description, 'UI texture pack');
  assert.equal(afterPacks.workspace.mods.find((mod) => mod.name === 'SoftLight').minecraftKind, 'shader');

  // Without a Microsoft account the launch is refused with a clear message.
  await page.locator('.primary-nav .nav-item').filter({ hasText: 'Overview' }).click();
  await page.waitForSelector('.page--overview');
  await page.locator('.btn-launch-clean').click();
  const errorToast = page.locator('.toast--error').filter({ hasText: 'Microsoft account' });
  await errorToast.waitFor({ state: 'visible', timeout: 12_000 });
  assert.match(await errorToast.innerText(), /Sign in with a Microsoft account/);

  // Offline mode: local username plus a PNG skin, shown on the User profile page.
  await page.locator('.minecraft-mode-switch').getByRole('button', { name: 'Offline', exact: true }).click();
  await page.waitForSelector('#mc-offline-username');
  await page.locator('#mc-offline-username').fill('OfflineAlex');
  await page.locator('#mc-offline-skin').fill(offlineSkinPath);
  await page.locator('#mc-offline-save').click();
  await page.locator('.minecraft-offline-ready').filter({ hasText: 'OfflineAlex' }).waitFor({ state: 'visible', timeout: 12_000 });
  const offlineState = await page.evaluate(() => window.sytronic.bootstrap());
  assert.equal(offlineState.runtime.minecraftMode, 'offline');
  assert.equal(offlineState.runtime.minecraftAccount.name, 'OfflineAlex');
  assert.equal(offlineState.runtime.minecraftAccount.mode, 'offline');
  assert.equal(offlineState.runtime.minecraftLocalAccount.username, 'OfflineAlex');
  assert.equal(offlineState.runtime.minecraftLocalAccount.skinPath.startsWith(dataDir), true);

  await page.locator('.primary-nav .nav-item').filter({ hasText: 'User profile' }).click();
  await page.waitForSelector('.page--minecraft-profile');
  const offlineProfileCard = page.locator('.minecraft-profile-card');
  await offlineProfileCard.waitFor({ state: 'visible', timeout: 12_000 });
  const offlineProfileText = await offlineProfileCard.innerText();
  assert.match(offlineProfileText, /OfflineAlex/);
  assert.match(offlineProfileText, /Offline account/);
  assert.match(offlineProfileText, /Offline \(local\)/);
  assert.match(offlineProfileText, /[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
  assert.match(offlineProfileText, /Showing the local skin file/);
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.minecraft-skin-body');
    if (!(canvas instanceof HTMLCanvasElement)) return false;
    const context = canvas.getContext('2d');
    if (!context) return false;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > 0) return true;
    return false;
  }, null, { timeout: 10_000 });
  while (await page.locator('.toast-close').count()) {
    await page.locator('.toast-close').first().click();
  }
  await page.screenshot({ path: path.join(root, 'artifacts', 'ui-minecraft-offline-profile.png') });

  // Switch freely back to online, then return to the saved offline account.
  await page.locator('.minecraft-mode-switch').getByRole('button', { name: 'Online', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).waitFor({ state: 'visible', timeout: 12_000 });
  const switchedOnline = await page.evaluate(() => window.sytronic.bootstrap());
  assert.equal(switchedOnline.runtime.minecraftMode, 'online');
  assert.equal(switchedOnline.runtime.minecraftAccount, null);
  assert.equal(switchedOnline.runtime.minecraftLocalAccount.username, 'OfflineAlex');
  await page.locator('.minecraft-mode-switch').getByRole('button', { name: 'Offline', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#mc-offline-username')?.value === 'OfflineAlex');
  await page.locator('.minecraft-offline-ready').filter({ hasText: 'OfflineAlex' }).waitFor({ state: 'visible', timeout: 12_000 });

  // Multiple local accounts, switching accounts, and the third-party authlib form.
  await page.locator('#mc-add-authlib').click();
  await page.waitForSelector('#mc-authlib-server', { state: 'visible' });
  assert.equal(await page.locator('#mc-authlib-password').getAttribute('type'), 'password');
  await page.locator('#mc-add-authlib').click();
  await page.locator('#mc-new-offline').click();
  await page.waitForFunction(() => document.querySelector('#mc-offline-username')?.value === '');
  await page.locator('#mc-offline-username').fill('OfflineSecond');
  await page.locator('#mc-offline-skin').fill('');
  await page.locator('#mc-offline-save').click();
  await page.waitForFunction(async () => (await window.sytronic.bootstrap()).runtime.minecraftAccount?.name === 'OfflineSecond');
  const accountsState = await page.evaluate(() => window.sytronic.getMinecraftAccounts());
  assert.equal(accountsState.accounts.filter((entry) => entry.kind === 'offline').length, 2);
  const accountOptionTexts = await page.locator('#mc-account-select option').allTextContents();
  assert.ok(accountOptionTexts.some((text) => text.includes('OfflineAlex')));
  assert.ok(accountOptionTexts.some((text) => text.includes('OfflineSecond')));
  const alexAccount = accountsState.accounts.find((entry) => entry.kind === 'offline' && entry.name === 'OfflineAlex');
  await page.locator('#mc-account-select').selectOption(alexAccount.key);
  await page.waitForFunction(async () => (await window.sytronic.bootstrap()).runtime.minecraftAccount?.name === 'OfflineAlex');
  await page.locator('.minecraft-offline-ready').filter({ hasText: 'OfflineAlex' }).waitFor({ state: 'visible', timeout: 12_000 });

  passed = true;
  console.log('Minecraft UI smoke passed: Minecraft profile, installed/online source modes, auto-.minecraft download target, MOD-base loader choices, JAR/resource-pack/shader-pack import, online/offline account switching, offline User profile + skin preview, and signed-out online launch guard.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  if (page) {
    try {
      await page.screenshot({ path: path.join(root, 'artifacts', 'ui-minecraft-failure.png') });
      console.log('page text:', (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 700));
    } catch {
      /* ignore */
    }
  }
} finally {
  if (app) {
    try {
      await app.close();
    } catch {
      /* ignore */
    }
  }
  if (passed && process.env.SYTRONIC_KEEP_TEST_DATA !== '1') fs.rmSync(runDir, { recursive: true, force: true });
  else console.log('Test data kept at', runDir);
}
