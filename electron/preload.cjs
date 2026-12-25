const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(`sytronic:${channel}`, ...args);

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('sytronic', {
  bootstrap: () => invoke('bootstrap'),
  onState: (callback) => subscribe('sytronic:state', callback),
  onCloseRequest: (callback) => subscribe('sytronic:close-request', () => callback()),
  onUpdateProgress: (callback) => subscribe('sytronic:update-progress', (progress) => callback(progress)),
  onMinecraftDownloadProgress: (callback) => subscribe('sytronic:minecraft-download-progress', (progress) => callback(progress)),
  resolveCloseAction: (input) => invoke('close:resolve', input),

  pickExecutable: (options) => invoke('dialog:pick-executable', options),
  pickFolder: (options) => invoke('dialog:pick-folder', options),
  pickGameIcon: () => invoke('dialog:pick-game-icon'),
  setGameIcon: (profileId, dataUrl) => invoke('game:set-icon', profileId, dataUrl),
  clearGameIcon: (profileId) => invoke('game:clear-icon', profileId),
  importMods: (profileId, kind) => invoke('dialog:pick-mod-file', profileId, kind),

  createGame: (input) => invoke('game:create', input),
  updateGame: (profileId, input) => invoke('game:update', profileId, input),
  deleteGame: (profileId) => invoke('game:delete', profileId),
  setActiveGame: (profileId) => invoke('game:set-active', profileId),

  toggleMod: (modId, enabled) => invoke('mods:toggle', modId, enabled),
  removeMod: (modId) => invoke('mods:remove', modId),

  launchProfile: (profileId, options) => invoke('launch:profile', profileId, options),
  scanMinecraftVersions: (gameDir) => invoke('minecraft:scan', gameDir),
  minecraftModrinthContext: (profileId) => invoke('minecraft:modrinth-context', profileId),
  searchModrinth: (input) => invoke('minecraft:search-modrinth', input),
  installModrinthMod: (profileId, projectId) => invoke('minecraft:install-modrinth', profileId, projectId),
  detectAnimeLoader: (input) => invoke('game:detect-anime-loader', input),
  getMinecraftManifest: () => invoke('minecraft:manifest'),
  downloadMinecraftVersion: (input) => invoke('minecraft:download-version', input),
  cancelMinecraftDownload: () => invoke('minecraft:download-cancel'),
  pauseMinecraftDownload: () => invoke('minecraft:pause-download'),
  downloadMatchingJava: (input) => invoke('minecraft:download-java', input),
  importMinecraftMods: (profileId, kind) => invoke('dialog:pick-minecraft-mods', profileId, kind),
  importMinecraftModpack: (profileId) => invoke('dialog:import-minecraft-modpack', profileId),
  exportMinecraftModpack: (profileId) => invoke('dialog:export-minecraft-modpack', profileId),
  startMinecraftLogin: () => invoke('minecraft:login-start'),
  pollMinecraftLogin: () => invoke('minecraft:login-poll'),
  openMinecraftLogin: () => invoke('minecraft:open-login'),
  logoutMinecraft: () => invoke('minecraft:logout'),
  getMinecraftProfile: () => invoke('minecraft:profile-info'),
  setMinecraftAccountMode: (mode) => invoke('minecraft:set-mode', mode),
  pickMinecraftSkin: () => invoke('dialog:pick-minecraft-skin'),
  saveMinecraftOfflineAccount: (input) => invoke('minecraft:save-local-account', input),
  getMinecraftAccounts: () => invoke('minecraft:accounts'),
  activateMinecraftAccount: (key) => invoke('minecraft:activate-account', key),
  removeMinecraftAccount: (key) => invoke('minecraft:remove-account', key),
  loginMinecraftAuthlib: (input) => invoke('minecraft:login-authlib', input),

  updateSettings: (patch) => invoke('settings:update', patch),
  openDataFolder: () => invoke('app:open-data-folder'),
  checkForUpdates: () => invoke('updates:check'),
  openUpdateRelease: (url) => invoke('updates:open-release', url),
  installUpdate: (version) => invoke('updates:install', version),
  pauseUpdate: () => invoke('updates:pause'),
  resumeUpdate: () => invoke('updates:resume'),
  cancelUpdate: () => invoke('updates:cancel'),
});
