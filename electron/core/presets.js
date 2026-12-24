export const PRESETS = [
  {
    id: 'genshin',
    name: 'Genshin Impact',
    loaderFamily: 'GIMI',
    exeNames: ['GenshinImpact.exe', 'YuanShen.exe'],
    // Only Genshin ships a distinct executable name per client edition.
    // Other presets accept the user's edition choice as profile metadata.
    editionExeNames: {
      cn: ['YuanShen.exe'],
      global: ['GenshinImpact.exe'],
    },
    accent: '#6F9C87',
    art: 'jade',
    note: 'Pair with GIMI through the 3DMigoto loader or an XXMI launcher.',
  },
  {
    id: 'starrail',
    name: 'Honkai: Star Rail',
    loaderFamily: 'SRMI',
    exeNames: ['StarRail.exe'],
    accent: '#7785B8',
    art: 'indigo',
    note: 'Pair with SRMI through the 3DMigoto loader or an XXMI launcher.',
  },
  {
    id: 'zzz',
    name: 'Zenless Zone Zero',
    loaderFamily: 'ZZMI',
    exeNames: ['ZenlessZoneZero.exe'],
    accent: '#D47A50',
    art: 'ember',
    note: 'Pair with ZZMI through the 3DMigoto loader or an XXMI launcher.',
  },
  {
    id: 'wuwa',
    name: 'Wuthering Waves',
    loaderFamily: 'WWMI',
    // Client-Win64-Shipping.exe is shared by many Unreal titles, so only the
    // distinctive name is auto-detected. Pick the preset manually for the rest.
    exeNames: ['Wuthering Waves.exe'],
    accent: '#5C8C99',
    art: 'tide',
    note: 'Pair with WWMI through the 3DMigoto loader or an XXMI launcher.',
  },
  {
    id: 'minecraft',
    name: 'Minecraft',
    loaderFamily: 'MINECRAFT',
    exeNames: [],
    accent: '#5B8C5A',
    art: 'jade',
    note: 'Minecraft: Java Edition. Choose a .minecraft folder and an installed version or mod loader.',
  },
];

export const ACCENTS = [
  '#B77A46',
  '#6F8C7B',
  '#7C80A8',
  '#B76658',
  '#598894',
  '#8A7C68',
];

export const MOD_ARTS = ['dusk', 'petal', 'mint', 'sand', 'slate', 'ember', 'indigo', 'jade'];

export const GAME_ACCENTS = ['#B77A46', '#6F8C7B', '#7C80A8', '#B76658', '#598894', '#6D747A'];

export function artForName(name) {
  const text = String(name || '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return {
    art: MOD_ARTS[hash % MOD_ARTS.length],
    accent: ACCENTS[hash % ACCENTS.length],
  };
}

export function presetById(id) {
  return PRESETS.find((preset) => preset.id === id) || null;
}

export function presetFromExePath(exePath) {
  const name = String(exePath || '').split(/[\\/]/).pop()?.toLowerCase();
  if (!name) return null;
  return PRESETS.find((preset) => preset.exeNames.some((item) => item.toLowerCase() === name)) || null;
}

export function editionForExe(preset, exePath) {
  const name = String(exePath || '').split(/[\\/]/).pop()?.toLowerCase();
  if (!name || !preset?.editionExeNames) return null;
  for (const edition of ['cn', 'global']) {
    const names = preset.editionExeNames[edition];
    if (Array.isArray(names) && names.some((item) => item.toLowerCase() === name)) return edition;
  }
  return null;
}
