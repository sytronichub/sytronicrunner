import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

import { downloadReleaseAsset, isAllowedDownloadUrl, prepareUpdateInstaller } from '../electron/core/update-installer.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assetUrl =
  'https://github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/Sytronic-Runner-0.5.0-win-x64.zip';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sytronic-updater-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

test('only release zip download URLs for this repository are allowed', () => {
  assert.equal(isAllowedDownloadUrl(assetUrl), true);
  assert.equal(isAllowedDownloadUrl(assetUrl + '?download=1'), true);
  assert.equal(isAllowedDownloadUrl('http://github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/a.zip'), false);
  assert.equal(isAllowedDownloadUrl('https://github.com/sytronichub/other/releases/download/v0.5.0/a.zip'), false);
  assert.equal(isAllowedDownloadUrl('https://github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/a.exe'), false);
  assert.equal(isAllowedDownloadUrl('https://github.com.evil.test/sytronichub/sytronicrunner/releases/download/v0.5.0/a.zip'), false);
  assert.equal(isAllowedDownloadUrl('https://user:pass@github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/a.zip'), false);
  assert.equal(isAllowedDownloadUrl(null), false);
});

test('update downloads stream to disk with progress and reject a bad checksum', async (t) => {
  const dir = makeTempDir(t);
  const payload = Buffer.from('updated-application-bytes'.repeat(500));
  const digest = sha256(payload);
  const fakeFetch = async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(payload.subarray(0, 600));
        controller.enqueue(payload.subarray(600, 1700));
        controller.enqueue(payload.subarray(1700));
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-length': String(payload.length) } });
  };

  const dest = path.join(dir, 'update.zip');
  const progress = [];
  const result = await downloadReleaseAsset({
    url: assetUrl,
    dest,
    expectedSha256: digest,
    expectedSize: payload.length,
    fetchImpl: fakeFetch,
    onProgress: (item) => progress.push(item),
  });
  assert.equal(result.size, payload.length);
  assert.equal(result.sha256, digest);
  assert.deepEqual(fs.readFileSync(dest), payload);
  assert.ok(progress.length >= 3);
  assert.equal(progress.at(-1).received, payload.length);
  assert.equal(progress.at(-1).total, payload.length);

  const badDest = path.join(dir, 'bad.zip');
  await assert.rejects(
    downloadReleaseAsset({
      url: assetUrl,
      dest: badDest,
      expectedSha256: '0'.repeat(64),
      expectedSize: payload.length,
      fetchImpl: fakeFetch,
    }),
    /SHA-256 check/i,
  );
  assert.equal(fs.existsSync(badDest), false, 'a failed checksum leaves no partial update file');

  const sizeDest = path.join(dir, 'size.zip');
  await assert.rejects(
    downloadReleaseAsset({
      url: assetUrl,
      dest: sizeDest,
      expectedSha256: digest,
      expectedSize: payload.length + 1,
      fetchImpl: fakeFetch,
    }),
    /size did not match/i,
  );
  assert.equal(fs.existsSync(sizeDest), false);

  let called = false;
  await assert.rejects(
    downloadReleaseAsset({
      url: 'https://example.test/update.zip',
      dest: path.join(dir, 'blocked.zip'),
      expectedSha256: digest,
      fetchImpl: async () => {
        called = true;
        return fakeFetch();
      },
    }),
    /not allowed/i,
  );
  assert.equal(called, false);
});

test('the PowerShell update helper replaces app files, preserves data, and can run without relaunch', (t) => {
  const dir = makeTempDir(t);
  const installDir = path.join(dir, 'Installed App');
  const workDir = path.join(dir, 'work');
  fs.mkdirSync(path.join(installDir, 'resources'), { recursive: true });
  fs.mkdirSync(path.join(installDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(installDir, 'Sytronic Runner.exe'), 'OLD EXE');
  fs.writeFileSync(path.join(installDir, 'resources', 'app.asar'), 'OLD ASAR');
  fs.writeFileSync(path.join(installDir, 'old-only.txt'), 'old file');
  fs.writeFileSync(path.join(installDir, 'data', 'workspace.json'), '{"keep":true}');

  const zipPath = path.join(dir, 'Sytronic-Runner-0.5.0-win-x64.zip');
  fs.writeFileSync(
    zipPath,
    zipSync({
      'Sytronic Runner.exe': strToU8('NEW EXE'),
      'resources/app.asar': strToU8('NEW ASAR'),
      'locales/en-US.pak': strToU8('NEW LOCALE'),
    }),
  );
  const installer = prepareUpdateInstaller({
    workDir,
    installDir,
    exeName: 'Sytronic Runner.exe',
    parentPid: 0,
    launchArgs: ['--fixture'],
    zipPath,
    relaunch: false,
  });
  const run = spawnSync(installer.command, installer.args, { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.status, 0, `${run.stderr}\n${run.stdout}\n${fs.readFileSync(installer.logPath, 'utf8')}`);
  assert.equal(fs.readFileSync(path.join(installDir, 'Sytronic Runner.exe'), 'utf8'), 'NEW EXE');
  assert.equal(fs.readFileSync(path.join(installDir, 'resources', 'app.asar'), 'utf8'), 'NEW ASAR');
  assert.equal(fs.readFileSync(path.join(installDir, 'locales', 'en-US.pak'), 'utf8'), 'NEW LOCALE');
  assert.equal(fs.readFileSync(path.join(installDir, 'data', 'workspace.json'), 'utf8'), '{"keep":true}');
  assert.match(fs.readFileSync(installer.logPath, 'utf8'), /Relaunch skipped/);
});

test('the update helper refuses a package without application files and leaves the install intact', (t) => {
  const dir = makeTempDir(t);
  const installDir = path.join(dir, 'Installed App');
  const workDir = path.join(dir, 'work');
  fs.mkdirSync(installDir, { recursive: true });
  fs.writeFileSync(path.join(installDir, 'Sytronic Runner.exe'), 'OLD EXE');
  fs.writeFileSync(path.join(installDir, 'data.txt'), 'keep me');
  const zipPath = path.join(dir, 'broken.zip');
  fs.writeFileSync(zipPath, zipSync({ 'readme.txt': strToU8('not an app') }));
  const installer = prepareUpdateInstaller({
    workDir,
    installDir,
    exeName: 'Sytronic Runner.exe',
    parentPid: 0,
    launchArgs: [],
    zipPath,
    relaunch: false,
  });
  const run = spawnSync(installer.command, installer.args, { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.status, 1);
  assert.equal(fs.readFileSync(path.join(installDir, 'Sytronic Runner.exe'), 'utf8'), 'OLD EXE');
  assert.equal(fs.readFileSync(path.join(installDir, 'data.txt'), 'utf8'), 'keep me');
  assert.match(fs.readFileSync(installer.logPath, 'utf8'), /missing its application files/);
});
