export interface GameDisplayPreset {
  id: string;
  name: string;
}

export interface GameDisplayProfile {
  name?: string;
  presetId?: string;
  edition?: string | null;
  exePath?: string;
}

export interface GameSessionInfo {
  profileName: string;
  gameName: string;
  edition: '' | 'cn' | 'global';
  executableName: string;
}

export function gameSessionInfo(
  profile: GameDisplayProfile | null | undefined,
  presets?: GameDisplayPreset[],
): GameSessionInfo;

export function gameDisplayLabel(
  profile: GameDisplayProfile | null | undefined,
  presets?: GameDisplayPreset[],
  fallbackName?: string,
): string;
