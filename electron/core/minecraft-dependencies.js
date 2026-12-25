/** Small dependency range helpers and Modrinth lookup used for missing prerequisites. */

export function compareMinecraftVersions(left, right) {
  const normalize = (value) => String(value || '').toLowerCase().replace(/^v/, '').split(/[^0-9a-z]+/).filter(Boolean);
  const a = normalize(left);
  const b = normalize(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index] ?? '0';
    const y = b[index] ?? '0';
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      const difference = Number(x) - Number(y);
      if (difference !== 0) return difference > 0 ? 1 : -1;
    } else if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return 0;
}

function parseInterval(range) {
  const text = String(range).trim();
  if (text.length < 3 || !['[', '('].includes(text[0]) || ![']', ')'].includes(text[text.length - 1])) return null;
  const inner = text.slice(1, -1);
  const comma = inner.indexOf(',');
  if (comma < 0) return null;
  return {
    lower: inner.slice(0, comma).trim(),
    upper: inner.slice(comma + 1).trim(),
    includeLower: text[0] === '[',
    includeUpper: text[text.length - 1] === ']',
  };
}

function inInterval(version, interval) {
  if (interval.lower) {
    const comparison = compareMinecraftVersions(version, interval.lower);
    if (comparison < 0 || (comparison === 0 && !interval.includeLower)) return false;
  }
  if (interval.upper) {
    const comparison = compareMinecraftVersions(version, interval.upper);
    if (comparison > 0 || (comparison === 0 && !interval.includeUpper)) return false;
  }
  return true;
}

/** Supports Maven intervals, semver comparators, ^, ~, wildcards and || alternatives. */
export function versionSatisfies(version, rawRange) {
  const value = String(version || '').trim();
  const range = String(rawRange || '').trim();
  if (!range || range === '*' || range.toLowerCase() === 'latest') return true;
  if (!value) return false;
  if (range.includes('||')) return range.split('||').some((part) => versionSatisfies(value, part.trim()));
  const intervalPattern = /[\[(][^\[\]()]*,[^\[\]()]*[\])]/g;
  if (/^[\[(]/.test(range) && intervalPattern.test(range)) {
    const intervals = range.match(intervalPattern) || [range];
    return intervals.some((interval) => {
      const parsed = parseInterval(interval);
      return parsed ? inInterval(value, parsed) : false;
    });
  }
  const parts = range.split(/\s+/).filter(Boolean);
  for (const part of parts) {
    let operator = '';
    let target = part;
    const prefix = /^(>=|<=|>|<|!=|=|\^|~)/.exec(part);
    if (prefix) {
      operator = prefix[1];
      target = part.slice(operator.length);
    }
    if (!target || target === '*') continue;
    if (target.includes('x') || target.includes('X') || target.includes('*')) {
      const wanted = target.split('.');
      const actual = value.split('.');
      for (let index = 0; index < wanted.length; index += 1) {
        if (wanted[index] === 'x' || wanted[index] === 'X' || wanted[index] === '*') break;
        if (actual[index] !== wanted[index]) return false;
      }
      continue;
    }
    const comparison = compareMinecraftVersions(value, target);
    if (operator === '>=' && comparison < 0) return false;
    if (operator === '>' && comparison <= 0) return false;
    if (operator === '<=' && comparison > 0) return false;
    if (operator === '<' && comparison >= 0) return false;
    if (operator === '!=' && comparison === 0) return false;
    if (operator === '=' && comparison !== 0) return false;
    if (!operator && comparison !== 0) return false;
    if (operator === '^') {
      const wanted = target.split('.').map((item) => Number.parseInt(item, 10)).filter(Number.isFinite);
      const actual = value.split('.').map((item) => Number.parseInt(item, 10)).filter(Number.isFinite);
      const major = wanted[0] || 0;
      if (comparison < 0) return false;
      if (major > 0 && actual[0] !== major) return false;
      if (major === 0 && wanted[1] !== undefined && actual[1] !== wanted[1]) return false;
    }
    if (operator === '~') {
      const wanted = target.split('.').map((item) => Number.parseInt(item, 10)).filter(Number.isFinite);
      const actual = value.split('.').map((item) => Number.parseInt(item, 10)).filter(Number.isFinite);
      const segments = wanted.length >= 3 ? 2 : 1;
      if (comparison < 0) return false;
      for (let index = 0; index < segments; index += 1) {
        if ((actual[index] || 0) !== (wanted[index] || 0)) return false;
      }
    }
  }
  return true;
}

const LOADER_FILTERS = {
  fabric: ['fabric'],
  quilt: ['quilt', 'fabric'],
  forge: ['forge'],
  neoforge: ['neoforge'],
};

/**
 * Look up a required MOD ID on Modrinth and return the JAR bytes of the first
 * release matching the loader, game version, and version range.
 */
export async function downloadModrinthDependency({ modId, range = '', loader, gameVersion, fetchImpl = globalThis.fetch }) {
  const loaders = LOADER_FILTERS[loader];
  if (!loaders || !modId || !gameVersion) return null;
  const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(modId)}/version?loaders=${encodeURIComponent(JSON.stringify(loaders))}&game_versions=${encodeURIComponent(JSON.stringify([gameVersion]))}`;
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Sytronic-Runner/0.6.12' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let versions;
  try {
    versions = await response.json();
  } catch {
    return null;
  }
  if (!Array.isArray(versions)) return null;
  const candidates = versions.filter((entry) => {
    if (!Array.isArray(entry?.files) || entry.files.length === 0) return false;
    if (!entry.version_number) return false;
    return versionSatisfies(entry.version_number, range);
  });
  if (candidates.length === 0) return null;
  const selected = candidates[0];
  const file = selected.files.find((item) => item.primary) || selected.files[0];
  if (!file?.url) return null;
  let fileUrl;
  try {
    fileUrl = new URL(file.url);
  } catch {
    return null;
  }
  if (!['cdn.modrinth.com', 'cdn-raw.modrinth.com'].includes(fileUrl.hostname) || fileUrl.protocol !== 'https:') return null;
  let fileResponse;
  try {
    fileResponse = await fetchImpl(file.url, {
      headers: { 'User-Agent': 'Sytronic-Runner/0.6.12' },
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return null;
  }
  if (!fileResponse.ok) return null;
  const bytes = Buffer.from(await fileResponse.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 256 * 1024 * 1024) return null;
  return {
    bytes,
    filename: String(file.filename || `${modId}.jar`),
    versionNumber: String(selected.version_number || ''),
    projectId: String(selected.project_id || ''),
    title: String(selected.name || modId),
  };
}
