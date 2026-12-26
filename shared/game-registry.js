/**
 * Executable/process name → canonical English game name.
 *
 * Used for custom profiles (whose config name can be anything the user typed)
 * and as an edition hint for known presets. Keys are lowercase process file
 * names; values contain English-only display names.
 */
export const GAME_EXE_NAME_TABLE = Object.freeze({
  'genshinimpact.exe': { gameName: 'Genshin Impact', edition: 'global' },
  'yuanshen.exe': { gameName: 'Genshin Impact', edition: 'cn' },
  'starrail.exe': { gameName: 'Honkai: Star Rail', edition: '' },
  'zenlesszonezero.exe': { gameName: 'Zenless Zone Zero', edition: '' },
  'wuthering waves.exe': { gameName: 'Wuthering Waves', edition: '' },
  'arknightsendfield.exe': { gameName: 'Arknights: Endfield', edition: '' },
  'endfield.exe': { gameName: 'Arknights: Endfield', edition: '' },
  'toweroffantasy.exe': { gameName: 'Tower of Fantasy', edition: '' },
  'snowbreak.exe': { gameName: 'Snowbreak: Containment Zone', edition: '' },
  'honkaiimpact3.exe': { gameName: 'Honkai Impact 3rd', edition: '' },
  'punishinggrayraven.exe': { gameName: 'Punishing: Gray Raven', edition: '' },
  'nikke.exe': { gameName: 'Goddess of Victory: Nikke', edition: '' },
  'bluearchive.exe': { gameName: 'Blue Archive', edition: '' },
  'reverse1999.exe': { gameName: 'Reverse: 1999', edition: '' },
  'aethergazer.exe': { gameName: 'Aether Gazer', edition: '' },
  'infinitynikki.exe': { gameName: 'Infinity Nikki', edition: '' },
  'strinova.exe': { gameName: 'Strinova', edition: '' },
});

export function exeProcessName(exePath) {
  return String(exePath || '').split(/[\\/]/).pop()?.trim() || '';
}

export function lookupGameExe(exePathOrName) {
  const name = exeProcessName(exePathOrName).toLowerCase();
  return name ? GAME_EXE_NAME_TABLE[name] || null : null;
}

/** Make a readable English fallback from an unrecognized executable filename. */
export function englishGameNameFromExe(exePathOrName) {
  const name = exeProcessName(exePathOrName).replace(/\.exe$/i, '');
  if (!name) return 'Custom Game';
  const words = name
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  // Canonical game names are English-only; drop non-ASCII characters from a
  // custom executable stem rather than syncing a localized process name.
  const ascii = words.replace(/[^\x20-\x7E]+/g, ' ').replace(/\s+/g, ' ').trim();
  return ascii.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) || 'Custom Game';
}
