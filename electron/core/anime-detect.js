import fs from 'node:fs';
import path from 'node:path';
import { findD3dxLoader } from './deploy.js';

const FAMILIES = {
  genshin: 'GIMI',
  starrail: 'SRMI',
  zzz: 'ZZMI',
  wuwa: 'WWMI',
};

function existingFile(...parts) {
  const candidate = path.join(...parts);
  try {
    return fs.statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}

function existingDir(...parts) {
  const candidate = path.join(...parts);
  try {
    return fs.statSync(candidate).isDirectory() ? candidate : null;
  } catch {
    return null;
  }
}

function loaderInDir(directory, family) {
  const ini = existingFile(directory, 'd3dx.ini') || existingFile(directory, `${family}.ini`) || (() => {
    try {
      return fs.readdirSync(directory).map((name) => existingFile(directory, name)).find((file) => file && file.toLowerCase().endsWith('.ini'));
    } catch {
      return null;
    }
  })();
  if (!ini) return null;
  try {
    const loader = findD3dxLoader(directory);
    return { mode: '3dmigoto', loaderDir: directory, loaderPath: '', loaderArgs: '', modsDir: path.join(directory, 'Mods'), label: `${family} · 3DMigoto` };
  } catch {
    return null;
  }
}

/**
 * Detects common XXMI Launcher and 3DMigoto installations for anime-game presets.
 * The user can always override the suggested paths in the profile editor.
 */
export function detectAnimeLoader({ presetId, exePath = '', env = process.env } = {}) {
  const family = FAMILIES[presetId];
  if (!family) return null;
  const roots = [];
  if (exePath && path.isAbsolute(String(exePath))) {
    let directory = path.dirname(String(exePath));
    for (let depth = 0; depth < 4; depth += 1) {
      roots.push(directory, path.join(directory, 'XXMI'), path.join(directory, 'XXMI Launcher'), path.join(directory, 'Modding'));
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }
  for (const root of [
    env.APPDATA && path.join(env.APPDATA, 'XXMI Launcher'),
    env.APPDATA && path.join(env.APPDATA, 'XXMI'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'XXMI Launcher'),
    env.USERPROFILE && path.join(env.USERPROFILE, 'XXMI Launcher'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'XXMI Launcher'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'XXMI Launcher'),
  ]) {
    if (root) roots.push(root);
  }
  const seen = new Set();
  for (const root of roots) {
    const key = path.resolve(root).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (!existingDir(root)) continue;
    for (const xxmi of [
      existingFile(root, 'Resources', 'Bin', 'XXMI Launcher.exe'),
      existingFile(root, 'XXMI Launcher.exe'),
      existingFile(root, 'Bin', 'XXMI Launcher.exe'),
    ]) {
      if (xxmi) {
        return {
          mode: 'custom',
          loaderDir: '',
          loaderPath: xxmi,
          loaderArgs: `--nogui --xxmi ${family}`,
          modsDir: path.join(root, family, 'Mods'),
          label: `XXMI Launcher · ${family}`,
        };
      }
    }
    for (const familyDir of [path.join(root, family), root, path.join(root, 'XXMI', family)]) {
      if (!existingDir(familyDir)) continue;
      const suggestion = loaderInDir(familyDir, family);
      if (suggestion) return suggestion;
    }
  }
  return null;
}
