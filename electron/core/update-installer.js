import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isAllowedDownloadUrl } from './updates.js';

export { isAllowedDownloadUrl };

export class UpdateDownloadCancelledError extends Error {
  constructor() {
    super('Update cancelled.');
    this.name = 'UpdateDownloadCancelledError';
    this.code = 'UPDATE_CANCELLED';
  }
}

/**
 * Pause/resume/cancel control shared between Electron IPC and the streaming
 * downloader. Pausing aborts the current HTTP request; resuming issues a new
 * request with a Range header from the bytes already written to disk.
 */
export class UpdateDownloadControl {
  constructor() {
    this.paused = false;
    this.cancelled = false;
    this.abort = null;
    this.waiters = [];
    this.listeners = new Set();
  }

  pause() {
    if (this.cancelled || this.paused) return;
    this.paused = true;
    try {
      this.abort?.abort();
    } catch {
      /* ignore abort failure */
    }
    this.notify();
  }

  resume() {
    if (this.cancelled || !this.paused) return;
    this.paused = false;
    this.notify();
  }

  cancel() {
    if (this.cancelled) return;
    this.cancelled = true;
    this.paused = false;
    try {
      this.abort?.abort();
    } catch {
      /* ignore abort failure */
    }
    this.notify();
  }

  attachAbort(controller) {
    this.abort = controller;
    if (this.cancelled || this.paused) {
      try {
        controller.abort();
      } catch {
        /* ignore abort failure */
      }
    }
  }

  detachAbort(controller) {
    if (this.abort === controller) this.abort = null;
  }

  waitUntilResumed() {
    if (!this.paused || this.cancelled) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  notify() {
    for (const resolve of this.waiters.splice(0)) resolve();
    for (const listener of [...this.listeners]) {
      try {
        listener({ paused: this.paused, cancelled: this.cancelled });
      } catch {
        /* ignore listener failure */
      }
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Download a release zip to disk, reporting progress and verifying its size
 * and SHA-256 before it can be used by the update helper. Supports pause,
 * resume (HTTP Range), cancel, early-EOF retries, and an idle timeout in case
 * the connection silently stalls.
 */
export async function downloadReleaseAsset({
  url,
  dest,
  expectedSha256,
  expectedSize = null,
  fetchImpl = globalThis.fetch,
  onProgress = null,
  control = new UpdateDownloadControl(),
  idleTimeoutMs = 90_000,
  maxRetries = 6,
  allowLocalDownload = false,
} = {}) {
  if (!isAllowedDownloadUrl(url, allowLocalDownload)) throw new Error('The update download link is not allowed.');
  if (!expectedSha256 || !/^[a-f0-9]{64}$/i.test(String(expectedSha256))) {
    throw new Error('This release has no verified update checksum.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Update downloading is not available in this runtime.');

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let hash = crypto.createHash('sha256');
  let handle = null;
  let received = 0;
  let total = Number.isFinite(expectedSize) && expectedSize > 0 ? Number(expectedSize) : null;
  let attempts = 0;

  const report = () => onProgress?.({ received, total });
  const resetIdleTimer = (timerRef, controller) => {
    if (timerRef.value) clearTimeout(timerRef.value);
    timerRef.value = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* ignore abort failure */
      }
    }, idleTimeoutMs);
  };

  try {
    handle = await fs.promises.open(dest, 'w');
    report();

    while (true) {
      if (control.cancelled) throw new UpdateDownloadCancelledError();
      if (control.paused) {
        await control.waitUntilResumed();
        continue;
      }

      const attemptController = new AbortController();
      control.attachAbort(attemptController);
      const timerRef = { value: null };
      let response = null;

      try {
        const headers = {
          Accept: 'application/octet-stream',
          'User-Agent': 'Sytronic-Runner-Update',
        };
        if (received > 0) headers.Range = `bytes=${received}-`;
        resetIdleTimer(timerRef, attemptController);

        response = await fetchImpl(url, {
          method: 'GET',
          signal: attemptController.signal,
          redirect: 'follow',
          headers,
        });
        resetIdleTimer(timerRef, attemptController);

        if (received > 0 && response.status === 200) {
          // The server ignored Range and started over. Truncate our partial
          // file and hash state to match the new full response.
          await handle.truncate(0);
          received = 0;
          hash = crypto.createHash('sha256');
          report();
        }
        if (response.status !== 200 && response.status !== 206) {
          const httpError = new Error(`The update download failed (GitHub returned ${response.status}).`);
          httpError.nonRetryable = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
          throw httpError;
        }
        if (received > 0 && response.status !== 206) {
          throw new Error('The update server did not resume the partial download.');
        }
        if (!response.body) throw new Error('The update download returned an empty response.');

        if (response.status === 206 && !total) {
          const contentRange = response.headers?.get?.('content-range') || '';
          const match = /\/(\d+)$/.exec(contentRange);
          if (match) total = Number(match[1]);
        }
        if (!total) {
          const headerLength = Number(response.headers?.get?.('content-length'));
          if (Number.isFinite(headerLength) && headerLength > 0) total = received + headerLength;
        }
        report();

        for await (const chunk of response.body) {
          if (control.cancelled) throw new UpdateDownloadCancelledError();
          if (control.paused) break;
          const buffer = Buffer.from(chunk);
          await handle.write(buffer, 0, buffer.length, received);
          hash.update(buffer);
          received += buffer.length;
          resetIdleTimer(timerRef, attemptController);
          report();
        }
      } catch (error) {
        if (control.cancelled) throw new UpdateDownloadCancelledError();
        if (control.paused) continue;
        if (error?.nonRetryable) throw error;
        attempts += 1;
        if (attempts > maxRetries) {
          if (error?.name === 'AbortError' || attemptController.signal.aborted) {
            throw new Error('The update download stalled. Try again.');
          }
          if (/size did not match|ended early/i.test(error?.message || '')) {
            throw new Error('The update download ended early: the size did not match the release metadata.');
          }
          if (/download failed \(GitHub returned \d+\)/i.test(error?.message || '')) throw error;
          throw new Error('The update download was interrupted. Try again.');
        }
        await delay(Math.min(500 * attempts, 3000));
        continue;
      } finally {
        if (timerRef.value) clearTimeout(timerRef.value);
        control.detachAbort(attemptController);
      }

      if (control.cancelled) throw new UpdateDownloadCancelledError();
      if (control.paused) continue;
      const targetSize = total || received;
      if (targetSize > received) {
        attempts += 1;
        if (attempts > maxRetries) {
          throw new Error('The update download ended early: the size did not match the release metadata.');
        }
        await delay(Math.min(500 * attempts, 3000));
        continue;
      }
      if (received > targetSize) throw new Error('The update download size did not match the release metadata.');
      break;
    }

    await handle.close();
    handle = null;

    if (Number.isFinite(expectedSize) && expectedSize > 0 && received !== Number(expectedSize)) {
      throw new Error('The update download size did not match the release metadata.');
    }
    const sha256 = hash.digest('hex');
    if (sha256 !== String(expectedSha256).toLowerCase()) {
      throw new Error('The downloaded update failed its SHA-256 check.');
    }
    return { path: dest, size: received, sha256 };
  } catch (error) {
    try {
      if (handle) await handle.close();
    } catch {
      /* ignore close failure */
    }
    fs.rmSync(dest, { force: true });
    throw error;
  }
}

const APPLY_SCRIPT_URL = new URL('./apply-update.ps1', import.meta.url);

/**
 * Copy the PowerShell helper and write a small JSON config for it. The helper
 * waits for this process to exit, replaces the app files (never `data`), and
 * relaunches the application.
 */
export function prepareUpdateInstaller({
  workDir,
  installDir,
  exeName,
  parentPid,
  launchArgs = [],
  zipPath,
  relaunch = true,
}) {
  fs.mkdirSync(workDir, { recursive: true });
  const scriptPath = path.join(workDir, 'apply-update.ps1');
  const configPath = path.join(workDir, 'apply-update.json');
  const logPath = path.join(workDir, 'apply-update.log');
  fs.copyFileSync(APPLY_SCRIPT_URL, scriptPath);
  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        parentPid,
        workDir,
        installDir,
        exeName,
        launchArgs,
        zipPath,
        logPath,
        relaunch,
      },
      null,
      2,
    ),
    'utf8',
  );
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  return {
    scriptPath,
    configPath,
    logPath,
    command: fs.existsSync(powershell) ? powershell : 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ConfigPath', configPath],
  };
}
