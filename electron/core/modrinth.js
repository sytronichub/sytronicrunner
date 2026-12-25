const USER_AGENT = 'Sytronic-Runner/0.6.14';
const MOD_LOADERS = ['fabric', 'quilt', 'forge', 'neoforge'];
const PROJECT_TYPES = ['mod', 'resourcepack', 'shader', 'modpack'];

function loaderQuery(loader) {
  if (loader === 'quilt') return ['quilt', 'fabric'];
  return [loader];
}

async function requestJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Modrinth request failed (${response.status}).`);
  return response.json();
}

export async function searchModrinth({ query = '', loader = 'fabric', gameVersion = '', projectType = 'mod', limit = 12, offset = 0, fetchImpl = globalThis.fetch } = {}) {
  if (!PROJECT_TYPES.includes(projectType)) return { hits: [], totalHits: 0, loader, gameVersion, projectType };
  if (['mod', 'modpack'].includes(projectType) && !MOD_LOADERS.includes(loader)) return { hits: [], totalHits: 0, loader, gameVersion, projectType };
  const facets = [
    [`project_type:${projectType}`],
  ];
  if (['mod', 'modpack'].includes(projectType)) facets.push(loaderQuery(loader).map((family) => `categories:${family}`));
  if (gameVersion) facets.push([`versions:${gameVersion}`]);
  const params = new URLSearchParams({
    query: String(query || '').trim(),
    limit: String(Math.max(1, Math.min(20, Number(limit) || 12))),
    offset: String(Math.max(0, Number(offset) || 0)),
    index: 'relevance',
    facets: JSON.stringify(facets),
  });
  const data = await requestJson(`https://api.modrinth.com/v2/search?${params}`, fetchImpl);
  const hits = (Array.isArray(data?.hits) ? data.hits : [])
    .map((hit) => ({
      projectId: String(hit.project_id || hit.id || ''),
      slug: String(hit.slug || ''),
      title: String(hit.title || ''),
      description: String(hit.description || ''),
      author: String(hit.author || ''),
      downloads: Number(hit.downloads) || 0,
      iconUrl: typeof hit.icon_url === 'string' && hit.icon_url.startsWith('https://') ? hit.icon_url : null,
      categories: Array.isArray(hit.categories) ? hit.categories.map(String) : [],
      versions: Array.isArray(hit.versions) ? hit.versions.map(String) : [],
    }))
    .filter((hit) => hit.projectId && hit.title);
  return { hits, totalHits: Number(data?.total_hits) || 0, loader, gameVersion, projectType };
}

export async function fetchModrinthProjectFile({ projectId, loader, gameVersion, kind = 'mod', fetchImpl = globalThis.fetch, download = true }) {
  if (!MOD_LOADERS.includes(loader) && (kind === 'mod' || kind === 'modpack')) return null;
  if (!['mod', 'resourcepack', 'shader', 'modpack'].includes(kind) || !projectId) return null;
  const params = new URLSearchParams({
    game_versions: JSON.stringify([gameVersion]),
  });
  if (kind === 'mod' || kind === 'modpack') params.set('loaders', JSON.stringify(loaderQuery(loader)));
  const versions = await requestJson(
    `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version?${params}`,
    fetchImpl,
  );
  if (!Array.isArray(versions) || versions.length === 0) return null;
  for (const version of versions) {
    if (!Array.isArray(version?.files) || version.files.length === 0) continue;
    const file = version.files.find((entry) => entry.primary) || version.files[0];
    let downloadUrl;
    try {
      downloadUrl = new URL(file.url);
    } catch {
      continue;
    }
    if (downloadUrl.protocol !== 'https:' || !['cdn.modrinth.com', 'cdn-raw.modrinth.com'].includes(downloadUrl.hostname)) continue;
    let filename = String(file.filename || `${projectId}.jar`).split(/[\\/]/).pop() || `${projectId}.jar`;
    if (kind === 'mod' && !filename.toLowerCase().endsWith('.jar')) filename += '.jar';
    if (kind === 'modpack' && !filename.toLowerCase().endsWith('.mrpack')) filename = `${filename.replace(/\.(zip|mrpack)$/i, '')}.mrpack`;
    if (kind === 'resourcepack' || kind === 'shader') {
      if (!filename.toLowerCase().endsWith('.zip')) filename += '.zip';
    }
    if (!download) {
      return {
        bytes: null,
        filename,
        versionNumber: String(version.version_number || ''),
        title: String(version.name || projectId),
        projectId: String(version.project_id || projectId),
        url: String(file.url),
      };
    }
    let response;
    try {
      response = await fetchImpl(file.url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) });
    } catch {
      continue;
    }
    if (!response.ok) continue;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 256 * 1024 * 1024) continue;
    return {
      bytes,
      filename,
      versionNumber: String(version.version_number || ''),
      title: String(version.name || projectId),
      projectId: String(version.project_id || projectId),
      url: String(file.url),
    };
  }
  return null;
}
