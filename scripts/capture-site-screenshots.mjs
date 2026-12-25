import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { translate } from '../shared/i18n.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagedExe = process.env.SYTRONIC_UI_EXE || path.join(root, 'release', 'Sytronic Runner-win32-x64', 'Sytronic Runner.exe');
if (!fs.existsSync(packagedExe)) {
  throw new Error(`Packaged app not found at ${packagedExe}. Build/package the app first or set SYTRONIC_UI_EXE.`);
}
const shotsDir = path.join(root, 'site', 'assets', 'screenshots');
const workDir = path.join(root, 'artifacts', '.site-preview');
fs.mkdirSync(shotsDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });

const locales = [
  { code: 'en', system: 'en-US' },
  { code: 'zh-CN', system: 'zh-CN' },
  { code: 'zh-TW', system: 'zh-TW' },
  { code: 'ja', system: 'ja-JP' },
  { code: 'ko', system: 'ko-KR' },
];

for (const locale of locales) {
  const dataDir = path.join(workDir, locale.code);
  fs.rmSync(dataDir, { recursive: true, force: true });
  const env = {
    ...process.env,
    SYTRONIC_DATA_DIR: dataDir,
    SYTRONIC_SYSTEM_LANGUAGE: locale.system,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: packagedExe,
    args: ['--no-sandbox', '--disable-gpu'],
    cwd: root,
    env,
    timeout: 30_000,
  });
  try {
    const page = await app.firstWindow({ timeout: 30_000 });
    await page.setViewportSize({ width: 1380, height: 900 });
    await page.waitForSelector('.app-shell');
    await page.waitForTimeout(800);
    const actual = await page.evaluate(() => document.documentElement.lang);
    if (actual !== locale.code) throw new Error(`Expected UI language ${locale.code}, got ${actual}`);
    const out = path.join(shotsDir, locale.code);
    fs.mkdirSync(out, { recursive: true });
    await page.screenshot({ path: path.join(out, 'overview.png') });

    await page
      .locator('.primary-nav .nav-item')
      .filter({ hasText: translate(locale.code, 'nav.library') })
      .click();
    await page.waitForSelector('.page--library');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(out, 'library.png') });

    await page.locator('.sidebar-footer .nav-item:not(.feedback-link)').click();
    await page.waitForSelector('.page--settings');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(out, 'settings.png') });
    console.log(`Captured ${locale.code}: overview, library, settings`);
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}
fs.rmSync(workDir, { recursive: true, force: true });
console.log('Localized app screenshots saved under site/assets/screenshots/.');
