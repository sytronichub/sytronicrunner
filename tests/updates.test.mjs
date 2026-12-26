import test from 'node:test';
import assert from 'node:assert/strict';

import {
  UPDATE_API_URL,
  UPDATE_ATOM_URL,
  checkForUpdates,
  compareVersions,
  isAllowedReleaseUrl,
  normalizeVersion,
  parseAtomRelease,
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
        body: `SHA-256: ${'b'.repeat(64)}`,
        assets: [
          { name: 'checksums.txt', browser_download_url: 'https://github.com/sytronichub/sytronicrunner/releases/download/v0.5.0/checksums.txt' },
          {
            name: 'Sytronic-Runner-0.5.0-win-x64.zip',
            size: 123456,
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
  assert.equal(result.assetName, 'Sytronic-Runner-0.5.0-win-x64.zip');
  assert.equal(result.assetSize, 123456);
  assert.equal(result.sha256, 'b'.repeat(64));
  assert.equal(result.installable, true);
  assert.equal(result.releaseNotes, `SHA-256: ${'b'.repeat(64)}`);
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
  assert.match(older.downloadUrl, /\/releases\/download\/v0\.4\.0\/Sytronic-Runner-0\.4\.0-win-x64\.zip$/);
  assert.equal(older.installable, false, 'a release without a SHA-256 note is not installed automatically');
});

test('a rate-limited GitHub API falls back to the public Releases Atom feed', async () => {
  const atom = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <title>Release notes from sytronicrunner</title>
      <entry>
        <id>tag:github.com,2008:Repository/1510094026/v0.6.0</id>
        <updated>2026-12-26T10:11:12Z</updated>
        <link rel="alternate" type="text/html" href="https://github.com/sytronichub/sytronicrunner/releases/tag/v0.6.0"/>
        <title>Sytronic Runner 0.6.0</title>
        <content type="html">&lt;p&gt;Notes&lt;/p&gt;&lt;p&gt;SHA-256: ${'c'.repeat(64)}&lt;/p&gt;</content>
      </entry>
    </feed>`;
  const urls = [];
  const result = await checkForUpdates({
    currentVersion: '0.4.1',
    fetchImpl: async (url) => {
      urls.push(url);
      if (url === UPDATE_API_URL) return jsonResponse(403, { message: 'API rate limit exceeded' });
      if (url === UPDATE_ATOM_URL) {
        return { ok: true, status: 200, text: async () => atom };
      }
      throw new Error('unexpected URL ' + url);
    },
  });
  assert.deepEqual(urls, [UPDATE_API_URL, UPDATE_ATOM_URL]);
  assert.equal(result.available, true);
  assert.equal(result.latestVersion, '0.6.0');
  assert.equal(result.tagName, 'v0.6.0');
  assert.equal(result.releaseName, 'Sytronic Runner 0.6.0');
  assert.equal(result.htmlUrl, 'https://github.com/sytronichub/sytronicrunner/releases/tag/v0.6.0');
  assert.equal(result.publishedAt, '2026-12-26T10:11:12Z');
  assert.equal(
    result.downloadUrl,
    'https://github.com/sytronichub/sytronicrunner/releases/download/v0.6.0/Sytronic-Runner-0.6.0-win-x64.zip',
  );
  assert.equal(result.assetName, 'Sytronic-Runner-0.6.0-win-x64.zip');
  assert.equal(result.sha256, 'c'.repeat(64));
  assert.equal(result.installable, true, 'the Atom release notes carry the checksum needed for in-app install');
  assert.match(result.releaseNotes, /Notes/);
  assert.match(result.releaseNotes, /SHA-256:/);

  const parsed = parseAtomRelease(atom);
  assert.equal(parsed.tag_name, 'v0.6.0');
  assert.equal(parsed.name, 'Sytronic Runner 0.6.0');
  assert.throws(() => parseAtomRelease('<feed></feed>'), /No releases have been published yet/);
  assert.throws(
    () => parseAtomRelease(atom.replaceAll('/v0.6.0', '/nightly')),
    /valid version/i,
  );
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
