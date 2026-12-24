import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, isPathInside, readJson, slugify, writeJsonAtomic } from './util.js';

const DEPLOY_PREFIX = 'syt_';

export function readDeployment(dataDir, profileId) {
  return readJson(path.join(dataDir, 'deploy', `${profileId}.json`), null);
}

/**
 * Remove only entries that Sytronic Runner recorded as its own. User mods in
 * the same folder are never touched.
 */
export function clearManagedDeployment(dataDir, profile) {
  const recordFile = path.join(dataDir, 'deploy', `${profile.id}.json`);
  const record = readJson(recordFile, null);
  if (!record) return { removed: 0 };

  const modsDir = record.modsDir || profile.modsDir;
  let removed = 0;
  for (const entry of record.entries || []) {
    if (!entry?.name || !entry.name.startsWith(DEPLOY_PREFIX)) continue;
    if (!modsDir) continue;
    const target = path.resolve(modsDir, entry.name);
    if (!isPathInside(modsDir, target)) continue;
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink() || stat.isDirectory() || stat.isFile()) {
        fs.rmSync(target, { recursive: true, force: true });
        removed += 1;
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  fs.rmSync(recordFile, { force: true });
  return { removed };
}

/**
 * Link every armed mod into the loader's Mods directory. Junctions are used
 * on Windows so the user's local mod library stays in one place. A copy is
 * used only when the OS refuses link creation.
 */
export function stageMods({ dataDir, profile, mods }) {
  ensureDir(profile.modsDir);
  clearManagedDeployment(dataDir, profile);

  const record = {
    profileId: profile.id,
    modsDir: path.resolve(profile.modsDir),
    updatedAt: new Date().toISOString(),
    entries: [],
  };
  const recordFile = path.join(dataDir, 'deploy', `${profile.id}.json`);
  const armed = mods.filter((mod) => mod.enabled);

  try {
    for (const mod of armed) {
      const source = path.resolve(dataDir, 'library', profile.id, mod.id);
      if (!fs.existsSync(source)) {
        throw new Error(`"${mod.name}" is missing from the local library. Re-import it and try again.`);
      }

      let name = `${DEPLOY_PREFIX}${slugify(mod.name).slice(0, 30)}_${mod.id.slice(-4)}`;
      let target = path.join(profile.modsDir, name);
      let suffix = 2;
      while (fs.existsSync(target)) {
        name = `${DEPLOY_PREFIX}${slugify(mod.name).slice(0, 30)}_${mod.id.slice(-4)}_${suffix}`;
        target = path.join(profile.modsDir, name);
        suffix += 1;
      }

      let mode = process.platform === 'win32' ? 'junction' : 'copy';
      if (process.platform === 'win32') {
        try {
          fs.symlinkSync(source, target, 'junction');
        } catch {
          fs.cpSync(source, target, { recursive: true, force: false });
          mode = 'copy';
        }
      } else {
        try {
          fs.symlinkSync(source, target, 'dir');
          mode = 'symlink';
        } catch {
          fs.cpSync(source, target, { recursive: true, force: false });
          mode = 'copy';
        }
      }

      record.entries.push({ name, source, modId: mod.id, mode });
      // Persist after every entry so a partial run is still reversible.
      writeJsonAtomic(recordFile, record);
    }
  } catch (error) {
    // Keep the record for the entries that were made, then report the failure.
    writeJsonAtomic(recordFile, record);
    throw error;
  }

  record.updatedAt = new Date().toISOString();
  writeJsonAtomic(recordFile, record);
  return {
    staged: record.entries.length,
    mode: record.entries.some((entry) => entry.mode === 'copy') ? 'copy' : 'link',
    entries: record.entries,
  };
}

export function findD3dxLoader(loaderDir) {
  if (!fs.existsSync(loaderDir) || !fs.statSync(loaderDir).isDirectory()) {
    throw new Error('The 3DMigoto loader folder does not exist.');
  }
  const executables = fs
    .readdirSync(loaderDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
    .map((entry) => entry.name);
  const preferred = ['3dmigoto loader.exe', '3dmigotoloader.exe', '3dmigoto_loader.exe'];
  for (const wanted of preferred) {
    const found = executables.find((name) => name.toLowerCase() === wanted);
    if (found) return path.join(loaderDir, found);
  }
  const fuzzy = executables.find((name) => /3dmigoto.*loader|loader.*3dmigoto/i.test(name));
  if (fuzzy) return path.join(loaderDir, fuzzy);
  throw new Error('No 3DMigoto loader executable was found in that folder. Select the folder that contains 3DMigoto Loader.exe.');
}

function getSection(lines, sectionName) {
  const header = new RegExp(`^\\s*\\[${sectionName}\\]\\s*$`, 'i');
  const start = lines.findIndex((line) => header.test(line));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[[^\]]+\]\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

function setKey(lines, sectionName, key, value, options = {}) {
  const { activateCommented = false, matchValue = null, insertOnly = false } = options;
  let bounds = getSection(lines, sectionName);
  if (!bounds) {
    if (lines.length > 0 && lines.at(-1).trim() !== '') lines.push('');
    lines.push(`[${sectionName}]`);
    lines.push(`${key} = ${value}`);
    lines.push('');
    return;
  }

  const activePattern = new RegExp(`^(\\s*)${key}\\s*=`);
  if (!insertOnly) {
    for (let i = bounds.start + 1; i < bounds.end; i += 1) {
      if (activePattern.test(lines[i])) {
        lines[i] = `${key} = ${value}`;
        return;
      }
    }
  }

  if (activateCommented) {
    const commentedPattern = new RegExp(`^\\s*;\\s*${key}\\s*=\\s*(.*?)\\s*$`, 'i');
    for (let i = bounds.start + 1; i < bounds.end; i += 1) {
      const match = commentedPattern.exec(lines[i]);
      if (!match) continue;
      if (matchValue && match[1].trim().toLowerCase() !== matchValue.toLowerCase()) continue;
      lines[i] = `${key} = ${value}`;
      return;
    }
  }

  lines.splice(bounds.start + 1, 0, `${key} = ${value}`);
}

/**
 * Make a 3DMigoto loader point at this profile's executable and make sure the
 * default Mods folder is read. The original ini is kept once as a backup.
 */
export function patchD3dxIni(iniPath, { exePath }) {
  if (!fs.existsSync(iniPath)) {
    throw new Error('d3dx.ini was not found next to the loader. Check that this is a complete 3DMigoto installation.');
  }
  const original = fs.readFileSync(iniPath, 'utf8');
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  const lines = original.split(/\r?\n/);

  setKey(lines, 'Loader', 'target', exePath);
  setKey(lines, 'Loader', 'launch', exePath);

  // Enable the conventional "include_recursive = Mods" entry, whether it is
  // absent, commented out, or already live with another include.
  const include = getSection(lines, 'Include');
  if (!include) {
    setKey(lines, 'Include', 'include_recursive', 'Mods');
  } else {
    const hasMods = lines
      .slice(include.start + 1, include.end)
      .some((line) => /^\s*include_recursive\s*=\s*Mods\s*$/i.test(line));
    if (!hasMods) {
      setKey(lines, 'Include', 'include_recursive', 'Mods', {
        activateCommented: true,
        matchValue: 'Mods',
        insertOnly: true,
      });
    }
  }

  const next = lines.join(newline);
  if (next === original) return { changed: false, backupPath: null };

  const backupPath = `${iniPath}.sytronic-orig`;
  if (!fs.existsSync(backupPath)) fs.copyFileSync(iniPath, backupPath);
  const temp = `${iniPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, next, 'utf8');
  fs.renameSync(temp, iniPath);
  return { changed: true, backupPath };
}

export { DEPLOY_PREFIX };
