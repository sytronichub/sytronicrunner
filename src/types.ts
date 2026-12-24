export type LoaderType = '3dmigoto' | 'custom';
export type GameEdition = 'cn' | 'global' | 'unspecified';
export type Page = 'overview' | 'library' | 'activity' | 'settings';

export interface GameProfile {
  id: string;
  name: string;
  presetId: string;
  loaderFamily: string;
  exePath: string;
  gameDir: string;
  loaderType: LoaderType;
  loaderPath: string;
  loaderArgs: string;
  modsDir: string;
  accent: string;
  art: string;
  edition?: GameEdition | null;
  iconDataUrl?: string | null;
  imageDataUrl?: string | null;
  isSample?: boolean;
  createdAt: string;
  lastPlayedAt: string | null;
}

export interface Mod {
  id: string;
  profileId: string;
  name: string;
  author: string;
  version: string;
  category: string;
  description: string;
  enabled: boolean;
  sizeBytes: number;
  fileCount: number;
  installedAt: string;
  source: 'sample' | 'local';
}

export interface ActivityEntry {
  id: string;
  kind: 'profile' | 'mod' | 'launch' | 'system' | string;
  title: string;
  detail: string;
  at: string;
}

export interface Workspace {
  version: number;
  createdAt: string;
  activeProfileId: string | null;
  profiles: GameProfile[];
  mods: Mod[];
  activity: ActivityEntry[];
  settings: {
    language: 'system' | 'en' | 'zh-CN' | 'zh-TW' | 'ja' | 'ko';
    autoConfigureD3dx: boolean;
    closeBehavior: 'ask' | 'tray' | 'exit';
  };
}

export interface Preset {
  id: string;
  name: string;
  loaderFamily: string;
  exeNames: string[];
  accent: string;
  art: string;
  note: string;
  editionExeNames?: Partial<Record<GameEdition, string[]>>;
  iconDataUrl?: string | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  releaseName: string;
  htmlUrl: string;
  downloadUrl: string | null;
  assetName: string;
  assetSize: number | null;
  sha256: string | null;
  installable: boolean;
  publishedAt: string | null;
  available: boolean;
}

export interface UpdateProgress {
  phase: 'downloading' | 'installing' | 'cancelled';
  received?: number;
  total?: number | null;
}

export interface UpdateInstallResult {
  installing: boolean;
  cancelled?: boolean;
  version?: string;
  currentVersion?: string;
}

export interface RuntimeState {
  runningProfileIds: string[];
  dataDir: string;
  version: string;
  platform: string;
  systemLanguage: 'en' | 'zh-CN' | 'zh-TW' | 'ja' | 'ko';
}

export interface Bootstrap {
  workspace: Workspace;
  presets: Preset[];
  runtime: RuntimeState;
}

export interface ImportResult {
  cancelled?: boolean;
  added?: Mod[];
}

export interface SytronicBridge {
  bootstrap(): Promise<Bootstrap>;
  onState(callback: (state: Bootstrap) => void): () => void;
  onCloseRequest(callback: () => void): () => void;
  resolveCloseAction(input: { action: 'tray' | 'exit'; remember: boolean }): Promise<boolean>;

  pickExecutable(options?: { title?: string }): Promise<string | null>;
  pickFolder(options?: { title?: string; defaultPath?: string }): Promise<string | null>;
  importMods(profileId: string, kind: 'folder' | 'zip'): Promise<ImportResult>;

  createGame(input: Record<string, unknown>): Promise<GameProfile>;
  updateGame(profileId: string, input: Record<string, unknown>): Promise<GameProfile>;
  deleteGame(profileId: string): Promise<void>;
  setActiveGame(profileId: string): Promise<void>;

  toggleMod(modId: string, enabled: boolean): Promise<Mod>;
  removeMod(modId: string): Promise<void>;

  launchProfile(profileId: string): Promise<{ profileId: string; pid: number; staged: number; mode: string }>;

  updateSettings(patch: Partial<Workspace['settings']>): Promise<void>;
  openDataFolder(): Promise<boolean>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  openUpdateRelease(url: string): Promise<boolean>;
  installUpdate(version: string): Promise<UpdateInstallResult>;
  pauseUpdate(): Promise<{ paused: boolean }>;
  resumeUpdate(): Promise<{ paused: boolean }>;
  cancelUpdate(): Promise<{ cancelling: boolean }>;
  onUpdateProgress(callback: (progress: UpdateProgress) => void): () => void;
}

declare global {
  interface Window {
    sytronic: SytronicBridge;
  }
}
