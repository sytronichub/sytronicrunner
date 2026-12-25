import fs from 'node:fs';
import path from 'node:path';
import { clampText, makeId, normalizeHex } from './util.js';
import { GAME_ACCENTS, presetById } from './presets.js';
import { findD3dxLoader } from './deploy.js';
import { listMinecraftVersions } from './minecraft.js';

const GAME_ARTS = new Set(['sample', 'jade', 'indigo', 'ember', 'tide', 'graphite']);

function requireAbsolute(value, label) {
  const resolved = path.resolve(String(value || '').trim());
  if (!String(value || '').trim() || !path.isAbsolute(String(value || '').trim())) {
    throw new Error(`${label} must be a full path.`);
  }
  return resolved;
}

function requireExecutable(value, label) {
  const resolved = requireAbsolute(value, label);
  if (path.extname(resolved).toLowerCase() !== '.exe') {
    throw new Error(`${label} must point to a Windows .exe file.`);
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`${label} was not found at that path.`);
  }
  if (!stat.isFile()) throw new Error(`${label} must point to a file.`);
  return resolved;
}

function requireDirectory(value, label) {
  const raw = String(value || '').trim();
  const resolved = path.resolve(raw);
  if (!raw || !path.isAbsolute(raw)) throw new Error(`${label} must be a full path.`);
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`${label} was not found at that path.`);
  }
  if (!stat.isDirectory()) throw new Error(`${label} must be a folder.`);
  return resolved;
}

/**
 * Turn the form payload into a complete, validated profile record.
 * The caller owns ID/time fields and persistence.
 */
export function buildProfileRecord(input, existing = null) {
  const name = clampText(input.name, 60);
  if (!name) throw new Error('Give this game profile a name.');

  const preset = presetById(input.presetId || existing?.presetId || 'custom');
  const isSample = input.presetId === 'sample' || existing?.presetId === 'sample';
  if (!isSample && preset?.id === 'minecraft') {
    const minecraftDir = requireDirectory(input.minecraftDir ?? existing?.minecraftDir, 'Minecraft game folder');
    const minecraftVersion = clampText(input.minecraftVersion ?? existing?.minecraftVersion, 80);
    if (!minecraftVersion) throw new Error('Select a Minecraft version or mod base.');
    const installed = listMinecraftVersions(minecraftDir);
    if (!installed.some((version) => version.id === minecraftVersion)) {
      throw new Error('That Minecraft version is not installed in the selected game folder.');
    }
    const minecraftIsolation = Boolean(input.minecraftIsolation ?? existing?.minecraftIsolation ?? true);
    const minecraftGameDir = minecraftIsolation
      ? path.join(minecraftDir, 'versions', minecraftVersion, 'sytronic')
      : minecraftDir;
    const rawMemory = Number(input.minecraftMemoryMB ?? existing?.minecraftMemoryMB ?? 2048);
    const minecraftMemoryMB = Number.isFinite(rawMemory) ? Math.min(32768, Math.max(512, Math.round(rawMemory))) : 2048;
    let javaPath = '';
    const rawJava = String(input.javaPath ?? existing?.javaPath ?? '').trim();
    if (rawJava) javaPath = requireExecutable(rawJava, 'Java executable');
    let accent = normalizeHex(input.accent, existing?.accent || preset.accent || GAME_ACCENTS[0]);
    let art = input.art || existing?.art || preset.art || 'jade';
    if (!GAME_ARTS.has(art)) art = 'jade';
    return {
      id: existing?.id || makeId('game'),
      name,
      presetId: 'minecraft',
      loaderFamily: 'MINECRAFT',
      exePath: '',
      gameDir: minecraftGameDir,
      loaderType: 'minecraft',
      loaderPath: '',
      loaderArgs: '',
      modsDir: path.join(minecraftGameDir, 'mods'),
      minecraftDir,
      minecraftVersion,
      minecraftIsolation,
      minecraftGameDir,
      minecraftMemoryMB,
      javaPath,
      accent,
      art,
      edition: null,
      isSample: false,
      createdAt: existing?.createdAt || new Date().toISOString(),
      lastPlayedAt: existing?.lastPlayedAt || null,
    };
  }

  const exePath = requireExecutable(input.exePath, 'Game executable');
  const gameDir = path.dirname(exePath);
  const loaderType =
    input.loaderType === '3dmigoto'
      ? '3dmigoto'
      : input.loaderType === 'custom'
        ? 'custom'
        : input.loaderType === 'none'
          ? 'none'
          : null;
  if (!loaderType) throw new Error('Choose how this profile should be launched.');

  let loaderPath = '';
  let loaderArgs = '';
  let modsDir = '';

  if (loaderType === '3dmigoto') {
    const loaderDirInput =
      input.loaderDir ||
      (existing?.loaderType === '3dmigoto' && existing.loaderPath ? path.dirname(existing.loaderPath) : '');
    const loaderDir = requireAbsolute(loaderDirInput, 'Loader folder');
    loaderPath = findD3dxLoader(loaderDir);
    modsDir = path.resolve(loaderDir, 'Mods');
  } else if (loaderType === 'custom') {
    loaderPath = requireExecutable(input.loaderPath, 'Launcher executable');
    if (!input.modsDir || !String(input.modsDir).trim()) {
      throw new Error('Choose the folder your launcher reads mods from.');
    }
    modsDir = requireAbsolute(input.modsDir, 'Mods folder');
    if (path.parse(modsDir).root.toLowerCase() === modsDir.toLowerCase()) {
      throw new Error('The mods folder cannot be a drive root. Choose a dedicated folder.');
    }
    loaderArgs = clampText(input.loaderArgs, 1000);
    if (/[\r\n\0]/.test(loaderArgs)) throw new Error('Launch arguments contain unsupported characters.');
  }

  const presetId = isSample ? 'sample' : preset?.id || 'custom';
  let accent = normalizeHex(input.accent, preset?.accent || existing?.accent || GAME_ACCENTS[0]);
  if (!input.accent && !existing?.accent && !preset) {
    let hash = 0;
    for (const character of name) hash = (hash * 33 + character.charCodeAt(0)) >>> 0;
    accent = GAME_ACCENTS[hash % GAME_ACCENTS.length];
  }
  let art = input.art || existing?.art || preset?.art || 'graphite';
  if (isSample) art = 'sample';
  if (!GAME_ARTS.has(art)) art = 'graphite';
  const editions = ['cn', 'global', 'unspecified'];
  let edition = isSample
    ? null
    : editions.includes(input.edition)
      ? input.edition
      : editions.includes(existing?.edition)
        ? existing.edition
        : 'unspecified';

  return {
    id: existing?.id || makeId('game'),
    name,
    presetId,
    loaderFamily: isSample
      ? 'SAMPLE'
      : preset?.loaderFamily || (loaderType === '3dmigoto' ? '3DMIGOTO' : loaderType === 'none' ? 'DIRECT' : 'CUSTOM'),
    exePath,
    gameDir,
    loaderType,
    loaderPath,
    loaderArgs,
    modsDir,
    accent,
    art,
    edition,
    isSample,
    createdAt: existing?.createdAt || new Date().toISOString(),
    lastPlayedAt: existing?.lastPlayedAt || null,
  };
}
