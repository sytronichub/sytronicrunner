export interface GameDisplayPreset {
  id: string;
  name: string;
}

export interface GameDisplayProfile {
  name?: string;
  presetId?: string;
  edition?: string | null;
}

export function gameDisplayLabel(
  profile: GameDisplayProfile | null | undefined,
  presets?: GameDisplayPreset[],
  fallbackName?: string,
): string;
