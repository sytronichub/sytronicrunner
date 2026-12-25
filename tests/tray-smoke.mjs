import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });
const runDir = path.join(root, 'tests', `.tray-run-${Date.now().toString(36)}`);
const dataDir = path.join(runDir, 'data');
const env = {
  ...process.env,
  SYTRONIC_DATA_DIR: dataDir,
  SYTRONIC_TEST_HOOKS: '1',
  SYTRONIC_SYSTEM_LANGUAGE: 'en',
};
delete env.ELECTRON_RUN_AS_NODE;
const packagedExe = process.env.SYTRONIC_UI_EXE;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launch() {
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

async function waitForMain(app, getter, label, timeout = 10_000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await app.evaluate(getter);
      if (last) return last;
    } catch (error) {
      last = error?.message || String(error);
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}. Last value: ${JSON.stringify(last)}`);
}

async function closeWindow(app) {
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window) window.close();
  });
}

const openApps = new Set();
let passed = false;

try {
  // --- Session 1: tray starts present, close prompts, tray choice + remember
  //     makes later closes silent, Settings can switch back to Ask, and Exit +
  //     remember persists across a restart.
  const first = await launch();
  openApps.add(first.app);
  const page = first.page;

  const tray = await first.app.evaluate(() => globalThis.__sytronicTest.getTrayState());
  assert.equal(tray.exists, true, 'a tray icon should exist at startup');
  if (process.platform === 'win32') {
    const trayIco = path.join(dataDir, 'runtime', 'tray.ico');
    assert.ok(fs.existsSync(trayIco), 'Windows should use a real multi-size ICO for the tray');
    assert.deepEqual([...fs.readFileSync(trayIco).subarray(0, 4)], [0, 0, 1, 0]);
  }
  assert.deepEqual(tray.menuLabels, ['Open Sytronic Runner Window', 'Exit']);
  assert.equal(await first.app.evaluate(() => globalThis.__sytronicTest.getCloseBehavior()), 'ask');
  assert.equal(await first.app.evaluate(() => globalThis.__sytronicTest.getLanguage()), 'en');

  await closeWindow(first.app);
  await page.waitForSelector('.close-prompt-modal', { timeout: 8000 });
  assert.equal(await first.app.evaluate(() => globalThis.__sytronicTest.getWindowState().visible), true);
  const rememberBox = page.locator('.remember-row input');
  assert.equal(await rememberBox.isChecked(), false);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(artifacts, 'ui-close-prompt.png') });

  // Tray choice with "Remember this choice": hide and persist tray behavior.
  await rememberBox.check();
  await page.locator('.close-choice').filter({ hasText: 'Minimize to tray' }).click();
  await waitForMain(first.app, () => {
    const state = globalThis.__sytronicTest.getWindowState();
    return state.count === 1 && !state.visible ? state : null;
  }, 'window to hide to tray');
  assert.equal(await first.app.evaluate(() => globalThis.__sytronicTest.getCloseBehavior()), 'tray');
  await page.locator('.close-prompt-modal').waitFor({ state: 'detached', timeout: 5000 });

  // Tray menu "Open Sytronic Runner Window" brings it back.
  assert.equal(
    await first.app.evaluate(() => globalThis.__sytronicTest.invokeTrayItem('Open Sytronic Runner Window')),
    true,
  );
  await waitForMain(first.app, () => {
    const state = globalThis.__sytronicTest.getWindowState();
    return state.count === 1 && state.visible ? state : null;
  }, 'tray Open to show the window');
  assert.equal(await page.locator('.page--overview').isVisible(), true);

  // Remembered tray behavior closes silently, with no prompt and no exit.
  await closeWindow(first.app);
  await waitForMain(first.app, () => {
    const state = globalThis.__sytronicTest.getWindowState();
    return state.count === 1 && !state.visible && !globalThis.__sytronicTest.getWindowState().visible ? state : null;
  }, 'remembered tray close to hide');
  assert.equal(await page.locator('.close-prompt-modal').count(), 0);
  assert.equal(await first.app.evaluate(() => globalThis.__sytronicTest.isQuitting()), false);

  // Reopen from tray, switch the setting back to Ask every time.
  await first.app.evaluate(() => globalThis.__sytronicTest.invokeTrayItem('Open Sytronic Runner Window'));
  await waitForMain(first.app, () => globalThis.__sytronicTest.getWindowState().visible, 'tray Open after silent hide');
  await page.locator('.sidebar-footer .nav-item:not(.feedback-link)').click();
  await page.waitForSelector('.page--settings');
  await page.getByRole('radio', { name: 'Ask every time' }).click();
  await page.waitForFunction(
    () => document.querySelector('.close-behavior-control [role="radio"][aria-checked="true"]')?.textContent?.includes('Ask every time'),
  );
  assert.equal(await first.app.evaluate(() => globalThis.__sytronicTest.getCloseBehavior()), 'ask');

  // Closing now prompts again. Exit + remember quits and persists.
  await closeWindow(first.app);
  await page.waitForSelector('.close-prompt-modal', { timeout: 8000 });
  await page.locator('.remember-row input').check();
  const closedFirst = first.app.waitForEvent('close', { timeout: 15_000 });
  await page.locator('.close-choice').filter({ hasText: 'Exit application' }).click();
  await closedFirst;
  openApps.delete(first.app);
  const savedAfterExit = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8'));
  assert.equal(savedAfterExit.settings.closeBehavior, 'exit');

  // --- Session 2: remembered Exit closes the window without any prompt.
  await sleep(500);
  const second = await launch();
  openApps.add(second.app);
  const secondPage = second.page;
  const persisted = await secondPage.evaluate(
    async () => (await window.sytronic.bootstrap()).workspace.settings.closeBehavior,
  );
  assert.equal(persisted, 'exit');
  const secondTray = await second.app.evaluate(() => globalThis.__sytronicTest.getTrayState());
  assert.equal(secondTray.exists, true);
  assert.deepEqual(secondTray.menuLabels, ['Open Sytronic Runner Window', 'Exit']);
  const closedSecond = second.app.waitForEvent('close', { timeout: 15_000 });
  await closeWindow(second.app);
  await closedSecond;
  openApps.delete(second.app);

  // --- Session 3: tray menu Exit always exits immediately.
  await sleep(500);
  const third = await launch();
  openApps.add(third.app);
  const thirdTray = await third.app.evaluate(() => globalThis.__sytronicTest.getTrayState());
  assert.equal(thirdTray.exists, true);
  assert.deepEqual(thirdTray.menuLabels, ['Open Sytronic Runner Window', 'Exit']);
  const closedThird = third.app.waitForEvent('close', { timeout: 15_000 });
  try {
    await third.app.evaluate(() => globalThis.__sytronicTest.invokeTrayItem('Exit'));
  } catch {
    // The evaluation connection can drop while the app is exiting.
  }
  await closedThird;
  openApps.delete(third.app);

  passed = true;
  console.log('Tray smoke passed: tray menu, close prompt + remember, silent tray, ask again, exit persistence, and tray Exit.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  for (const app of [...openApps]) {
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
