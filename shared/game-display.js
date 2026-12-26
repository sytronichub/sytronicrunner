import { englishGameNameFromExe, exeProcessName, lookupGameExe } from './game-registry.js';

function normalizeEdition(value) {
  return value === 'cn' || value === 'global' ? value : '';
}

/**
 * Structured metadata synced with each play session / used by labels.
 * - profileName: the user's local configuration name (any language)
 * - gameName: canonical English game name (preset name or exe-name table)
 * - edition: 'cn' | 'global' | ''
 * - executableName: the selected game's process filename for custom profiles
 */
export function gameSessionInfo(profile, presets = []) {
  const profileName = String(profile?.name || 'Game').trim().slice(0, 80) || 'Game';
  const preset = Array.isArray(presets) ? presets.find((item) => item.id === profile?.presetId) : null;
  if (profile?.presetId === 'sample') {
    return { profileName, gameName: '', edition: '', executableName: '' };
  }
  const executableName = exeProcessName(profile?.exePath || '').slice(0, 120);
  const mapped = lookupGameExe(profile?.exePath || '');
  let edition = normalizeEdition(profile?.edition);
  let gameName = String(preset?.name || '').trim();
  if (!edition && mapped?.edition) edition = normalizeEdition(mapped.edition);
  if (!gameName || profile?.presetId === 'custom') {
    if (mapped?.gameName) gameName = mapped.gameName;
    else if (executableName) gameName = englishGameNameFromExe(executableName);
  }
  if (!gameName) gameName = 'Custom Game';
  return { profileName, gameName, edition, executableName };
}

/**
 * Human-readable game label for playtime rows and Hub presence.
 * Profile name first, then the actual game name from its preset or the custom
 * executable registry; region is appended only for CN / Global editions.
 */
export function gameDisplayLabel(profile, presets = [], fallbackName = '') {
  const info = gameSessionInfo(
    { ...(profile || {}), name: profile?.name || fallbackName || 'Game' },
    presets,
  );
  const name = info.profileName;
  const preset = Array.isArray(presets) ? presets.find((item) => item.id === profile?.presetId) : null;
  if (!info.gameName || profile?.presetId === 'sample' || (!preset?.name && !info.executableName)) return name;
  const region = info.edition === 'cn' ? 'CN' : info.edition === 'global' ? 'Global' : '';
  const realName = `${info.gameName}${region ? ` (${region})` : ''}`;
  if (name === realName) return name;
  if (name === info.gameName) return realName;
  return `${name}（${realName}）`;
}
