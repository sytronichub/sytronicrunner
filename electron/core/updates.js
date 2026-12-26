export const UPDATE_REPO = 'sytronichub/sytronicrunner';
export const UPDATE_PAGE_URL = `https://github.com/${UPDATE_REPO}/releases`;
export const UPDATE_API_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const UPDATE_ATOM_URL = `https://github.com/${UPDATE_REPO}/releases.atom`;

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

export function isAllowedDownloadUrl(value, allowLocalDownload = false) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    return false;
  }
  if (allowLocalDownload) {
    const localProtocol = url.protocol === 'http:' || url.protocol === 'https:';
    const localHost = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
    if (localProtocol && localHost && !url.username && !url.password && /\.zip$/i.test(url.pathname)) return true;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port) return false;
  if (url.username || url.password) return false;
  if (!url.pathname.startsWith(`/${UPDATE_REPO}/releases/download/`)) return false;
  return /\.zip$/i.test(url.pathname);
}

export function sha256FromReleaseNotes(body) {
  const match = /SHA-?256\s*[:：]\s*([a-f0-9]{64})/i.exec(String(body || ''));
  return match ? match[1].toLowerCase() : null;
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

function decodeXml(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function stripTags(value) {
  return decodeXml(String(value || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse the first (newest) entry of GitHub's public Releases Atom feed. */
export function parseAtomRelease(xml) {
  const entry = /<entry\b[^>]*>([\s\S]*?)<\/entry>/i.exec(String(xml || ''));
  if (!entry) throw new Error('No releases have been published yet.');
  const body = entry[1];
  const linkTag = /<link\b[^>]*\brel=["']alternate["'][^>]*>/i.exec(body);
  const href = linkTag ? /\bhref=["']([^"']+)["']/i.exec(linkTag[0]) : null;
  const htmlUrl = decodeXml(href?.[1] || '');
  const tag = /\/releases\/tag\/([^/?#]+)/i.exec(htmlUrl);
  if (!tag) throw new Error('The latest GitHub release does not have a valid link.');
  const tagName = decodeURIComponent(tag[1]);
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  const updated = /<updated\b[^>]*>([^<]+)<\/updated>/i.exec(body);
  const content = /<content\b[^>]*>([\s\S]*?)<\/content>/i.exec(body);
  const version = normalizeVersion(tagName);
  if (!version) throw new Error('The latest GitHub release does not have a valid version.');
  return {
    tag_name: tagName,
    name: stripTags(title?.[1] || tagName),
    html_url: htmlUrl,
    published_at: updated?.[1]?.trim() || null,
    assets: [],
    body: content ? stripTags(content[1]) : '',
  };
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      throw new Error('GitHub took too long to respond. Try again later.');
    }
    throw new Error('Could not reach GitHub. Check your internet connection.');
  } finally {
    clearTimeout(timeout);
  }
}

function resultFromRelease(release, currentVersion, { allowLocalDownload = false } = {}) {
  const latest = normalizeVersion(release.tag_name || release.name);
  if (!latest) throw new Error('The latest GitHub release does not have a valid version.');
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const preferredAsset =
    assets.find((asset) => typeof asset?.name === 'string' && /\.zip$/i.test(asset.name) && /sytronic/i.test(asset.name)) ||
    assets[0] ||
    null;
  const derivedAssetName = `Sytronic-Runner-${latest}-win-x64.zip`;
  const tagName = String(release.tag_name || `v${latest}`);
  const assetName = preferredAsset?.name ? String(preferredAsset.name) : derivedAssetName;
  const downloadUrl = preferredAsset?.browser_download_url
    ? String(preferredAsset.browser_download_url)
    : `https://github.com/${UPDATE_REPO}/releases/download/${encodeURIComponent(tagName)}/${derivedAssetName}`;
  if (!isAllowedDownloadUrl(downloadUrl, allowLocalDownload)) throw new Error('The release asset link is not allowed.');
  const sha256 = sha256FromReleaseNotes(release.body);
  const htmlUrl = String(release.html_url || UPDATE_PAGE_URL);
  if (!isAllowedReleaseUrl(htmlUrl)) throw new Error('The release feed returned an unexpected link.');
  return {
    currentVersion,
    latestVersion: latest,
    tagName,
    releaseName: String(release.name || tagName),
    htmlUrl,
    downloadUrl,
    assetName,
    assetSize: Number.isFinite(preferredAsset?.size) ? Number(preferredAsset.size) : null,
    sha256,
    installable: Boolean(downloadUrl && sha256),
    publishedAt: release.published_at || null,
    releaseNotes: String(release.body || '').trim(),
    available: compareVersions(latest, currentVersion) > 0,
  };
}

async function checkApiRelease({ currentVersion, feedUrl, fetchImpl, timeoutMs, allowLocalDownload }) {
  const response = await fetchWithTimeout(
    fetchImpl,
    feedUrl,
    {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Sytronic-Runner/${currentVersion}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Cache-Control': 'no-cache',
      },
    },
    timeoutMs,
  );
  let release = null;
  try {
    release = await response.json();
  } catch {
    release = null;
  }
  if (!response.ok) throw new Error(releaseErrorMessage(response.status, release));
  if (!release || release.draft || release.prerelease) throw new Error('No stable GitHub release was found.');
  return resultFromRelease(release, currentVersion, { allowLocalDownload });
}

async function checkAtomRelease({ currentVersion, feedUrl, fetchImpl, timeoutMs, allowLocalDownload }) {
  const response = await fetchWithTimeout(
    fetchImpl,
    feedUrl,
    {
      method: 'GET',
      headers: {
        Accept: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
        'User-Agent': `Sytronic-Runner/${currentVersion}`,
        'Cache-Control': 'no-cache',
      },
    },
    timeoutMs,
  );
  if (!response.ok) throw new Error(releaseErrorMessage(response.status, null));
  const xml = await response.text();
  return resultFromRelease(parseAtomRelease(xml), currentVersion, { allowLocalDownload });
}

/**
 * Check the latest public GitHub release. This function only reads release
 * metadata; it never downloads or runs an installer. GitHub's API has a low
 * unauthenticated rate limit, so a rate-limited or failed API request falls
 * back to the public Releases Atom feed.
 */
export async function checkForUpdates({
  currentVersion,
  feedUrl = UPDATE_API_URL,
  fallbackFeedUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = 12_000,
  allowLocalDownload = false,
} = {}) {
  const current = normalizeVersion(currentVersion);
  if (!current) throw new Error('The current app version is not valid.');
  if (typeof fetchImpl !== 'function') throw new Error('Update checking is not available in this runtime.');
  const fallbackUrl =
    fallbackFeedUrl !== undefined ? fallbackFeedUrl : feedUrl === UPDATE_API_URL ? UPDATE_ATOM_URL : null;

  let primaryError;
  try {
    return await checkApiRelease({ currentVersion: current, feedUrl, fetchImpl, timeoutMs, allowLocalDownload });
  } catch (error) {
    primaryError = error;
  }
  if (!fallbackUrl) throw primaryError;

  try {
    return await checkAtomRelease({
      currentVersion: current,
      feedUrl: fallbackUrl,
      fetchImpl,
      timeoutMs,
      allowLocalDownload,
    });
  } catch (fallbackError) {
    // The API error is usually the more specific one (for example a rate-limit
    // message), so keep it when both public endpoints are unavailable.
    const fallbackIsNoRelease = /No releases have been published yet/i.test(fallbackError?.message || '');
    if (fallbackIsNoRelease && /rate limit|timed out|reach GitHub/i.test(primaryError?.message || '')) {
      throw fallbackError;
    }
    throw primaryError;
  }
}
