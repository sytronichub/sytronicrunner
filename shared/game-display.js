/**
 * Human-readable game label for playtime rows and Hub presence.
 * Profile name first, then the actual game name from its preset; region is
 * appended only when the profile explicitly distinguishes CN or Global.
 */
export function gameDisplayLabel(profile, presets = [], fallbackName = '') {
  const name = String(profile?.name || fallbackName || 'Game').trim() || 'Game';
  const preset = Array.isArray(presets) ? presets.find((item) => item.id === profile?.presetId) : null;
  if (!preset?.name || profile?.presetId === 'sample') return name;
  const region = profile.edition === 'cn' ? 'CN' : profile.edition === 'global' ? 'Global' : '';
  const realName = `${preset.name}${region ? ` (${region})` : ''}`;
  if (name === realName) return name;
  if (name === preset.name) return realName;
  return `${name}（${realName}）`;
}
