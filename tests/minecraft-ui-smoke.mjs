import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runDir = path.join(root, 'tests', `.minecraft-ui-run-${Date.now().toString(36)}`);
const dataDir = path.join(runDir, 'data');
const gameDir = path.join(runDir, '.minecraft');
fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
fs.writeFileSync(
  path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'),
  JSON.stringify({ id: '1.20.1', type: 'release', mainClass: 'net.minecraft.client.main.Main', releaseTime: '2023-06-12T00:00:00Z' }),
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
  await modal().getByRole('button', { name: 'Download versions online' }).click();
  await page.waitForSelector('#mc-download-version option[value="1.21.4"]', { state: 'attached', timeout: 10_000 });
  assert.equal(await page.locator('#mc-download-dir').inputValue(), gameDir, 'download location defaults to the chosen .minecraft folder');
  assert.match(await page.locator('#mc-download-version').innerText(), /1\.21\.4 · release/);
  assert.equal(await page.locator('#mc-download-start').isEnabled(), true);
  await page.screenshot({ path: path.join(root, 'artifacts', 'ui-minecraft-download.png') });
  await modal().getByRole('button', { name: 'Hide downloader' }).click();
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
  assert.equal(await modal().locator('.choice-card').count(), 3);
  assert.match(await modal().innerText(), /Add \.jar mods/);
  assert.match(await modal().innerText(), /Add resource packs/);
  assert.match(await modal().innerText(), /Add shader packs/);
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

  passed = true;
  console.log('Minecraft UI smoke passed: Minecraft profile, online version panel, mod base selection, Microsoft account panel, JAR/resource-pack/shader-pack import, User profile, and signed-out launch guard.');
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
