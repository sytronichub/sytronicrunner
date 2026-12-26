export type LoaderType = '3dmigoto' | 'custom' | 'minecraft' | 'none';
export type GameEdition = 'cn' | 'global' | 'unspecified';
export type Page = 'overview' | 'library' | 'activity' | 'settings' | 'minecraftProfile' | 'cloud';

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
  minecraftDir?: string;
  minecraftVersion?: string;
  javaPath?: string;
  minecraftIsolation?: boolean;
  minecraftGameDir?: string;
  minecraftMemoryMB?: number;
  iconDataUrl?: string | null;
  imageDataUrl?: string | null;
  iconSource?: 'custom' | 'preset' | 'exe' | 'none';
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
  fileName?: string;
  minecraftKind?: 'mod' | 'resourcepack' | 'shader';
  modId?: string;
  modLoaders?: string[];
  requiredMods?: string[];
  modRequirements?: { id: string; range: string }[];
  optionalMods?: { id: string; range: string }[];
  incompatibleMods?: { id: string; range: string }[];
  mcVersion?: string;
  modrinthProjectId?: string;
  modrinthProjectType?: 'mod' | 'resourcepack' | 'shader';
  modrinthVersionNumber?: string;
}

export interface ActivityEntry {
  id: string;
  kind: 'profile' | 'mod' | 'launch' | 'system' | string;
  title: string;
  detail: string;
  at: string;
  profileId?: string | null;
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
    gameLaunchBehavior: 'hide' | 'minimize' | 'keep';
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
  releaseNotes: string;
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
  minecraftAccount: MinecraftAccount | null;
  minecraftMode: MinecraftAccountMode;
  minecraftLocalAccount: MinecraftLocalAccount | null;
  cloud: CloudAccountState;
  playtime: PlaytimePublicState;
}

export interface CloudUser {
  id: number;
  displayName: string;
  email: string;
}

export interface CloudAccountState {
  signedIn: boolean;
  user: CloudUser | null;
  expiresAt: string | null;
  hub: CloudHubSummary;
  signInMethod: 'microsoft' | 'hub' | null;
  microsoftLinked: boolean | null;
  avatarDataUrl: string | null;
}

export interface CloudHubAccount {
  uid: number;
  username: string;
  nickname: string;
  avatarUrl: string | null;
}

export interface CloudHubSummary {
  linked: boolean;
  hub: CloudHubAccount | null;
  sharing: { playtime: boolean; status: boolean };
  linkedAt: string | null;
}

export interface CloudHubAuthStart {
  pollToken: string;
  expiresAt: string;
}

export type CloudHubAuthPoll =
  | { status: 'pending' | 'expired' }
  | { status: 'error'; error: string }
  | {
      status: 'success';
      token?: string;
      expiresAt?: string;
      user?: CloudUser;
      hub: CloudHubSummary;
      signInMethod?: 'hub' | 'microsoft';
      microsoftLinked?: boolean;
    };

export interface CloudLoginPrompt {
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
}

export type CloudLoginPoll =
  | { status: 'pending' | 'slow_down' | 'expired' | 'declined' }
  | { status: 'success'; account: CloudUser };

export interface CloudGameSummary {
  profileId: string;
  gameName: string;
  profileName: string;
  edition: string;
  executableName: string;
  deviceName: string;
  totalSeconds: number;
  sessions: number;
  lastPlayedAt: string | null;
}

export interface CloudBackupSummary {
  id: string;
  name: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

export interface CloudOverview {
  user: CloudUser;
  playtime: {
    totalSeconds: number;
    games: CloudGameSummary[];
  };
  backups: CloudBackupSummary[];
  hub: CloudHubSummary;
  signInMethod: 'microsoft' | 'hub';
  microsoftLinked: boolean;
}

export interface PlaytimeActive {
  profileId: string;
  gameName: string;
  startedAt: string;
  lastSeenAt: string;
}

export interface PlaytimePublicState {
  totalSeconds: number;
  games: { profileId: string; gameName: string; totalSeconds: number }[];
  active: PlaytimeActive[];
  pendingCount: number;
}

export interface MinecraftAccount {
  id: string;
  name: string;
  mode: MinecraftAccountMode;
  serverName?: string;
  serverUrl?: string;
}

export type MinecraftAccountMode = 'online' | 'offline' | 'authlib';

export interface MinecraftAccountSummary {
  key: string;
  kind: MinecraftAccountMode;
  name: string;
  id: string;
  serverName?: string;
  serverUrl?: string;
}

export interface MinecraftAccountsView {
  accounts: MinecraftAccountSummary[];
  activeKey: string;
  mode: MinecraftAccountMode;
}

export interface MinecraftLocalAccount {
  username: string;
  skinPath: string;
}

export type MinecraftLoaderType = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'forge-optifine' | 'neoforge' | 'liteloader' | 'optifine';

export interface MinecraftVersionInfo {
  id: string;
  type: string;
  loader: 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge' | 'liteloader' | 'optifine';
  inheritsFrom: string | null;
  releaseTime: string | null;
}

export interface ModrinthSearchHit {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  iconUrl: string | null;
  categories: string[];
  versions: string[];
}

export interface ModrinthSearchResult {
  hits: ModrinthSearchHit[];
  totalHits: number;
  loader: string;
  gameVersion: string;
  projectType?: string;
}

export interface MinecraftLoginPrompt {
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface MinecraftProfileInfo {
  id: string;
  name: string;
  mode: MinecraftAccountMode;
  skin: { state: string; url: string; dataUrl: string | null } | null;
}

export interface MinecraftManifestVersion {
  id: string;
  type: string;
  url: string;
  time: string | null;
  releaseTime: string | null;
}

export interface MinecraftManifest {
  latest: { release?: string; snapshot?: string };
  versions: MinecraftManifestVersion[];
}

export interface MinecraftDownloadProgress {
  phase:
    | 'manifest'
    | 'client'
    | 'libraries'
    | 'asset-index'
    | 'assets'
    | 'done'
    | 'loader-libraries'
    | 'loader-download'
    | 'installer'
    | 'java-download'
    | 'java-extract';
  current: number;
  total: number;
  label?: string;
  bytesReceived?: number;
  bytesTotal?: number;
  bytesPerSecond?: number;
}

export type MinecraftLoginPoll =
  | { status: 'pending' | 'slow_down' | 'expired' | 'declined' }
  | { status: 'success'; account: MinecraftAccount };

export interface Bootstrap {
  workspace: Workspace;
  presets: Preset[];
  runtime: RuntimeState;
}

export interface ImportResult {
  cancelled?: boolean;
  added?: Mod[];
}

export interface AnimeLoaderSuggestion {
  mode: 'custom' | '3dmigoto';
  loaderDir: string;
  loaderPath: string;
  loaderArgs: string;
  modsDir: string;
  label: string;
}

export interface SytronicBridge {
  bootstrap(): Promise<Bootstrap>;
  onState(callback: (state: Bootstrap) => void): () => void;
  onCloseRequest(callback: () => void): () => void;
  resolveCloseAction(input: { action: 'tray' | 'exit'; remember: boolean }): Promise<boolean>;

  pickExecutable(options?: { title?: string }): Promise<string | null>;
  pickFolder(options?: { title?: string; defaultPath?: string }): Promise<string | null>;
  pickGameIcon(): Promise<string | null>;
  setGameIcon(profileId: string, dataUrl: string): Promise<boolean>;
  clearGameIcon(profileId: string): Promise<boolean>;
  importMods(profileId: string, kind: 'folder' | 'zip'): Promise<ImportResult>;

  createGame(input: Record<string, unknown>): Promise<GameProfile>;
  updateGame(profileId: string, input: Record<string, unknown>): Promise<GameProfile>;
  deleteGame(profileId: string): Promise<void>;
  deleteGames(profileIds: string[]): Promise<string[]>;
  duplicateGames(profileIds: string[]): Promise<GameProfile[]>;
  setActiveGame(profileId: string): Promise<void>;

  toggleMod(modId: string, enabled: boolean): Promise<Mod>;
  removeMod(modId: string): Promise<void>;

  launchProfile(
    profileId: string,
    options?: { clean?: boolean },
  ): Promise<{ profileId: string; pid: number; staged: number; mode: string }>;

  updateSettings(patch: Partial<Workspace['settings']>): Promise<void>;
  openDataFolder(): Promise<boolean>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  openUpdateRelease(url: string): Promise<boolean>;
  copyText(text: string): Promise<boolean>;
  openFeedback(): Promise<boolean>;
  cloudLoginStart(): Promise<CloudLoginPrompt>;
  cloudLoginPoll(): Promise<CloudLoginPoll>;
  cloudLoginCancel(): Promise<boolean>;
  cloudOpenLogin(): Promise<boolean>;
  cloudLogout(): Promise<boolean>;
  cloudMicrosoftLinkStart(): Promise<CloudLoginPrompt>;
  cloudMicrosoftLinkPoll(): Promise<CloudLoginPoll>;
  cloudMicrosoftLinkCancel(): Promise<boolean>;
  cloudMicrosoftUnlink(): Promise<CloudOverview & { ok: boolean; changed?: boolean }>;
  cloudHubLoginStart(): Promise<CloudHubAuthStart>;
  cloudHubLinkStart(): Promise<CloudHubAuthStart>;
  cloudHubAuthPoll(pollToken: string): Promise<CloudHubAuthPoll>;
  cloudHubSharingSet(patch: { sharePlaytime: boolean; shareStatus: boolean }): Promise<{ hub: CloudHubSummary }>;
  cloudHubUnlink(): Promise<{ ok: boolean; hub: CloudHubSummary }>;
  cloudOverview(): Promise<CloudOverview>;
  cloudBackupCreate(): Promise<CloudBackupSummary>;
  cloudBackupRestore(backupId: string): Promise<{ restoredProfiles: number }>;
  cloudBackupDelete(backupId: string): Promise<boolean>;
  cloudDeleteAccount(): Promise<boolean>;
  installUpdate(version: string): Promise<UpdateInstallResult>;
  pauseUpdate(): Promise<{ paused: boolean }>;
  resumeUpdate(): Promise<{ paused: boolean }>;
  cancelUpdate(): Promise<{ cancelling: boolean }>;
  onUpdateProgress(callback: (progress: UpdateProgress) => void): () => void;

  scanMinecraftVersions(gameDir: string): Promise<MinecraftVersionInfo[]>;
  minecraftModrinthContext(profileId: string): Promise<{ loader: string; gameVersion: string }>;
  searchModrinth(input: { query?: string; loader: string; gameVersion: string; projectType?: 'mod' | 'resourcepack' | 'shader' | 'modpack'; limit?: number; offset?: number }): Promise<ModrinthSearchResult>;
  installModrinthMod(profileId: string, projectId: string, projectType?: 'mod' | 'resourcepack' | 'shader' | 'modpack'): Promise<{ added: Mod[]; optionalSkipped?: number }>;
  checkMinecraftContentUpdates(profileId: string): Promise<{ checked: number; updates: { id: string; name: string; projectId: string; projectType: 'mod' | 'resourcepack' | 'shader'; currentVersion: string; latestVersion: string; enabled: boolean }[] }>;
  getLatestMinecraftCrash(profileId: string): Promise<{ path: string; fileName: string; modifiedAt: number; description: string; excerpt: string } | null>;
  openMinecraftLogs(profileId: string): Promise<boolean>;
  openMinecraftCrashReport(profileId: string): Promise<boolean>;
  detectAnimeLoader(input: { presetId: string; exePath?: string }): Promise<AnimeLoaderSuggestion | null>;
  importMinecraftMods(profileId: string, kind?: 'mod' | 'resourcepack' | 'shader'): Promise<ImportResult>;
  importMinecraftModpack(profileId: string): Promise<{ cancelled?: boolean; added?: Mod[] }>;
  exportMinecraftModpack(profileId: string): Promise<{ cancelled?: boolean; path?: string; files?: number }>;
  exportHmclModpack(profileId: string): Promise<{ cancelled?: boolean; path?: string; files?: number }>;
  exportCurseForgeModpack(profileId: string): Promise<{ cancelled?: boolean; path?: string; files?: number }>;
  exportMcbbsModpack(profileId: string): Promise<{ cancelled?: boolean; path?: string; files?: number }>;
  startMinecraftLogin(): Promise<MinecraftLoginPrompt>;
  pollMinecraftLogin(): Promise<MinecraftLoginPoll>;
  openMinecraftLogin(): Promise<boolean>;
  logoutMinecraft(): Promise<boolean>;
  getMinecraftProfile(): Promise<MinecraftProfileInfo>;
  getMinecraftManifest(): Promise<MinecraftManifest>;
  downloadMinecraftVersion(input: {
    versionId: string;
    gameDir: string;
    loader?: MinecraftLoaderType;
    javaPath?: string;
    source?: 'official' | 'bmclapi';
  }): Promise<{
    versionId: string;
    gameDir: string;
    selectedVersionId?: string;
    loaderVersion?: string;
  }>;
  onMinecraftDownloadProgress(callback: (progress: MinecraftDownloadProgress) => void): () => void;
  cancelMinecraftDownload(): Promise<boolean>;
  pauseMinecraftDownload(): Promise<boolean>;
  downloadMatchingJava(input: { gameDir: string; versionId: string }): Promise<{ major: number; javaPath: string }>;
  repairMinecraftVersion(input: { gameDir: string; versionId: string; source?: 'official' | 'bmclapi' }): Promise<{ repairedBaseVersion: string; selectedVersionId: string }>;
  installMinecraftModBase(input: { gameDir: string; gameVersion: string; loader: Exclude<MinecraftLoaderType, 'vanilla'>; javaPath?: string }): Promise<{ loader: string; versionId: string; loaderVersion: string; baseVersion: string }>;
  deleteMinecraftVersion(gameDir: string, versionId: string): Promise<{ deleted: string }>;
  setMinecraftAccountMode(mode: 'online' | 'offline'): Promise<{ mode: 'online' | 'offline'; account: MinecraftAccount | null }>;
  pickMinecraftSkin(): Promise<string | null>;
  saveMinecraftOfflineAccount(input: { username: string; skinPath: string; id?: string }): Promise<{
    mode: 'online' | 'offline';
    account: MinecraftAccount | null;
    localAccount: MinecraftLocalAccount | null;
  }>;
  getMinecraftAccounts(): Promise<MinecraftAccountsView>;
  activateMinecraftAccount(key: string): Promise<{ mode: MinecraftAccountMode; account: MinecraftAccount | null }>;
  removeMinecraftAccount(key: string): Promise<{ mode: MinecraftAccountMode; account: MinecraftAccount | null }>;
  loginMinecraftAuthlib(input: { serverUrl: string; username: string; password: string }): Promise<{
    mode: MinecraftAccountMode;
    account: MinecraftAccount | null;
  }>;
}

declare global {
  interface Window {
    sytronic: SytronicBridge;
  }
}
