import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { ensureDir, isPathInside, relativeSafe } from './util.js';

export const ARCHIVE_LIMITS = {
  maxFiles: 5000,
  maxTotalBytes: 512 * 1024 * 1024,
  maxSingleBytes: 256 * 1024 * 1024,
};

function normalizedEntryName(name) {
  const normalized = String(name).replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').some((part) => part === '..')
  ) {
    throw new Error('The archive contains an unsafe file path.');
  }
  return normalized;
}

/**
 * Read a zip archive into a plain relative-path -> bytes map.
 * Rejects traversal paths before expanding anything.
 */
export function readZipEntries(buffer) {
  const raw = unzipSync(new Uint8Array(buffer), {
    filter(file) {
      if (file.name.endsWith('/')) return false;
      normalizedEntryName(file.name);
      return true;
    },
  });
  const entries = new Map();
  let total = 0;
  let count = 0;
  for (const [rawName, data] of Object.entries(raw)) {
    if (rawName.endsWith('/')) continue;
    const name = normalizedEntryName(rawName);
    if (name.startsWith('__MACOSX/') || path.posix.basename(name) === '.DS_Store') continue;
    count += 1;
    total += data.byteLength;
    if (count > ARCHIVE_LIMITS.maxFiles) throw new Error('The archive contains too many files.');
    if (data.byteLength > ARCHIVE_LIMITS.maxSingleBytes) {
      throw new Error('The archive contains a file that is too large.');
    }
    if (total > ARCHIVE_LIMITS.maxTotalBytes) {
      throw new Error('The archive expands beyond the 512 MB import limit.');
    }
    entries.set(name, Buffer.from(data));
  }
  if (entries.size === 0) throw new Error('The archive is empty.');
  return entries;
}

export function readFolderEntries(root) {
  const resolvedRoot = path.resolve(root);
  const stat = fs.statSync(resolvedRoot);
  if (!stat.isDirectory()) throw new Error('Select a folder to import.');
  const entries = new Map();
  let total = 0;
  let count = 0;

  const visit = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name === '__MACOSX' || item.name === '.DS_Store') continue;
      const full = path.join(dir, item.name);
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) {
        visit(full);
      } else if (item.isFile()) {
        const fileStat = fs.statSync(full);
        count += 1;
        total += fileStat.size;
        if (count > ARCHIVE_LIMITS.maxFiles) throw new Error('The folder contains too many files.');
        if (fileStat.size > ARCHIVE_LIMITS.maxSingleBytes) {
          throw new Error('The folder contains a file that is too large.');
        }
        if (total > ARCHIVE_LIMITS.maxTotalBytes) {
          throw new Error('The folder is larger than the 512 MB import limit.');
        }
        const relative = path.relative(resolvedRoot, full).replace(/\\/g, '/');
        entries.set(relative, fs.readFileSync(full));
      }
    }
  };
  visit(resolvedRoot);
  if (entries.size === 0) throw new Error('The selected folder is empty.');
  return entries;
}

/**
 * A 3DMigoto mod is a folder with mod.ini at its root. Archives may hold one
 * mod at the root, one wrapped mod, or a pack of mod folders.
 */
export function splitModUnits(entries) {
  if (entries.has('mod.ini')) {
    return [{ name: 'Imported mod', files: entries }];
  }

  let candidates = [...entries.keys()]
    .filter((name) => name === 'mod.ini' || name.endsWith('/mod.ini'))
    .map((name) => {
      const prefix = name.slice(0, -'mod.ini'.length);
      const parts = prefix.split('/').filter(Boolean);
      return { prefix, name: parts.at(-1) || 'Imported mod', depth: parts.length };
    })
    .filter((candidate) => candidate.prefix.length > 0);

  if (candidates.length === 0) {
    throw new Error('No mod.ini was found. A 3DMigoto mod needs a mod.ini at its root.');
  }

  // Prefer the shallowest mod.ini files when one mod happens to contain another.
  candidates.sort((a, b) => a.prefix.length - b.prefix.length || a.prefix.localeCompare(b.prefix));
  const roots = [];
  for (const candidate of candidates) {
    if (roots.some((root) => candidate.prefix.startsWith(root.prefix))) continue;
    roots.push(candidate);
  }

  return roots.map((root) => {
    const files = new Map();
    for (const [name, data] of entries) {
      if (!name.startsWith(root.prefix)) continue;
      const relative = name.slice(root.prefix.length);
      if (relative) files.set(relative, data);
    }
    return { name: root.name, files };
  });
}

export function writeEntries(baseDir, files) {
  ensureDir(baseDir);
  for (const [name, data] of files) {
    const target = relativeSafe(baseDir, name);
    if (!isPathInside(baseDir, target)) {
      throw new Error('Refusing to write outside the mod folder.');
    }
    ensureDir(path.dirname(target));
    fs.writeFileSync(target, data);
  }
}

export function analyzeEntries(files) {
  let sizeBytes = 0;
  for (const data of files.values()) sizeBytes += data.byteLength;
  return { sizeBytes, fileCount: files.size };
}

export function parseModIni(buffer) {
  const text = Buffer.from(buffer)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .slice(0, 200_000);
  const result = {};
  const fields = new Map([
    ['title', 'name'],
    ['name', 'name'],
    ['author', 'author'],
    ['version', 'version'],
    ['description', 'description'],
  ]);
  const metadataSections = new Set(['info', 'metadata', 'meta', 'modinfo', 'mod info', 'about']);
  let section = '';
  for (const rawLine of text.split(/\r?\n/).slice(0, 400)) {
    const line = rawLine.trim();
    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch) {
      section = sectionMatch[1].trim().toLowerCase();
      continue;
    }
    let match = /^;\s*(Name|Title|Author|Version|Description)\s*:\s*(.+?)\s*$/i.exec(line);
    if (!match && metadataSections.has(section)) {
      // Some mods keep their information in an [Info] / [Metadata] section
      // using ordinary INI key=value lines instead of header comments.
      match = /^(Name|Title|Author|Version|Description)\s*=\s*(.*?)\s*$/i.exec(line);
    }
    if (!match) continue;
    const mapped = fields.get(match[1].toLowerCase());
    if (!mapped || result[mapped]) continue;
    const value = match[2].replace(/^(["'])(.*)\1$/, '$2').trim();
    if (value) result[mapped] = value.slice(0, 240);
  }
  return result;
}
