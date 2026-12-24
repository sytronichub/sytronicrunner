export const UPDATE_REPO = 'sytronichub/sytronicrunner';
export const UPDATE_PAGE_URL = `https://github.com/${UPDATE_REPO}/releases`;
export const UPDATE_API_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;

function versionParts(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i.exec(String(value || '').trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function normalizeVersion(value) {
  const match = /^v?(\d+\.\d+\.\d+)(?:[-+].*)?$/i.exec(String(value || '').trim());
  return match ? match[1] : null;
}

export function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  if (!a || !b) throw new Error('Could not compare update versions.');
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

export function isAllowedReleaseUrl(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port) return false;
  if (url.username || url.password) return false;
  return url.pathname === `/${UPDATE_REPO}/releases` || url.pathname.startsWith(`/${UPDATE_REPO}/releases/`);
}

function releaseErrorMessage(status, data) {
  if (status === 404) return 'No releases have been published yet.';
  if (status === 403 || status === 429) {
    if (String(data?.message || '').toLowerCase().includes('rate limit')) {
      return 'GitHub rate limit reached. Try again later.';
    }
  }
  return `GitHub returned an error (${status}).`;
}

/**
 * Check the latest public GitHub release. This function only reads release
 * metadata; it never downloads or runs an installer.
 */
export async function checkForUpdates({
  currentVersion,
  feedUrl = UPDATE_API_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 12_000,
} = {}) {
  const current = normalizeVersion(currentVersion);
  if (!current) throw new Error('The current app version is not valid.');
  if (typeof fetchImpl !== 'function') throw new Error('Update checking is not available in this runtime.');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(feedUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Sytronic-Runner/${current}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Cache-Control': 'no-cache',
      },
    });
  } catch (error) {
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      throw new Error('GitHub took too long to respond. Try again later.');
    }
    throw new Error('Could not reach GitHub. Check your internet connection.');
  } finally {
    clearTimeout(timeout);
  }

  let release = null;
  try {
    release = await response.json();
  } catch {
    release = null;
  }
  if (!response.ok) throw new Error(releaseErrorMessage(response.status, release));
  if (!release || release.draft || release.prerelease) throw new Error('No stable GitHub release was found.');

  const latest = normalizeVersion(release.tag_name || release.name);
  if (!latest) throw new Error('The latest GitHub release does not have a valid version.');
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const preferredAsset =
    assets.find((asset) => typeof asset?.name === 'string' && /\.zip$/i.test(asset.name) && /sytronic/i.test(asset.name)) ||
    assets[0] ||
    null;
  const available = compareVersions(latest, current) > 0;

  return {
    currentVersion: current,
    latestVersion: latest,
    tagName: String(release.tag_name || `v${latest}`),
    releaseName: String(release.name || release.tag_name || `v${latest}`),
    htmlUrl: String(release.html_url || UPDATE_PAGE_URL),
    downloadUrl: preferredAsset?.browser_download_url ? String(preferredAsset.browser_download_url) : null,
    publishedAt: release.published_at || null,
    available,
  };
}
