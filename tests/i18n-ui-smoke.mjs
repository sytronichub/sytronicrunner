import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });
const runDir = path.join(root, 'tests', `.i18n-ui-run-${Date.now().toString(36)}`);
const dataDir = path.join(runDir, 'data');
const packagedExe = process.env.SYTRONIC_UI_EXE;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launch(systemLanguage) {
  const env = {
    ...process.env,
    SYTRONIC_DATA_DIR: dataDir,
    SYTRONIC_SYSTEM_LANGUAGE: systemLanguage,
    SYTRONIC_TEST_HOOKS: '1',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: packagedExe || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: packagedExe ? ['--no-sandbox', '--disable-gpu'] : ['--no-sandbox', '--disable-gpu', '.'],
    cwd: root,
    env,
    timeout: 30_000,
  });
  const page = await app.firstWindow({ timeout: 30_000 });
  await page.setViewportSize({ width: 1380, height: 900 });
  await page.waitForSelector('.app-shell', { timeout: 20_000 });
  return { app, page };
}

let firstApp = null;
let secondApp = null;
let passed = false;

try {
  // --- System language is Simplified Chinese on a fresh workspace.
  const first = await launch('zh-CN');
  firstApp = first.app;
  const page = first.page;
  const navLabels = async () => page.locator('.primary-nav .nav-item').allInnerTexts();
  const waitLanguage = async (lang) => {
    await page.waitForFunction((expected) => document.documentElement.lang === expected, lang, { timeout: 8000 });
  };

  assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN');
  assert.deepEqual(await navLabels(), ['概览', 'MOD 库', '活动']);
  assert.match(await page.locator('.btn-launch').innerText(), /启动游戏/);
  assert.equal(await firstApp.evaluate(() => globalThis.__sytronicTest.getLanguage()), 'zh-CN');
  assert.deepEqual(await firstApp.evaluate(() => globalThis.__sytronicTest.getTrayState().menuLabels), [
    '打开 Sytronic Runner 窗口',
    '退出',
  ]);
  assert.equal(await page.locator('.launch-game-icon').count(), 1);

  await page.locator('.sidebar-footer .nav-item:not(.feedback-link)').click();
  await page.waitForSelector('.page--settings');
  assert.match(await page.locator('.page-head h1').innerText(), /设置/);
  assert.equal(await page.locator('#language-select').inputValue(), 'system');
  assert.match(await page.locator('#language-select option').first().innerText(), /系统默认（简体中文）/);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(artifacts, 'ui-zh-CN-settings.png') });

  // Manual switching through every language.
  await page.locator('#language-select').selectOption('zh-TW');
  await waitLanguage('zh-TW');
  assert.deepEqual(await navLabels(), ['總覽', 'MOD 庫', '活動']);
  assert.deepEqual(await firstApp.evaluate(() => globalThis.__sytronicTest.getTrayState().menuLabels), [
    '開啟 Sytronic Runner 視窗',
    '結束',
  ]);

  await page.locator('#language-select').selectOption('ja');
  await waitLanguage('ja');
  assert.deepEqual(await navLabels(), ['概要', 'ライブラリ', 'アクティビティ']);
  assert.match(await page.locator('.page-head h1').innerText(), /設定/);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(artifacts, 'ui-ja-settings.png') });

  await page.locator('#language-select').selectOption('ko');
  await waitLanguage('ko');
  assert.deepEqual(await navLabels(), ['개요', '라이브러리', '활동']);
  assert.match(await page.locator('.page-head h1').innerText(), /설정/);

  await page.locator('#language-select').selectOption('en');
  await waitLanguage('en');
  assert.deepEqual(await navLabels(), ['Overview', 'Library', 'Activity']);
  assert.match(await page.locator('.page-head h1').innerText(), /Settings/);

  // System setting follows the OS language again after saving it manually.
  await page.locator('#language-select').selectOption('system');
  await waitLanguage('zh-CN');
  assert.deepEqual(await navLabels(), ['概览', 'MOD 库', '活动']);
  const persisted = await page.evaluate(async () => (await window.sytronic.bootstrap()).workspace.settings.language);
  assert.equal(persisted, 'system');

  await first.app.close();
  firstApp = null;

  // Unsupported system languages fall back to English.
  await sleep(500);
  const second = await launch('fr-FR');
  secondApp = second.app;
  await second.page.waitForSelector('.app-shell');
  assert.equal(await second.page.evaluate(() => document.documentElement.lang), 'en');
  assert.deepEqual(await second.page.locator('.primary-nav .nav-item').allInnerTexts(), ['Overview', 'Library', 'Activity']);
  await second.app.close();
  secondApp = null;

  passed = true;
  console.log('i18n UI smoke passed: system zh-CN, manual zh-TW/ja/ko/en/system switching, localized tray, and English fallback.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  for (const app of [firstApp, secondApp]) {
    if (!app) continue;
    try {
      await app.close();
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
