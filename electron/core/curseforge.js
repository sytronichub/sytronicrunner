import crypto from 'node:crypto';
import path from 'node:path';

const MIRROR_BASE = 'https://mod.mcimirror.top/curseforge/v1';
const USER_AGENT = 'Sytronic-Runner/0.6.16';

async function getJson(fetchImpl, url) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`CurseForge metadata request failed (${response.status}).`);
  return response.json();
}

function allowedDownloadHost(hostname) {
  return hostname === 'cdn.curseforge.com' || hostname.endsWith('.forgecdn.net');
}

/**
 * Resolve and download one CurseForge modpack file using the public MCIM API
 * compatibility mirror (the official API requires a secret API key).
 */
export async function fetchCurseForgeFile({ projectId, fileId, fetchImpl = globalThis.fetch } = {}) {
  if (!Number.isFinite(Number(projectId)) || !Number.isFinite(Number(fileId))) {
    throw new Error('A CurseForge modpack entry has an invalid projectID/fileID.');
  }
  let metadata;
  try {
    metadata = await getJson(fetchImpl, `${MIRROR_BASE}/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`);
  } catch (error) {
    throw new Error(`Could not resolve CurseForge file ${projectId}/${fileId}: ${error.message}`);
  }
  const data = metadata?.data;
  if (!data?.downloadUrl) {
    throw new Error(`CurseForge file ${projectId}/${fileId} has no public download URL (the author may have disabled third-party downloads).`);
  }
  let url;
  try {
    url = new URL(data.downloadUrl);
  } catch {
    throw new Error(`CurseForge file ${projectId}/${fileId} has an invalid download URL.`);
  }
  if (url.protocol !== 'https:' || !allowedDownloadHost(url.hostname)) {
    throw new Error(`CurseForge file ${projectId}/${fileId} points to an unsupported download host.`);
  }
  let response;
  try {
    response = await fetchImpl(url.toString(), { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new Error(`Could not download CurseForge file ${projectId}/${fileId}.`);
  }
  if (!response.ok) throw new Error(`Could not download CurseForge file ${projectId}/${fileId} (${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 256 * 1024 * 1024) {
    throw new Error(`CurseForge file ${projectId}/${fileId} has an invalid size.`);
  }
  if (Number.isFinite(Number(data.fileLength)) && Number(data.fileLength) > 0 && bytes.length !== Number(data.fileLength)) {
    throw new Error(`CurseForge file ${projectId}/${fileId} size verification failed.`);
  }
  for (const hash of Array.isArray(data.hashes) ? data.hashes : []) {
    if (Number(hash.algo) === 1 && hash.value) {
      const actual = crypto.createHash('sha1').update(bytes).digest('hex');
      if (actual.toLowerCase() !== String(hash.value).toLowerCase()) throw new Error(`CurseForge file ${projectId}/${fileId} SHA-1 verification failed.`);
    }
    if (Number(hash.algo) === 2 && hash.value) {
      const actual = crypto.createHash('md5').update(bytes).digest('hex');
      if (actual.toLowerCase() !== String(hash.value).toLowerCase()) throw new Error(`CurseForge file ${projectId}/${fileId} MD5 verification failed.`);
    }
  }
  let fileName = String(data.fileName || '').split(/[\\/]/).pop() || path.basename(url.pathname);
  if (!fileName) fileName = `${projectId}-${fileId}.jar`;
  let kind = 'mod';
  if (!fileName.toLowerCase().endsWith('.jar')) {
    try {
      const project = await getJson(fetchImpl, `${MIRROR_BASE}/mods/${encodeURIComponent(projectId)}`);
      const classId = Number(project?.data?.classId);
      if (classId === 12) kind = 'resourcepack';
      else if (classId === 6552) kind = 'shader';
      else if (!fileName.toLowerCase().endsWith('.zip')) kind = 'mod';
      else kind = 'resourcepack';
    } catch {
      kind = fileName.toLowerCase().endsWith('.zip') ? 'resourcepack' : 'mod';
    }
  }
  return {
    bytes,
    fileName,
    kind,
    versionName: String(data.displayName || data.fileName || fileId),
    projectId: Number(projectId),
    fileId: Number(fileId),
  };
}

export const curseForgeInternals = { MIRROR_BASE };
