import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isAllowedDownloadUrl } from './updates.js';

export { isAllowedDownloadUrl };

/**
 * Download a release zip to disk, reporting progress and verifying its size
 * and SHA-256 before it can be used by the update helper.
 */
export async function downloadReleaseAsset({
  url,
  dest,
  expectedSha256,
  expectedSize = null,
  fetchImpl = globalThis.fetch,
  onProgress = null,
  timeoutMs = 300_000,
} = {}) {
  if (!isAllowedDownloadUrl(url)) throw new Error('The update download link is not allowed.');
  if (!expectedSha256 || !/^[a-f0-9]{64}$/i.test(String(expectedSha256))) {
    throw new Error('This release has no verified update checksum.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Update downloading is not available in this runtime.');

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const hash = crypto.createHash('sha256');
  let received = 0;
  let total = Number.isFinite(expectedSize) && expectedSize > 0 ? Number(expectedSize) : null;
  let response;
  let handle = null;

  try {
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          Accept: 'application/octet-stream',
          'User-Agent': 'Sytronic-Runner-Update',
        },
      });
    } catch (error) {
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        throw new Error('The update download timed out.');
      }
      throw new Error('Could not reach GitHub to download the update.');
    }
    if (!response.ok) throw new Error(`The update download failed (GitHub returned ${response.status}).`);
    if (!response.body) throw new Error('The update download returned an empty response.');
    if (!total) {
      const headerLength = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(headerLength) && headerLength > 0) total = headerLength;
    }

    onProgress?.({ received: 0, total });
    handle = await fs.promises.open(dest, 'w');
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk);
      await handle.write(buffer);
      hash.update(buffer);
      received += buffer.length;
      onProgress?.({ received, total });
    }
    await handle.close();
    handle = null;

    if (controller.signal.aborted) throw new Error('The update download timed out.');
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
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      throw new Error('The update download timed out.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    if (handle) {
      try {
        await handle.close();
      } catch {
        /* ignore close failure */
      }
    }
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
