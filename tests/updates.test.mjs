import test from 'node:test';
import assert from 'node:assert/strict';

import {
  UPDATE_API_URL,
  checkForUpdates,
  compareVersions,
  isAllowedReleaseUrl,
  normalizeVersion,
} from '../electron/core/updates.js';

function jsonResponse(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

test('versions compare numerically, not lexicographically', () => {
  assert.equal(normalizeVersion('v0.4.1'), '0.4.1');
  assert.equal(normalizeVersion('0.10.0-beta.1'), '0.10.0');
  assert.equal(normalizeVersion('not-a-version'), null);
  assert.equal(compareVersions('0.4.1', 'v0.4.1'), 0);
  assert.equal(compareVersions('v0.4.1', '0.4.0'), 1);
  assert.equal(compareVersions('0.9.9', '0.10.0'), -1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.throws(() => compareVersions('latest', '0.4.1'), /compare/i);
});

test('a newer GitHub release is reported with its release page and zip asset', async () => {
  let seenUrl = null;
  let seenHeaders = null;
  const result = await checkForUpdates({
    currentVersion: '0.4.1',
    fetchImpl: async (url, options) => {
      seenUrl = url;
      seenHeaders = options.headers;
      return jsonResponse(200, {
        tag_name: 'v0.5.0',
        name: 'Sytronic Runner 0.5.0',
        html_url: 'https://github.com/sytronichub/sytronicrunner/releases/tag/v0.5.0',
        published_at: '2026-12-25T00:00:00Z',
        assets: [
          { name: 'checksums.txt', browser_download_url: 'https://github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/checksums.txt' },
          {
            name: 'Sytronic-Runner-0.5.0-win-x64.zip',
            browser_download_url: 'https://github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/Sytronic-Runner-0.5.0-win-x64.zip',
          },
        ],
      });
    },
  });
  assert.equal(seenUrl, UPDATE_API_URL);
  assert.equal(seenUrl, 'https://api.github.com/repos/sytronichub/sytronicrunner/releases/latest');
  assert.equal(seenHeaders.Accept, 'application/vnd.github+json');
  assert.equal(seenHeaders['User-Agent'], 'Sytronic-Runner/0.4.1');
  assert.equal(result.available, true);
  assert.equal(result.currentVersion, '0.4.1');
  assert.equal(result.latestVersion, '0.5.0');
  assert.equal(result.tagName, 'v0.5.0');
  assert.equal(result.releaseName, 'Sytronic Runner 0.5.0');
  assert.match(result.downloadUrl, /Sytronic-Runner-0\.5\.0-win-x64\.zip$/);
  assert.match(result.htmlUrl, /\/releases\/tag\/v0\.5\.0$/);
  assert.equal(result.publishedAt, '2026-12-25T00:00:00Z');
});

test('the current version and older releases are up to date', async () => {
  const same = await checkForUpdates({
    currentVersion: '0.4.1',
    fetchImpl: async () =>
      jsonResponse(200, { tag_name: 'v0.4.1', html_url: 'https://github.com/sytronichub/sytronicrunner/releases/tag/v0.4.1' }),
  });
  assert.equal(same.available, false);
  assert.equal(same.latestVersion, '0.4.1');
  const older = await checkForUpdates({
    currentVersion: '0.4.1',
    fetchImpl: async () =>
      jsonResponse(200, { tag_name: 'v0.4.0', html_url: 'https://github.com/sytronichub/sytronicrunner/releases/tag/v0.4.0' }),
  });
  assert.equal(older.available, false);
  assert.equal(older.latestVersion, '0.4.0');
  assert.equal(older.downloadUrl, null);
});

test('update check errors are readable and never return an unverified result', async () => {
  await assert.rejects(
    checkForUpdates({ currentVersion: '0.4.1', fetchImpl: async () => jsonResponse(404, { message: 'Not Found' }) }),
    /No releases have been published yet/,
  );
  await assert.rejects(
    checkForUpdates({
      currentVersion: '0.4.1',
      fetchImpl: async () => jsonResponse(403, { message: 'API rate limit exceeded' }),
    }),
    /GitHub rate limit reached/,
  );
  await assert.rejects(
    checkForUpdates({
      currentVersion: '0.4.1',
      fetchImpl: async () => {
        throw new TypeError('network down');
      },
    }),
    /Could not reach GitHub/,
  );
  await assert.rejects(
    checkForUpdates({ currentVersion: '0.4.1', fetchImpl: async () => jsonResponse(200, { tag_name: 'nightly' }) }),
    /valid version/i,
  );
  await assert.rejects(
    checkForUpdates({ currentVersion: '0.4.1', fetchImpl: async () => jsonResponse(200, { tag_name: 'v1.0.0', draft: true }) }),
    /stable GitHub release/i,
  );
  await assert.rejects(
    checkForUpdates({ currentVersion: 'not-a-version', fetchImpl: async () => jsonResponse(200, {}) }),
    /not valid/i,
  );
});

test('only GitHub release URLs for this repository can be opened externally', () => {
  assert.equal(isAllowedReleaseUrl('https://github.com/sytronichub/sytronicrunner/releases'), true);
  assert.equal(isAllowedReleaseUrl('https://github.com/sytronichub/sytronicrunner/releases/tag/v0.4.1'), true);
  assert.equal(isAllowedReleaseUrl('https://github.com/sytronichub/other/releases/tag/v0.4.1'), false);
  assert.equal(isAllowedReleaseUrl('https://github.com/sytronichub/sytronicrunner/releases/../../other/repo'), false);
  assert.equal(isAllowedReleaseUrl('http://github.com/sytronichub/sytronicrunner/releases/tag/v0.4.1'), false);
  assert.equal(isAllowedReleaseUrl('https://github.com.evil.test/sytronichub/sytronicrunner/releases'), false);
  assert.equal(isAllowedReleaseUrl('https://user:pass@github.com/sytronichub/sytronicrunner/releases'), false);
  assert.equal(isAllowedReleaseUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedReleaseUrl(null), false);
});
