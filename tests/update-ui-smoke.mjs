import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const currentVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const runDir = path.join(root, 'tests', `.update-ui-run-${Date.now().toString(36)}`);
const dataDir = path.join(runDir, 'data');
const feedPath = '/repos/sytronichub/sytronicrunner/releases/latest';
let requests = 0;
const seen = [];

const server = http.createServer((request, response) => {
  requests += 1;
  seen.push({ url: request.url, userAgent: request.headers['user-agent'] || '', accept: request.headers.accept || '' });
  response.setHeader('Content-Type', 'application/json');
  if (requests <= 2) {
    response.statusCode = 200;
    response.end(
      JSON.stringify({
        tag_name: 'v99.0.0',
        name: 'Sytronic Runner 99.0.0',
        html_url: 'https://github.com/sytronichub/sytronicrunner/releases/tag/v99.0.0',
        published_at: '2026-12-25T10:00:00Z',
        body: `## What's new\n\n- Startup update prompt test\n- Check the alert\n\nSHA-256: ${'a'.repeat(64)}`,
        assets: [
          {
            name: 'Sytronic-Runner-99.0.0-win-x64.zip',
            size: 12345,
            browser_download_url:
              'https://github.com/sytronichub/sytronicrunner/releases/download/v99.0.0/Sytronic-Runner-99.0.0-win-x64.zip',
          },
        ],
      }),
    );
    return;
  }
  if (requests === 3) {
    response.statusCode = 200;
    response.end(
      JSON.stringify({
        tag_name: `v${currentVersion}`,
        name: `Sytronic Runner ${currentVersion}`,
        html_url: `https://github.com/sytronichub/sytronicrunner/releases/tag/v${currentVersion}`,
        assets: [],
      }),
    );
    return;
  }
  response.statusCode = 500;
  response.end(JSON.stringify({ message: 'Synthetic server failure' }));
});

let electronApp = null;
let page = null;
let passed = false;

try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const feedUrl = `http://127.0.0.1:${address.port}${feedPath}`;
  const env = {
    ...process.env,
    SYTRONIC_DATA_DIR: dataDir,
    SYTRONIC_SYSTEM_LANGUAGE: 'en',
    SYTRONIC_UPDATE_FEED_URL: feedUrl,
  };
  delete env.ELECTRON_RUN_AS_NODE;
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
  await page.waitForSelector('.startup-update-modal', { timeout: 15_000 });
  assert.match(await page.locator('.startup-update-modal').innerText(), /Version 99\.0\.0 is available\./);
  assert.match(await page.locator('.startup-update-modal').innerText(), /Startup update prompt test/);
  assert.match(await page.locator('.startup-update-modal').innerText(), /What's new/);
  assert.equal(requests, 1);
  await page.screenshot({ path: path.join(root, 'artifacts', 'ui-startup-update-prompt.png') });
  await page.getByRole('button', { name: 'Later' }).click();
  await page.waitForSelector('.startup-update-modal', { state: 'detached' });
  await page.locator('.sidebar-footer .settings-link').click();
  await page.waitForSelector('.page--settings');
  assert.equal(await page.locator('.updates-panel').count(), 1);
  assert.match(await page.locator('.updates-current').innerText(), new RegExp(currentVersion.replace(/\./g, '\\.')));
  assert.equal(await page.locator('#check-updates').innerText(), 'Check for updates');
  assert.equal(await page.locator('.update-result').count(), 0);

  // 1) A newer release is available. "Open release" sends the release URL to
  //    the shell, which is stubbed here so the test never opens a browser.
  await page.locator('#check-updates').click();
  await page.waitForSelector('.update-result--available', { timeout: 15_000 });
  assert.match(await page.locator('.update-result--available').innerText(), /Version 99\.0\.0 is available\./);
  assert.equal((await page.locator('#install-update').innerText()).trim(), 'Update to 99.0.0');
  assert.equal(requests, 2);
  assert.equal(seen[0].url, feedPath);
  assert.equal(seen[0].accept, 'application/vnd.github+json');
  assert.equal(seen[0].userAgent, `Sytronic-Runner/${currentVersion}`);
  await electronApp.evaluate(({ shell }) => {
    globalThis.__sytronicOpenedUpdateUrl = null;
    shell.openExternal = async (url) => {
      globalThis.__sytronicOpenedUpdateUrl = url;
      return undefined;
    };
  });
  await page.getByRole('button', { name: 'Open release on GitHub' }).click();
  let opened = null;
  for (let attempt = 0; attempt < 30 && !opened; attempt += 1) {
    await page.waitForTimeout(100);
    opened = await electronApp.evaluate(() => globalThis.__sytronicOpenedUpdateUrl);
  }
  assert.equal(opened, 'https://github.com/sytronichub/sytronicrunner/releases/tag/v99.0.0');
  await page.screenshot({ path: path.join(root, 'artifacts', 'ui-update-available.png') });

  // 2) The current release means the app is up to date.
  await page.locator('#check-updates').click();
  await page.waitForSelector('.update-result--ok', { timeout: 15_000 });
  assert.equal(await page.locator('.update-result--ok').innerText(), "You're on the latest version.");
  assert.equal(requests, 3);
  assert.equal(await page.locator('.update-result--available').count(), 0);

  // 3) GitHub/network failures surface an inline error instead of a crash.
  await page.locator('#check-updates').click();
  await page.waitForSelector('.update-result--error', { timeout: 15_000 });
  assert.match(await page.locator('.update-result--error').innerText(), /Couldn't check for updates\./);
  assert.match(await page.locator('.update-result--error').innerText(), /500/);
  assert.equal(requests, 4);
  assert.equal(await page.locator('#check-updates').isEnabled(), true);

  passed = true;
  console.log('Update UI smoke passed: available release, localized result, release link, up-to-date, and failure state.');
} catch (error) {
  if (page) {
    try {
      await page.screenshot({ path: path.join(root, 'artifacts', 'ui-update-smoke-failure.png') });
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
  await new Promise((resolve) => server.close(resolve));
  if (passed && process.env.SYTRONIC_KEEP_TEST_DATA !== '1') {
    fs.rmSync(runDir, { recursive: true, force: true });
  } else {
    console.log(`Test data kept at ${runDir}`);
  }
}
