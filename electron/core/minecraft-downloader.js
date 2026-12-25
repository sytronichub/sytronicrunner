import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { findJavaExecutable, listMinecraftVersions } from './minecraft.js';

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
    host === 'resources.download.minecraft.net' ||
    host === 'maven.fabricmc.net' ||
    host === 'meta.fabricmc.net' ||
    host === 'maven.quiltmc.org' ||
    host === 'meta.quiltmc.org' ||
    host === 'maven.minecraftforge.net' ||
    host === 'files.minecraftforge.net' ||
    host === 'maven.neoforged.net'
    || host === 'api.adoptium.net'
    || host === 'github.com'
    || host === 'api.github.com'
    || host.endsWith('.githubusercontent.com')
    || host === 'aka.ms'
    || host === 'download.visualstudio.microsoft.com'
    || host === 'download.microsoft.com'
    || host === 'neoforged.forgecdn.net'
    || host === 'bmclapi2.bangbang93.com'
  );
}

export function mapMinecraftDownloadUrl(rawUrl, source = 'official') {
  if (source !== 'bmclapi') return String(rawUrl || '');
  try {
    const url = new URL(String(rawUrl));
    if (['piston-meta.mojang.com', 'piston-data.mojang.com', 'launchermeta.mojang.com', 'launcher.mojang.com'].includes(url.hostname)) {
      url.hostname = 'bmclapi2.bangbang93.com';
    } else if (url.hostname === 'libraries.minecraft.net') {
      url.hostname = 'bmclapi2.bangbang93.com';
      url.pathname = `/maven${url.pathname}`;
    } else if (url.hostname === 'resources.download.minecraft.net') {
      url.hostname = 'bmclapi2.bangbang93.com';
      url.pathname = `/assets${url.pathname}`;
    }
    return url.toString();
  } catch {
    return String(rawUrl || '');
  }
}

function sha1Of(bytes) {
  return crypto.createHash('sha1').update(bytes).digest('hex');
}

async function fetchBytes(fetchImpl, rawUrl, { timeoutMs = 120_000, retries = 2, signal = null, onBytes = null } = {}) {
  if (!isAllowedMinecraftUrl(rawUrl)) throw new Error('Minecraft download URL is not allowed.');
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const requestSignal = signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      const response = await fetchImpl(rawUrl, {
        headers: { 'User-Agent': 'Sytronic-Runner/0.6.16', Accept: '*/*' },
        redirect: 'follow',
        signal: requestSignal,
      });
      if (!response.ok) throw new Error(`Minecraft download failed (${response.status}): ${rawUrl}`);
      if (typeof onBytes === 'function' && response.body?.getReader) {
        const reader = response.body.getReader();
        const chunks = [];
        let length = Number(response.headers?.get?.('content-length')) || 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          chunks.push(chunk);
          onBytes(chunk.length, length);
          length = length || 0;
        }
        return Buffer.concat(chunks);
      }
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (signal?.aborted) break;
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  if (signal?.aborted) throw new Error('Minecraft download cancelled.');
  if (lastError?.message?.includes(rawUrl)) throw lastError;
  throw new Error(`${lastError?.message || 'Minecraft download failed'}: ${rawUrl}`);
}

async function fetchJson(fetchImpl, url, { signal = null, timeoutMs = 60_000, retries = 2 } = {}) {
  const bytes = await fetchBytes(fetchImpl, url, { timeoutMs, retries, signal });
  return JSON.parse(bytes.toString('utf8'));
}

async function writeFileVerified({ fetchImpl, url, dest, sha1 = '', size = null, label = '', signal = null, source = 'official', onBytes = null }) {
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
  const bytes = await fetchBytes(fetchImpl, mapMinecraftDownloadUrl(url, source), { timeoutMs: 180_000, signal, onBytes });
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

export async function fetchMinecraftManifest({ fetchImpl = globalThis.fetch, source = 'official' } = {}) {
  const manifestUrl = source === 'bmclapi'
    ? 'https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json'
    : MINECRAFT_MANIFEST_URL;
  const manifest = await fetchJson(fetchImpl, manifestUrl);
  if (!manifest || !Array.isArray(manifest.versions)) throw new Error('Minecraft version manifest could not be read.');
  return {
    latest: manifest.latest || {},
    versions: manifest.versions
      .filter((entry) => entry && entry.id && entry.url)
      .map((entry) => ({
        id: String(entry.id),
        type: String(entry.type || 'release'),
        url: mapMinecraftDownloadUrl(String(entry.url), source),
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
  source = 'official',
  signal = null,
} = {}) {
  if (!versionId) throw new Error('Choose a Minecraft version to download.');
  const root = path.resolve(String(gameDir || ''));
  if (!gameDir || !path.isAbsolute(String(gameDir))) throw new Error('Choose a Minecraft download folder first.');
  fs.mkdirSync(root, { recursive: true });

  const byteState = { received: 0, total: 0, startedAt: Date.now() };
  let lastProgress = { phase: 'manifest', current: 0, total: 1, label: '' };
  let lastByteEmit = 0;
  const emitProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastByteEmit < 150) return;
    lastByteEmit = now;
    const elapsed = Math.max(0.1, (now - byteState.startedAt) / 1000);
    onProgress?.({
      ...lastProgress,
      bytesReceived: Math.round(byteState.received),
      bytesTotal: Math.round(byteState.total),
      bytesPerSecond: byteState.received > 0 ? Math.round(byteState.received / elapsed) : 0,
    });
  };
  const report = (phase, current, total, label = '') => {
    lastProgress = { phase, current, total, label };
    emitProgress(true);
  };
  const written = async (options) => {
    if (Number.isFinite(options.size) && options.size > 0) byteState.total += options.size;
    const result = await writeFileVerified({
      ...options,
      onBytes: (delta) => {
        byteState.received += delta;
        emitProgress();
      },
    });
    if (result.skipped && Number.isFinite(options.size) && options.size > 0) {
      byteState.received += options.size;
      emitProgress();
    }
    return result;
  };
  report('manifest', 0, 1);
  const manifest = await fetchMinecraftManifest({ fetchImpl, source });
  const entry = manifest.versions.find((version) => version.id === versionId);
  if (!entry) throw new Error(`Minecraft version "${versionId}" was not found in Mojang's version list.`);
  const version = await fetchJson(fetchImpl, entry.url, { signal });
  if (!version || version.id !== versionId) throw new Error('Minecraft version metadata could not be read.');

  const versionDir = path.join(root, 'versions', versionId);
  fs.mkdirSync(versionDir, { recursive: true });

  report('client', 0, 1);
  const client = version.downloads?.client;
  if (!client?.url) throw new Error('This Minecraft version has no client download.');
  await written({
    fetchImpl,
    url: client.url,
    dest: path.join(versionDir, `${versionId}.jar`),
    sha1: client.sha1 || '',
    size: Number.isFinite(client.size) ? client.size : null,
    label: `${versionId}.jar`,
    source,
    signal,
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
    await written({ fetchImpl, ...file, label: path.basename(file.dest), source, signal });
    completedLibraries += 1;
    report('libraries', completedLibraries, libraryFiles.length);
  });

  let assetIndexId = version.assets || version.assetIndex?.id || 'legacy';
  let objects = {};
  let assetVirtual = false;
  let assetMapToResources = false;
  if (version.assetIndex?.url) {
    report('assets', 0, 1);
    const indexPath = path.join(root, 'assets', 'indexes', `${version.assetIndex.id}.json`);
    const indexBytes = await (async () => {
      const existing = fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : null;
      if (existing && (!version.assetIndex.sha1 || sha1Of(existing) === version.assetIndex.sha1)) return existing;
      const bytes = await fetchBytes(fetchImpl, mapMinecraftDownloadUrl(version.assetIndex.url, source), { timeoutMs: 120_000, signal });
      if (version.assetIndex.sha1 && sha1Of(bytes) !== version.assetIndex.sha1) throw new Error('Minecraft asset index checksum mismatch.');
      fs.mkdirSync(path.dirname(indexPath), { recursive: true });
      fs.writeFileSync(indexPath, bytes);
      return bytes;
    })();
    const index = JSON.parse(indexBytes.toString('utf8'));
    assetIndexId = version.assetIndex.id;
    objects = index.objects && typeof index.objects === 'object' ? index.objects : {};
    assetVirtual = index.virtual === true;
    assetMapToResources = index.map_to_resources === true;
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
    await written({
      fetchImpl,
      url: `${ASSET_OBJECT_BASE}${prefix}/${asset.hash}`,
      dest: path.join(root, 'assets', 'objects', prefix, asset.hash),
      sha1: asset.hash,
      size: asset.size,
      label: `asset ${asset.name}`,
      source,
      signal,
    });
    completedAssets += 1;
    report('assets', completedAssets, uniqueAssets.length);
  });

  if (assetVirtual || assetMapToResources) {
    for (const asset of assetEntries) {
      const source = path.join(root, 'assets', 'objects', asset.hash.slice(0, 2), asset.hash);
      if (!fs.existsSync(source)) continue;
      const relativeName = asset.name.replace(/\\/g, '/').split('/');
      if (relativeName.some((part) => !part || part === '.' || part === '..')) continue;
      const destinations = [];
      if (assetVirtual) destinations.push(path.join(root, 'assets', 'virtual', String(assetIndexId), ...relativeName));
      if (assetMapToResources) destinations.push(path.join(root, 'resources', ...relativeName));
      for (const destination of destinations) {
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(source, destination);
      }
    }
  }

  const loggingFile = version.logging?.client?.file;
  if (loggingFile?.url && loggingFile?.id) {
    await written({
      fetchImpl,
      url: loggingFile.url,
      dest: path.join(root, 'assets', 'log_configs', String(loggingFile.id)),
      sha1: loggingFile.sha1 || '',
      size: Number.isFinite(loggingFile.size) ? loggingFile.size : null,
      label: 'Minecraft logging config',
      source,
      signal,
    });
  }

  fs.writeFileSync(path.join(versionDir, `${versionId}.json`), JSON.stringify(version, null, 2), 'utf8');
  report('done', 1, 1);
  return { versionId, gameDir: root, assetsIndex: assetIndexId, libraries: libraryFiles.length, assets: uniqueAssets.length };
}

/** Download and extract an official Eclipse Temurin JRE for a required Java major. */
export async function downloadJavaRuntime({ major, dataDir, fetchImpl = globalThis.fetch, onProgress = null } = {}) {
  const required = Number(major);
  if (!Number.isInteger(required) || required < 8 || required > 40) throw new Error('Minecraft requested an unsupported Java major version.');
  const runtimesDir = path.join(dataDir, 'runtimes');
  const target = path.join(runtimesDir, `temurin-${required}`);
  for (const name of ['javaw.exe', 'java.exe']) {
    const existing = path.join(target, 'bin', name);
    if (fs.existsSync(existing)) return { major: required, javaPath: existing, cached: true };
  }
  fs.mkdirSync(runtimesDir, { recursive: true });
  const dlState = { received: 0, total: 0, startedAt: Date.now(), lastSent: 0 };
  const reportDl = (force = false, done = false) => {
    const now = Date.now();
    if (!force && now - dlState.lastSent < 150) return;
    dlState.lastSent = now;
    const elapsed = Math.max(0.1, (now - dlState.startedAt) / 1000);
    onProgress?.({
      phase: 'java-download',
      current: done ? 1 : 0,
      total: 1,
      label: `Java ${required}`,
      bytesReceived: Math.round(dlState.received),
      bytesTotal: Math.round(dlState.total),
      bytesPerSecond: dlState.received > 0 ? Math.round(dlState.received / elapsed) : 0,
    });
  };
  const onDlBytes = (delta, length) => {
    if (Number.isFinite(length) && length > 0) dlState.total = length;
    dlState.received += delta;
    reportDl();
  };
  reportDl(true);
  const apiUrl = `https://api.adoptium.net/v3/assets/latest/${required}/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse`;
  let bytes = null;
  let runtimeSource = 'Eclipse Temurin';
  try {
    const assets = await fetchJson(fetchImpl, apiUrl, { timeoutMs: 25_000, retries: 0 });
    const pkg = Array.isArray(assets)
      ? assets.map((entry) => entry?.binary?.package).find((entry) => entry?.link)
      : null;
    if (!pkg) throw new Error(`No Adoptium Java runtime is available for Java ${required}.`);
    bytes = await fetchBytes(fetchImpl, pkg.link, { timeoutMs: 120_000, retries: 0, onBytes: onDlBytes });
    const checksum = String(pkg.checksum || '').toLowerCase();
    if (/^[0-9a-f]{64}$/.test(checksum)) {
      const actual = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actual !== checksum) throw new Error('Java runtime download checksum mismatch.');
    }
  } catch (primaryError) {
    // GitHub release downloads are blocked or reset on some networks. Fall
    // back to Microsoft's official OpenJDK CDN, which serves the same JRE
    // binaries needed by the Minecraft launcher.
    try {
      dlState.received = 0;
      dlState.total = 0;
      dlState.startedAt = Date.now();
      const fallbackUrl = `https://aka.ms/download-jdk/microsoft-jdk-${required}-windows-x64.zip`;
      bytes = await fetchBytes(fetchImpl, fallbackUrl, { timeoutMs: 300_000, retries: 1, onBytes: onDlBytes });
      runtimeSource = 'Microsoft OpenJDK fallback';
    } catch (fallbackError) {
      throw new Error(`Could not download Java ${required}: ${primaryError.message || primaryError}. Fallback: ${fallbackError.message || fallbackError}`);
    }
  }
  if (!bytes) throw new Error(`Could not download Java ${required}.`);
  reportDl(true, true);
  onProgress?.({ phase: 'java-download', current: 1, total: 1, label: `Java ${required} · ${runtimeSource}` });
  onProgress?.({ phase: 'java-extract', current: 0, total: 1, label: `Java ${required}` });
  const partial = `${target}.partial`;
  fs.rmSync(partial, { recursive: true, force: true });
  fs.mkdirSync(partial, { recursive: true });
  let extracted;
  try {
    extracted = unzipSync(new Uint8Array(bytes));
  } catch {
    fs.rmSync(partial, { recursive: true, force: true });
    throw new Error('Could not extract the downloaded Java runtime.');
  }
  for (const [entryName, entryBytes] of Object.entries(extracted)) {
    if (entryName.endsWith('/')) continue;
    const relative = entryName.replace(/\\/g, '/').split('/').slice(1).join('/');
    if (!relative) continue;
    const destination = path.resolve(partial, relative);
    if (!destination.startsWith(path.resolve(partial) + path.sep)) continue;
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, entryBytes);
  }
  let javaName = '';
  if (fs.existsSync(path.join(partial, 'bin', 'javaw.exe'))) javaName = 'javaw.exe';
  else if (fs.existsSync(path.join(partial, 'bin', 'java.exe'))) javaName = 'java.exe';
  if (!javaName) {
    fs.rmSync(partial, { recursive: true, force: true });
    throw new Error('The downloaded Java runtime does not contain bin\\java.exe.');
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(partial, target);
  onProgress?.({ phase: 'java-extract', current: 1, total: 1, label: `Java ${required}` });
  return { major: required, javaPath: path.join(target, 'bin', javaName), cached: false };
}

/** Download and cache the official authlib-injector agent used by third-party accounts. */
export async function ensureAuthlibInjector({ dataDir, fetchImpl = globalThis.fetch } = {}) {
  const dir = path.join(dataDir, 'authlib-injector');
  const target = path.join(dir, 'authlib-injector.jar');
  try {
    if (fs.existsSync(target)) {
      const bytes = fs.readFileSync(target);
      if (bytes.length > 10_000 && bytes[0] === 0x50 && bytes[1] === 0x4b) return target;
    }
  } catch {
    /* download again */
  }
  fs.mkdirSync(dir, { recursive: true });
  const urls = [];
  try {
    const release = await fetchJson(fetchImpl, 'https://api.github.com/repos/yushijinhun/authlib-injector/releases/latest');
    const asset = (release.assets || []).find((item) => item?.name?.endsWith('.jar') && item?.browser_download_url);
    if (asset?.browser_download_url) urls.push(String(asset.browser_download_url));
  } catch {
    /* use versioned fallback URLs */
  }
  try {
    const page = (await fetchBytes(fetchImpl, 'https://github.com/yushijinhun/authlib-injector/releases/latest', { timeoutMs: 30_000, retries: 1 })).toString('utf8');
    const tag = /\/releases\/tag\/(v?[\d.]+)/.exec(page)?.[1];
    if (tag) {
      const version = tag.replace(/^v/, '');
      const url = `https://github.com/yushijinhun/authlib-injector/releases/download/${tag}/authlib-injector-${version}.jar`;
      if (!urls.includes(url)) urls.push(url);
    }
  } catch {
    /* use static versioned fallback URLs */
  }
  for (const version of ['1.2.8', '1.2.7', '1.2.6', '1.2.5', '1.2.4', '1.2.3', '1.2.2']) {
    const url = `https://github.com/yushijinhun/authlib-injector/releases/download/v${version}/authlib-injector-${version}.jar`;
    if (!urls.includes(url)) urls.push(url);
  }
  let lastError = null;
  for (const url of urls) {
    try {
      const bytes = await fetchBytes(fetchImpl, url, { timeoutMs: 120_000, retries: 0 });
      if (bytes.length < 10_000 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('Downloaded authlib-injector is not a JAR.');
      const partial = `${target}.partial`;
      fs.writeFileSync(partial, bytes);
      fs.renameSync(partial, target);
      return target;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not download authlib-injector. ${lastError?.message || 'Check your internet connection.'}`);
}

export const MINECRAFT_LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'forge-optifine', 'neoforge', 'liteloader', 'optifine'];

function numericVersionPart(value) {
  return String(value || '')
    .split(/[.\-+_]/)
    .map((part) => Number.parseInt(part, 10))
    .filter((part) => Number.isFinite(part));
}

function compareNumericVersions(left, right) {
  const a = numericVersionPart(left);
  const b = numericVersionPart(right);
  for (let index = 0; index < Math.max(a.length, b.length, 3); index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  }
  return 0;
}

function resolveConsoleJava(javaPath, gameDir) {
  let candidate;
  try {
    candidate = findJavaExecutable({ javaPath: javaPath || '' }, gameDir);
  } catch {
    throw new Error('Java was not found. Choose java.exe or javaw.exe in the Minecraft profile before installing Forge or NeoForge.');
  }
  const consoleJava = candidate.replace(/javaw(\.exe)?$/i, 'java$1');
  return fs.existsSync(consoleJava) ? consoleJava : candidate;
}

function installerDiagnosticExcerpt(output) {
  const lines = String(output || '').trim().split(/\r?\n/).filter(Boolean);
  const important = lines.filter((line) => /exception|caused by|error during installation|error occurred|accessdenied|failed to/i.test(line));
  return (important.length > 0 ? important.slice(-10).join('\n') : lines.slice(-18).join('\n')).slice(-1800);
}

/**
 * The NeoForge installer reads library URLs from version.json and
 * install_profile.json. On networks where maven.neoforged.net is blocked,
 * rewrite just those URL strings to BMCLAPI's Maven mirror and run the
 * resulting jar. The original installer file stays untouched.
 */
function patchNeoForgeInstallerMirror(installerPath) {
  try {
    const archive = unzipSync(new Uint8Array(fs.readFileSync(installerPath)));
    let changed = false;
    for (const name of ['version.json', 'install_profile.json']) {
      if (!archive[name]) continue;
      const original = Buffer.from(archive[name]).toString('utf8');
      const mirrored = original
        .replaceAll('https://maven.neoforged.net/releases/', 'https://neoforged.forgecdn.net/releases/')
        .replaceAll('https://maven.neoforged.net/', 'https://neoforged.forgecdn.net/releases/');
      if (mirrored !== original) {
        archive[name] = Buffer.from(mirrored, 'utf8');
        changed = true;
      }
    }
    if (!changed) return installerPath;
    const patched = installerPath.replace(/\.jar$/i, '-bmcl-mirror.jar');
    fs.writeFileSync(patched, zipSync(archive));
    return patched;
  } catch {
    return installerPath;
  }
}

function runJavaInstaller(javaExecutable, installerPath, gameDir, onProgress, loaderLabel, clientFlag = '--installClient') {
  return new Promise((resolve, reject) => {
    onProgress?.({ phase: 'installer', current: 0, total: 1, label: loaderLabel });
    let output = '';
    let child;
    try {
      const tempDir = path.join(path.dirname(installerPath), 'tmp');
      fs.mkdirSync(tempDir, { recursive: true });
      child = spawn(javaExecutable, [`-Djava.io.tmpdir=${tempDir}`, '-jar', installerPath, clientFlag, gameDir], {
        cwd: gameDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(new Error(`Could not start the ${loaderLabel} installer: ${error.message}`));
      return;
    }
    const append = (chunk) => {
      output = (output + String(chunk)).slice(-8000);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      reject(new Error(`${loaderLabel} installer timed out after 8 minutes.`));
    }, 8 * 60 * 1000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start the ${loaderLabel} installer: ${error.message}`));
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(`${loaderLabel} installer failed (exit code ${code ?? signal ?? 'unknown'}). ${installerDiagnosticExcerpt(output)}`));
    });
  });
}

function installedLoaderVersionId(gameDir, loader, gameVersion, preferredVersion = '') {
  try {
    const versions = listMinecraftVersions(gameDir)
      .filter((version) => version.loader === loader && version.inheritsFrom === gameVersion)
      .map((version) => ({
        id: version.id,
        mtime: fs.statSync(path.join(gameDir, 'versions', version.id, `${version.id}.json`)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);
    if (preferredVersion) {
      const preferred = versions.find((version) => version.id.toLowerCase().includes(String(preferredVersion).toLowerCase()));
      if (preferred) return preferred.id;
    }
    return versions[0]?.id || null;
  } catch {
    return null;
  }
}

async function installFabricOrQuilt({ loader, gameVersion, gameDir, fetchImpl, onProgress }) {
  const fabric = loader === 'fabric';
  const metaBase = fabric ? 'https://meta.fabricmc.net/v2' : 'https://meta.quiltmc.org/v3';
  const defaultMaven = fabric ? 'https://maven.fabricmc.net/' : 'https://maven.quiltmc.org/repository/release/';
  const label = fabric ? 'Fabric' : 'Quilt';
  const list = await fetchJson(fetchImpl, `${metaBase}/versions/loader/${encodeURIComponent(gameVersion)}`);
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${label} does not offer a loader for Minecraft ${gameVersion}.`);
  const selected = list.find((entry) => entry?.loader?.stable === true) || list.find((entry) => entry?.loader?.version) || list[0];
  const loaderVersion = String(selected?.loader?.version || '');
  if (!loaderVersion) throw new Error(`${label} loader metadata could not be read.`);
  const profile = await fetchJson(
    fetchImpl,
    `${metaBase}/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`,
  );
  if (!profile?.id || !Array.isArray(profile.libraries)) throw new Error(`${label} loader profile could not be read.`);
  const libraries = profile.libraries || [];
  let downloaded = 0;
  onProgress?.({ phase: 'loader-libraries', current: 0, total: libraries.length, label });
  for (const library of libraries) {
    const relative = mavenPath(library.name);
    if (!relative) continue;
    const base = String(library.url || defaultMaven).replace(/\/?$/, '/');
    await writeFileVerified({
      fetchImpl,
      url: `${base}${relative.split(path.sep).join('/')}`,
      dest: path.join(gameDir, 'libraries', relative),
      sha1: library.sha1 || '',
      size: Number.isFinite(library.size) ? library.size : null,
      label: library.name,
    });
    downloaded += 1;
    onProgress?.({ phase: 'loader-libraries', current: downloaded, total: libraries.length, label });
  }
  const versionDir = path.join(gameDir, 'versions', String(profile.id));
  fs.mkdirSync(versionDir, { recursive: true });
  fs.writeFileSync(path.join(versionDir, `${profile.id}.json`), JSON.stringify(profile, null, 2), 'utf8');
  return { loader, versionId: String(profile.id), loaderVersion, baseVersion: gameVersion, libraries: downloaded };
}

async function installForgeLike({ loader, gameVersion, gameDir, fetchImpl, javaPath, onProgress, preferOptiFineCompatibleForge = false }) {
  const label = loader === 'forge' ? 'Forge' : 'NeoForge';
  let version;
  let installerUrl;
  let installerUrls = [];
  if (loader === 'forge') {
    const metadata = (await fetchBytes(fetchImpl, 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml')).toString('utf8');
    const prefix = `${gameVersion}-`;
    const candidates = [...metadata.matchAll(/<version>([^<]+)<\/version>/g)]
      .map((match) => match[1])
      .filter((item) => item.startsWith(prefix) && !/-(mdk|sources|javadoc|userdev|shim)(-|$)/i.test(item))
      .map((item) => item.slice(prefix.length))
      .filter((item) => /^\d/.test(item))
      .sort(compareNumericVersions);
    let selectedCandidates = candidates;
    if (preferOptiFineCompatibleForge) {
      // Forge 47.4+ (1.20.1) changed ResourceLocation/ObjectHolder code in a
      // way OptiFine I6's class transformer breaks (NoSuchMethodError
      // ResourceLocation.parse). OptiFine combinations pin to the newest
      // Forge before 47.4 instead of the general latest release.
      const compatible = candidates.filter((candidate) => compareNumericVersions('47.4.0', candidate) > 0);
      if (compatible.length > 0) selectedCandidates = compatible;
    }
    version = selectedCandidates[selectedCandidates.length - 1];
    if (!version) throw new Error(`Forge does not offer a loader for Minecraft ${gameVersion}.`);
    const full = `${gameVersion}-${version}`;
    installerUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(full)}/forge-${encodeURIComponent(full)}-installer.jar`;
    installerUrls = [installerUrl];
  } else {
    let metadata = '';
    let metadataError = null;
    for (const metadataUrl of [
      'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml',
      'https://bmclapi2.bangbang93.com/maven/net/neoforged/neoforge/maven-metadata.xml',
      'https://neoforged.forgecdn.net/releases/net/neoforged/neoforge/maven-metadata.xml',
    ]) {
      try {
        metadata = (await fetchBytes(fetchImpl, metadataUrl, { timeoutMs: 25_000, retries: 0 })).toString('utf8');
        if (/<version>/.test(metadata)) break;
      } catch (error) {
        metadataError = error;
      }
    }
    if (!/<version>/.test(metadata)) throw new Error(`Could not load NeoForge version metadata.${metadataError?.message ? ` ${metadataError.message}` : ''}`);
    const parts = String(gameVersion).split('.');
    const prefix = parts[0] === '1' ? `${parts[1]}.${parts[2] || '0'}.` : '';
    if (!prefix) throw new Error(`NeoForge does not offer a loader for Minecraft ${gameVersion}.`);
    const all = [...metadata.matchAll(/<version>([^<]+)<\/version>/g)].map((match) => match[1]).filter((item) => item.startsWith(prefix));
    const stable = all.filter((item) => /^\d+\.\d+\.\d+$/.test(item));
    const candidates = (stable.length > 0 ? stable : all).sort(compareNumericVersions);
    version = candidates[candidates.length - 1];
    if (!version) throw new Error(`NeoForge does not offer a loader for Minecraft ${gameVersion}.`);
    installerUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(version)}/neoforge-${encodeURIComponent(version)}-installer.jar`;
    installerUrls = [
      installerUrl,
      `https://bmclapi2.bangbang93.com/maven/net/neoforged/neoforge/${encodeURIComponent(version)}/neoforge-${encodeURIComponent(version)}-installer.jar`,
      `https://neoforged.forgecdn.net/releases/net/neoforged/neoforge/${encodeURIComponent(version)}/neoforge-${encodeURIComponent(version)}-installer.jar`,
    ];
  }
  const installerDir = path.join(gameDir, 'libraries', '.sytronic-installers');
  const installerPath = path.join(installerDir, `${loader}-${version}-installer.jar`);
  onProgress?.({ phase: 'loader-download', current: 0, total: 1, label });
  let installerDownloaded = false;
  let lastInstallerError = null;
  for (const candidateUrl of installerUrls.length > 0 ? installerUrls : [installerUrl]) {
    try {
      await writeFileVerified({ fetchImpl, url: candidateUrl, dest: installerPath, label: `${label} installer` });
      installerDownloaded = true;
      break;
    } catch (error) {
      lastInstallerError = error;
    }
  }
  if (!installerDownloaded) throw lastInstallerError || new Error(`Could not download the ${label} installer.`);
  onProgress?.({ phase: 'loader-download', current: 1, total: 1, label });
  const javaExecutable = resolveConsoleJava(javaPath, gameDir);
  if (!fs.existsSync(path.join(gameDir, 'launcher_profiles.json'))) {
    fs.writeFileSync(
      path.join(gameDir, 'launcher_profiles.json'),
      JSON.stringify({ profiles: {}, selectedProfile: '', version: 3 }, null, 2),
      'utf8',
    );
  }
  const executableInstaller = loader === 'neoforge' ? patchNeoForgeInstallerMirror(installerPath) : installerPath;
  try {
    await runJavaInstaller(javaExecutable, executableInstaller, gameDir, onProgress, label);
  } catch (error) {
    if (!/unknown|unrecognized|invalid|usage/i.test(String(error?.message || ''))) throw error;
    // Some installer generations use a hyphenated --install-client flag.
    await runJavaInstaller(javaExecutable, executableInstaller, gameDir, onProgress, label, '--install-client');
  }
  const versionId = installedLoaderVersionId(gameDir, loader, gameVersion, version);
  if (!versionId) throw new Error(`${label} finished but no installed profile was found.`);
  try {
    fs.rmSync(installerPath, { force: true });
    if (executableInstaller !== installerPath) fs.rmSync(executableInstaller, { force: true });
  } catch {
    /* keep installer cache on cleanup failure */
  }
  return { loader, versionId, loaderVersion: version, baseVersion: gameVersion };
}

function runOptiFineHelper(javaExecutable, helperDir, gameDir, installerPath, onProgress) {
  return new Promise((resolve, reject) => {
    onProgress?.({ phase: 'installer', current: 0, total: 1, label: 'OptiFine' });
    let output = '';
    let child;
    try {
      const tempDir = path.join(helperDir, 'tmp');
      fs.mkdirSync(tempDir, { recursive: true });
      child = spawn(javaExecutable, [`-Djava.io.tmpdir=${tempDir}`, '-cp', helperDir, 'SytronicOptiFineHelper', gameDir, installerPath], {
        cwd: gameDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(new Error(`Could not start the OptiFine installer: ${error.message}`));
      return;
    }
    const append = (chunk) => {
      output = (output + String(chunk)).slice(-8000);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      reject(new Error('OptiFine installer timed out after 8 minutes.'));
    }, 8 * 60 * 1000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start the OptiFine installer: ${error.message}`));
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(`OptiFine installer failed (exit code ${code ?? signal ?? 'unknown'}). ${installerDiagnosticExcerpt(output)}`));
    });
  });
}

async function installOptiFine({ gameVersion, gameDir, fetchImpl, javaPath, dataDir, onProgress }) {
  const baseJson = path.join(gameDir, 'versions', String(gameVersion), `${gameVersion}.json`);
  if (!fs.existsSync(baseJson)) throw new Error(`Install Minecraft ${gameVersion} before installing OptiFine.`);
  const entries = await fetchJson(
    fetchImpl,
    `https://bmclapi2.bangbang93.com/optifine/${encodeURIComponent(gameVersion)}`,
  );
  const all = Array.isArray(entries) ? entries.filter((entry) => entry?.filename && entry?.type && entry?.patch) : [];
  if (all.length === 0) throw new Error(`OptiFine does not offer a build for Minecraft ${gameVersion}.`);
  const stable = all.filter((entry) => !/^preview_/i.test(String(entry.filename)) && !/preview/i.test(String(entry.patch)));
  const candidates = (stable.length > 0 ? stable : all)
    .slice()
    .sort((a, b) => String(a.filename).localeCompare(String(b.filename), undefined, { numeric: true }));
  const selected = candidates[candidates.length - 1];
  const root = dataDir || path.join(gameDir, 'libraries', '.sytronic-installers');
  const installerDir = path.join(root, 'optifine-installer');
  const installerPath = path.join(installerDir, String(selected.filename));
  onProgress?.({ phase: 'loader-download', current: 0, total: 1, label: 'OptiFine' });
  await writeFileVerified({
    fetchImpl,
    url: `https://bmclapi2.bangbang93.com/optifine/${encodeURIComponent(gameVersion)}/${encodeURIComponent(selected.type)}/${encodeURIComponent(selected.patch)}`,
    dest: installerPath,
    label: 'OptiFine installer',
  });
  onProgress?.({ phase: 'loader-download', current: 1, total: 1, label: 'OptiFine' });
  const helperDir = path.join(root, 'optifine-helper');
  fs.mkdirSync(helperDir, { recursive: true });
  const helperSource = fileURLToPath(new URL('../../resources/optifine-helper/SytronicOptiFineHelper.class', import.meta.url));
  if (!fs.existsSync(helperSource)) throw new Error('The bundled OptiFine installer helper is missing.');
  fs.copyFileSync(helperSource, path.join(helperDir, 'SytronicOptiFineHelper.class'));
  const javaExecutable = resolveConsoleJava(javaPath, gameDir);
  await runOptiFineHelper(javaExecutable, helperDir, gameDir, installerPath, onProgress);
  const versions = listMinecraftVersions(gameDir)
    .filter((version) => version.loader === 'optifine' && version.inheritsFrom === String(gameVersion))
    .map((version) => ({
      id: version.id,
      mtime: fs.statSync(path.join(gameDir, 'versions', version.id, `${version.id}.json`)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);
  if (!versions[0]) throw new Error('OptiFine finished but no installed OptiFine version was found.');
  return { loader: 'optifine', versionId: versions[0].id, loaderVersion: String(selected.filename), baseVersion: String(gameVersion) };
}

async function installForgeWithOptiFine({ gameVersion, gameDir, fetchImpl, javaPath, dataDir, onProgress }) {
  const forge = await installForgeLike({ loader: 'forge', gameVersion, gameDir, fetchImpl, javaPath, onProgress, preferOptiFineCompatibleForge: true });
  const optifine = await installOptiFine({ gameVersion, gameDir, fetchImpl, javaPath, dataDir, onProgress });
  // Modern Forge (BootstrapLauncher) loads OptiFine as a regular mod. The
  // OptiFine installer already extracted the jar into libraries/optifine;
  // copy that jar (with its mods.toml) into the Forge profile's mods folder.
  const optifineRoot = path.join(gameDir, 'libraries', 'optifine', 'OptiFine');
  let optifineJar = null;
  if (fs.existsSync(optifineRoot)) {
    const stack = [optifineRoot];
    while (stack.length > 0) {
      const directory = stack.pop();
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile() && entry.name.toLowerCase().endsWith('.jar')) optifineJar = full;
      }
    }
  }
  if (!optifineJar) throw new Error('Forge installed, but the OptiFine mod jar was not found in the libraries folder.');
  const modsDir = path.join(gameDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });
  const optifineMod = path.join(modsDir, path.basename(optifineJar));
  fs.copyFileSync(optifineJar, optifineMod);
  return {
    ...forge,
    requestedLoader: 'forge-optifine',
    optifineVersionId: optifine.versionId,
    optifineMod,
  };
}

async function installLiteLoader({ gameVersion, gameDir, fetchImpl, onProgress }) {
  const baseJsonPath = path.join(gameDir, 'versions', String(gameVersion), `${gameVersion}.json`);
  if (!fs.existsSync(baseJsonPath)) throw new Error(`Install Minecraft ${gameVersion} before installing LiteLoader.`);
  const base = JSON.parse(fs.readFileSync(baseJsonPath, 'utf8'));
  if (!base.minecraftArguments) throw new Error('LiteLoader is only available for legacy Minecraft versions that use minecraftArguments.');
  const data = await fetchJson(
    fetchImpl,
    `https://bmclapi2.bangbang93.com/liteloader/list?mcversion=${encodeURIComponent(gameVersion)}`,
  );
  const entry = Array.isArray(data) ? data[0] : data;
  if (!entry?.build?.version || String(entry.mcversion) !== String(gameVersion)) {
    throw new Error(`LiteLoader does not offer a build for Minecraft ${gameVersion}.`);
  }
  const build = entry.build;
  const version = String(build.version);
  const tweakClass = String(build.tweakClass || 'com.mumfrey.liteloader.launch.LiteLoaderTweaker');
  const libraryRelative = `com/mumfrey/liteloader/${version}/${build.file || `liteloader-${version}.jar`}`;
  const libraries = [
    { name: `com.mumfrey:liteloader:${version}`, downloads: { artifact: { path: libraryRelative } } },
  ];
  onProgress?.({ phase: 'loader-download', current: 0, total: 1, label: 'LiteLoader' });
  await writeFileVerified({
    fetchImpl,
    url: `https://bmclapi2.bangbang93.com/liteloader/download?version=${encodeURIComponent(version)}`,
    dest: path.join(gameDir, 'libraries', ...libraryRelative.split('/')),
    label: 'LiteLoader',
  });
  for (const library of Array.isArray(build.libraries) ? build.libraries : []) {
    const relative = mavenPath(library?.name);
    if (!relative) continue;
    const destination = path.join(gameDir, 'libraries', relative);
    if (!fs.existsSync(destination)) {
      await writeFileVerified({
        fetchImpl,
        url: `https://bmclapi2.bangbang93.com/maven/${relative.split(path.sep).join('/')}`,
        dest: destination,
        label: library.name,
      });
    }
    libraries.push({
      name: String(library.name),
      downloads: { artifact: { path: relative.split(path.sep).join('/') } },
    });
  }
  onProgress?.({ phase: 'loader-download', current: 1, total: 1, label: 'LiteLoader' });
  const versionId = `${gameVersion}-LiteLoader${version}`;
  const versionJson = {
    id: versionId,
    inheritsFrom: String(gameVersion),
    type: base.type || 'release',
    time: new Date().toISOString(),
    releaseTime: base.releaseTime || new Date().toISOString(),
    mainClass: 'net.minecraft.launchwrapper.Launch',
    minecraftArguments: `${base.minecraftArguments}${base.minecraftArguments.includes('--tweakClass') ? '' : ` --tweakClass ${tweakClass}`}`,
    libraries,
  };
  const versionDir = path.join(gameDir, 'versions', versionId);
  fs.mkdirSync(versionDir, { recursive: true });
  fs.writeFileSync(path.join(versionDir, `${versionId}.json`), JSON.stringify(versionJson, null, 2), 'utf8');
  return { loader: 'liteloader', versionId, loaderVersion: version, baseVersion: String(gameVersion) };
}

/** Install a Fabric, Quilt, Forge, NeoForge, or LiteLoader mod base into an existing .minecraft folder. */
export async function installMinecraftLoader({
  loader,
  gameVersion,
  gameDir,
  fetchImpl = globalThis.fetch,
  javaPath = '',
  onProgress = null,
  dataDir = '',
} = {}) {
  if (!MINECRAFT_LOADERS.includes(loader) || loader === 'vanilla') throw new Error('Choose a mod loader or OptiFine as the mod base.');
  if (!gameVersion) throw new Error('Choose a Minecraft version for the mod base.');
  const root = path.resolve(String(gameDir || ''));
  if (!gameDir || !path.isAbsolute(String(gameDir))) throw new Error('Choose a Minecraft folder first.');
  const baseJson = path.join(root, 'versions', String(gameVersion), `${gameVersion}.json`);
  if (!fs.existsSync(baseJson)) throw new Error(`Install Minecraft ${gameVersion} before installing ${loader}.`);
  const tracker = { received: 0, total: 0, startedAt: Date.now(), lastByteEmit: 0 };
  const seenUrls = new Set();
  let lastLoaderProgress = { phase: 'loader-download', current: 0, total: 0, label: loader };
  const emitLoaderBytes = (force = false) => {
    const now = Date.now();
    if (!force && now - tracker.lastByteEmit < 180) return;
    tracker.lastByteEmit = now;
    const elapsed = Math.max(0.1, (now - tracker.startedAt) / 1000);
    onProgress?.({
      ...lastLoaderProgress,
      bytesReceived: Math.round(tracker.received),
      bytesTotal: Math.round(tracker.total),
      bytesPerSecond: tracker.received > 0 ? Math.round(tracker.received / elapsed) : 0,
    });
  };
  const trackingOnProgress = (progress) => {
    lastLoaderProgress = progress;
    emitLoaderBytes(true);
  };
  const trackingFetchImpl = async (url, options = {}) => {
    const response = await fetchImpl(url, options);
    if (!response?.ok || !response.body?.getReader) return response;
    const key = String(url);
    const length = Number(response.headers?.get?.('content-length')) || 0;
    if (length > 0 && !seenUrls.has(key)) {
      seenUrls.add(key);
      tracker.total += length;
    }
    const reader = response.body.getReader();
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          tracker.received += value.length;
          emitLoaderBytes();
          controller.enqueue(value);
        } catch (error) {
          controller.error(error);
        }
      },
    });
    return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
  if (loader === 'fabric' || loader === 'quilt') {
    return installFabricOrQuilt({ loader, gameVersion, gameDir: root, fetchImpl: trackingFetchImpl, onProgress: trackingOnProgress });
  }
  if (loader === 'liteloader') {
    return installLiteLoader({ gameVersion, gameDir: root, fetchImpl: trackingFetchImpl, onProgress: trackingOnProgress });
  }
  if (loader === 'optifine') {
    return installOptiFine({ gameVersion, gameDir: root, fetchImpl: trackingFetchImpl, javaPath, dataDir, onProgress: trackingOnProgress });
  }
  if (loader === 'forge-optifine') {
    return installForgeWithOptiFine({ gameVersion, gameDir: root, fetchImpl: trackingFetchImpl, javaPath, dataDir, onProgress: trackingOnProgress });
  }
  return installForgeLike({ loader, gameVersion, gameDir: root, fetchImpl: trackingFetchImpl, javaPath, onProgress: trackingOnProgress });
}

export const minecraftDownloadInternals = { isAllowedMinecraftUrl, sha1Of, compareNumericVersions };
