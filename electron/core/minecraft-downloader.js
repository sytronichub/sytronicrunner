import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const MINECRAFT_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const ASSET_OBJECT_BASE = 'https://resources.download.minecraft.net/';
const DEFAULT_LIBRARY_BASE = 'https://libraries.minecraft.net/';

function isAllowedMinecraftUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || ''));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname;
  return (
    host === 'piston-meta.mojang.com' ||
    host === 'piston-data.mojang.com' ||
    host === 'launchermeta.mojang.com' ||
    host === 'launcher.mojang.com' ||
    host === 'libraries.minecraft.net' ||
    host === 'resources.download.minecraft.net'
  );
}

function sha1Of(bytes) {
  return crypto.createHash('sha1').update(bytes).digest('hex');
}

async function fetchBytes(fetchImpl, rawUrl, { timeoutMs = 120_000, retries = 2 } = {}) {
  if (!isAllowedMinecraftUrl(rawUrl)) throw new Error('Minecraft download URL is not allowed.');
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(rawUrl, {
        headers: { 'User-Agent': 'Sytronic-Runner/0.6.1', Accept: '*/*' },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`Minecraft download failed (${response.status}): ${rawUrl}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  if (lastError?.message?.includes(rawUrl)) throw lastError;
  throw new Error(`${lastError?.message || 'Minecraft download failed'}: ${rawUrl}`);
}

async function fetchJson(fetchImpl, url) {
  const bytes = await fetchBytes(fetchImpl, url, { timeoutMs: 60_000 });
  return JSON.parse(bytes.toString('utf8'));
}

async function writeFileVerified({ fetchImpl, url, dest, sha1 = '', size = null, label = '' }) {
  if (dest && fs.existsSync(dest)) {
    try {
      const stat = fs.statSync(dest);
      if ((size === null || stat.size === size) && (!sha1 || sha1Of(fs.readFileSync(dest)) === sha1)) {
        return { skipped: true };
      }
    } catch {
      /* redownload */
    }
  }
  if (!url) throw new Error(`Minecraft download is missing a URL for ${label || path.basename(dest || 'file')}.`);
  const bytes = await fetchBytes(fetchImpl, url, { timeoutMs: 180_000 });
  if (sha1 && sha1Of(bytes) !== sha1) throw new Error(`Minecraft download checksum mismatch: ${label || path.basename(dest)}`);
  if (size !== null && bytes.length !== size) throw new Error(`Minecraft download size mismatch: ${label || path.basename(dest)}`);
  if (dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const temporary = `${dest}.sytronic-download`;
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, dest);
  }
  return { skipped: false, bytes };
}

function mavenPath(name) {
  const parts = String(name || '').split(':');
  if (parts.length < 3) return null;
  const [group, artifact, version] = parts;
  const extension = parts.length >= 5 ? parts[4] : 'jar';
  const classifier = parts.length >= 4 ? parts[3] : '';
  return path.join(
    ...group.split('.'),
    artifact,
    version,
    `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${extension}`,
  );
}

function nativeClassifier(library) {
  const osName = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
  const template = library.natives?.[osName];
  if (!template) return null;
  return String(template).replace('${arch}', process.arch === 'ia32' ? '32' : '64');
}

export async function fetchMinecraftManifest({ fetchImpl = globalThis.fetch } = {}) {
  const manifest = await fetchJson(fetchImpl, MINECRAFT_MANIFEST_URL);
  if (!manifest || !Array.isArray(manifest.versions)) throw new Error('Minecraft version manifest could not be read.');
  return {
    latest: manifest.latest || {},
    versions: manifest.versions
      .filter((entry) => entry && entry.id && entry.url)
      .map((entry) => ({
        id: String(entry.id),
        type: String(entry.type || 'release'),
        url: String(entry.url),
        time: entry.time || null,
        releaseTime: entry.releaseTime || null,
      })),
  };
}

async function runPool(items, concurrency, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, concurrency), Math.max(1, items.length)) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

/**
 * Download and install one vanilla Minecraft: Java Edition version from
 * Mojang's public metadata: client jar, libraries, native classifiers, asset
 * index, and asset objects. Existing files with matching hashes are reused.
 */
export async function downloadMinecraftVersion({
  versionId,
  gameDir,
  fetchImpl = globalThis.fetch,
  onProgress = null,
  concurrency = 8,
} = {}) {
  if (!versionId) throw new Error('Choose a Minecraft version to download.');
  const root = path.resolve(String(gameDir || ''));
  if (!gameDir || !path.isAbsolute(String(gameDir))) throw new Error('Choose a Minecraft download folder first.');
  fs.mkdirSync(root, { recursive: true });

  const report = (phase, current, total, label = '') => onProgress?.({ phase, current, total, label });
  report('manifest', 0, 1);
  const manifest = await fetchMinecraftManifest({ fetchImpl });
  const entry = manifest.versions.find((version) => version.id === versionId);
  if (!entry) throw new Error(`Minecraft version "${versionId}" was not found in Mojang's version list.`);
  const version = await fetchJson(fetchImpl, entry.url);
  if (!version || version.id !== versionId) throw new Error('Minecraft version metadata could not be read.');

  const versionDir = path.join(root, 'versions', versionId);
  fs.mkdirSync(versionDir, { recursive: true });

  report('client', 0, 1);
  const client = version.downloads?.client;
  if (!client?.url) throw new Error('This Minecraft version has no client download.');
  await writeFileVerified({
    fetchImpl,
    url: client.url,
    dest: path.join(versionDir, `${versionId}.jar`),
    sha1: client.sha1 || '',
    size: Number.isFinite(client.size) ? client.size : null,
    label: `${versionId}.jar`,
  });
  report('client', 1, 1);

  const libraryFiles = [];
  const seen = new Set();
  const addLibrary = (relative, url, sha1 = '', size = null) => {
    if (!relative) return;
    const normalized = String(relative).replace(/\//g, path.sep);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    libraryFiles.push({
      dest: path.join(root, 'libraries', normalized),
      url,
      sha1: sha1 || '',
      size: Number.isFinite(size) ? size : null,
    });
  };
  for (const library of version.libraries || []) {
    const base = library.downloads?.artifact;
    if (base?.path) {
      addLibrary(base.path, base.url, base.sha1 || '', Number.isFinite(base.size) ? base.size : null);
    } else if (!library.downloads?.classifiers) {
      const relative = mavenPath(library.name);
      if (relative) addLibrary(relative, `${String(library.url || DEFAULT_LIBRARY_BASE).replace(/\/?$/, '/')}${relative.split(path.sep).join('/')}`);
    }
    const classifier = nativeClassifier(library);
    if (classifier) {
      const native = library.downloads?.classifiers?.[classifier];
      if (native?.path) {
        addLibrary(native.path, native.url, native.sha1 || '', Number.isFinite(native.size) ? native.size : null);
      } else if (!library.downloads) {
        const relative = mavenPath(`${String(library.name || '').split(':').slice(0, 3).join(':')}:${classifier}`);
        if (relative) addLibrary(relative, `${String(library.url || DEFAULT_LIBRARY_BASE).replace(/\/?$/, '/')}${relative.split(path.sep).join('/')}`);
      }
    }
  }
  let completedLibraries = 0;
  report('libraries', 0, libraryFiles.length);
  await runPool(libraryFiles, concurrency, async (file) => {
    await writeFileVerified({ fetchImpl, ...file, label: path.basename(file.dest) });
    completedLibraries += 1;
    report('libraries', completedLibraries, libraryFiles.length);
  });

  let assetIndexId = version.assets || version.assetIndex?.id || 'legacy';
  let objects = {};
  if (version.assetIndex?.url) {
    report('assets', 0, 1);
    const indexPath = path.join(root, 'assets', 'indexes', `${version.assetIndex.id}.json`);
    const indexBytes = await (async () => {
      const existing = fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : null;
      if (existing && (!version.assetIndex.sha1 || sha1Of(existing) === version.assetIndex.sha1)) return existing;
      const bytes = await fetchBytes(fetchImpl, version.assetIndex.url, { timeoutMs: 120_000 });
      if (version.assetIndex.sha1 && sha1Of(bytes) !== version.assetIndex.sha1) throw new Error('Minecraft asset index checksum mismatch.');
      fs.mkdirSync(path.dirname(indexPath), { recursive: true });
      fs.writeFileSync(indexPath, bytes);
      return bytes;
    })();
    const index = JSON.parse(indexBytes.toString('utf8'));
    assetIndexId = version.assetIndex.id;
    objects = index.objects && typeof index.objects === 'object' ? index.objects : {};
  }

  const assetEntries = Object.entries(objects).map(([name, object]) => ({
    name,
    hash: String(object?.hash || ''),
    size: Number.isFinite(object?.size) ? object.size : null,
  })).filter((item) => /^[0-9a-f]{40}$/i.test(item.hash));
  const uniqueAssets = [...new Map(assetEntries.map((item) => [item.hash, item])).values()];
  let completedAssets = 0;
  report('assets', 0, uniqueAssets.length);
  await runPool(uniqueAssets, concurrency, async (asset) => {
    const prefix = asset.hash.slice(0, 2);
    await writeFileVerified({
      fetchImpl,
      url: `${ASSET_OBJECT_BASE}${prefix}/${asset.hash}`,
      dest: path.join(root, 'assets', 'objects', prefix, asset.hash),
      sha1: asset.hash,
      size: asset.size,
      label: `asset ${asset.name}`,
    });
    completedAssets += 1;
    report('assets', completedAssets, uniqueAssets.length);
  });

  fs.writeFileSync(path.join(versionDir, `${versionId}.json`), JSON.stringify(version, null, 2), 'utf8');
  report('done', 1, 1);
  return { versionId, gameDir: root, assetsIndex: assetIndexId, libraries: libraryFiles.length, assets: uniqueAssets.length };
}

export const minecraftDownloadInternals = { isAllowedMinecraftUrl, sha1Of };
