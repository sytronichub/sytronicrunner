import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceApp = path.join(root, 'release', 'Sytronic Runner-win32-x64');
const zipPath = path.join(root, 'release', 'Sytronic-Runner-0.5.0-win-x64.zip');
const zipBytes = fs.readFileSync(zipPath);
const sha256 = crypto.createHash('sha256').update(zipBytes).digest('hex');
const runDir = path.join(root, 'tests', `.update-install-run-${Date.now().toString(36)}`);
const installDir = path.join(runDir, 'Test App');
const dataDir = path.join(runDir, 'data');
const exePath = path.join(installDir, 'Sytronic Runner.exe');
const assetName = 'Sytronic-Runner-0.5.0-win-x64.zip';
const downloadUrl = `https://github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/${assetName}`;
const workRoot = path.join(dataDir, 'update-cache', '0.5.1');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let fakeFeedServer = null;
let app = null;
let page = null;
let passed = false;

function installedProcesses() {
  const script = `Get-CimInstance Win32_Process -Filter "Name='Sytronic Runner.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -ieq '${exePath.replace(/'/g, "''")}' } | Select-Object -ExpandProperty ProcessId`;
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 10_000 }).trim();
    return out ? out.split(/\r?\n/).map((value) => Number(value.trim())).filter(Boolean) : [];
  } catch {
    return [];
  }
}

try {
  fs.mkdirSync(runDir, { recursive: true });
  fs.cpSync(sourceApp, installDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(installDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(installDir, 'data', 'preserve-me.txt'), 'install-local data survives');
  const originalLicense = fs.readFileSync(path.join(installDir, 'LICENSE'), 'utf8');
  fs.writeFileSync(path.join(installDir, 'LICENSE'), 'STALE OLD COPY');

  fakeFeedServer = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(
      JSON.stringify({
        tag_name: 'v0.5.1',
        name: 'Sytronic Runner 0.5.1 (E2E test metadata)',
        html_url: 'https://github.com/sytronichub/sytronicrunner/releases/tag/v0.5.1',
        published_at: '2026-12-26T10:00:00Z',
        body: `SHA-256: ${sha256}`,
        assets: [{ name: assetName, size: zipBytes.length, browser_download_url: downloadUrl }],
      }),
    );
  });
  await new Promise((resolve) => fakeFeedServer.listen(0, '127.0.0.1', resolve));
  const feedUrl = `http://127.0.0.1:${fakeFeedServer.address().port}/latest`;
  const env = {
    ...process.env,
    SYTRONIC_DATA_DIR: dataDir,
    SYTRONIC_SYSTEM_LANGUAGE: 'en',
    SYTRONIC_UPDATE_FEED_URL: feedUrl,
  };
  delete env.ELECTRON_RUN_AS_NODE;

  app = await electron.launch({
    executablePath: exePath,
    args: ['--no-sandbox', '--disable-gpu'],
    cwd: installDir,
    env,
    timeout: 30_000,
  });
  page = await app.firstWindow({ timeout: 30_000 });
  page.on('pageerror', (error) => console.log('[pageerror]', error.message));
  await page.setViewportSize({ width: 1380, height: 900 });
  await page.waitForSelector('.app-shell', { timeout: 20_000 });
  const originalPid = await app.evaluate(() => process.pid);
  await page.locator('.sidebar-footer .nav-item').click();
  await page.waitForSelector('.page--settings');
  await page.locator('#check-updates').click();
  await page.waitForSelector('.update-result--available', { timeout: 20_000 });
  assert.equal((await page.locator('#install-update').innerText()).trim(), 'Update to 0.5.1');
  console.log('fake release detected; starting real in-app download/install');
  const closed = app.waitForEvent('close', { timeout: 300_000 });
  await page.locator('#install-update').click();
  const progress = await page.waitForSelector('.update-result--downloading', { timeout: 5000 }).catch(() => null);
  if (progress) console.log('progress UI:', (await progress.innerText()).replace(/\s+/g, ' ').slice(0, 180));
  const outcome = await Promise.race([
    closed.then(() => 'closed'),
    page.waitForSelector('.update-result--error', { timeout: 300_000 }).then(async () => 'error:' + (await page.locator('.update-result--error').innerText())).catch(() => 'wait-failed'),
  ]);
  if (outcome !== 'closed') throw new Error('update did not close the app: ' + outcome);
  app = null;
  page = null;

  let newPids = [];
  const started = Date.now();
  while (Date.now() - started < 180_000) {
    newPids = installedProcesses().filter((pid) => pid !== originalPid);
    if (newPids.length > 0) break;
    await sleep(1000);
  }
  assert.ok(newPids.length > 0, 'updated app did not relaunch from the test install directory');
  console.log('updated app relaunched with PIDs', newPids.join(','), 'after', Math.round((Date.now() - started) / 1000), 's');
  await sleep(2500);
  assert.equal(fs.readFileSync(path.join(installDir, 'LICENSE'), 'utf8'), originalLicense, 'archive files replaced the stale app file');
  assert.equal(fs.readFileSync(path.join(installDir, 'data', 'preserve-me.txt'), 'utf8'), 'install-local data survives');
  const logPath = path.join(workRoot, 'apply-update.log');
  assert.ok(fs.existsSync(logPath), 'helper log should exist at ' + logPath);
  const log = fs.readFileSync(logPath, 'utf8');
  assert.match(log, /Application files replaced/);
  assert.match(log, /Relaunched/);
  assert.equal(/ERROR/.test(log), false, 'helper should not report an error');
  console.log('helper log tail:', log.trim().split(/\r?\n/).slice(-3).join(' | '));
  passed = true;
  console.log('In-app update E2E passed: check -> download -> SHA-256 -> replace -> preserve data -> relaunch.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  if (page) {
    try {
      console.log('page text:', (await page.locator('.updates-panel').innerText()).replace(/\s+/g, ' ').slice(0, 500));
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
  if (fakeFeedServer) await new Promise((resolve) => fakeFeedServer.close(resolve));
  for (const pid of installedProcesses()) {
    try {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 10_000 });
    } catch {
      /* ignore */
    }
  }
  await sleep(800);
  for (const pid of installedProcesses()) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* ignore */
    }
  }
  if (passed) console.log('E2E data at', runDir, 'temp helper at', workRoot);
}
