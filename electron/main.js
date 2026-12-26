import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, safeStorage, shell, Tray } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { hostname } from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from './core/store.js';
import { RunnerService } from './core/services.js';
import { checkForUpdates, isAllowedReleaseUrl } from './core/updates.js';
import {
  UpdateDownloadCancelledError,
  UpdateDownloadControl,
  downloadReleaseAsset,
  prepareUpdateInstaller,
} from './core/update-installer.js';
import { isMinecraftProfile, listMinecraftVersions, minecraftBaseVersion, minecraftGameDirectory, minecraftLoaderInfo, requiredJavaMajorForVersion } from './core/minecraft.js';
import { searchModrinth } from './core/modrinth.js';
import { MinecraftAuthManager } from './core/minecraft-auth.js';
import { CloudAccountManager } from './core/cloud-account.js';
import { PlaytimeTracker } from './core/playtime.js';
import { detectAnimeLoader } from './core/anime-detect.js';
import { downloadJavaRuntime, downloadMinecraftVersion, ensureAuthlibInjector, fetchMinecraftManifest, installMinecraftLoader, MINECRAFT_LOADERS } from './core/minecraft-downloader.js';
import { effectiveLanguage, resolveLanguage, translate } from '../shared/i18n.js';
import { PRESETS } from './core/presets.js';
import { gameDisplayLabel, gameSessionInfo } from '../shared/game-display.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const resourcesDir = path.join(rootDir, 'resources');
const TEST_HOOKS = process.env.SYTRONIC_TEST_HOOKS === '1';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_ICON_BYTES = 512 * 1024;

app.setName('Sytronic Runner');
if (process.platform === 'win32') app.setAppUserModelId('dev.sytronic.runner');

const customDataDir = process.env.SYTRONIC_DATA_DIR ? path.resolve(process.env.SYTRONIC_DATA_DIR) : null;
// The packaged portable build keeps its workspace beside the executable so it
// does not depend on access to the user profile. A source checkout uses .data
// in the project folder. SYTRONIC_DATA_DIR overrides either default.
const defaultDataDir = app.isPackaged
  ? path.join(path.dirname(app.getPath('exe')), 'data')
  : path.join(rootDir, '.data');
const dataDir = customDataDir || defaultDataDir;
fs.mkdirSync(dataDir, { recursive: true });

function migrateLegacyPortableData(targetDir) {
  try {
    if (!app.isPackaged || fs.existsSync(path.join(targetDir, 'workspace.json'))) return;
    const legacyDir = path.join(app.getPath('appData'), 'Sytronic Runner', 'data');
    if (path.resolve(legacyDir) === path.resolve(targetDir)) return;
    if (!fs.existsSync(path.join(legacyDir, 'workspace.json'))) return;
    // Copy only workspace-owned data, never the old Chromium profile or its
    // cached lock files. Normal schema migration then runs in WorkspaceStore.
    for (const name of ['workspace.json', 'library', 'deploy', 'icons', 'tools']) {
      const source = path.join(legacyDir, name);
      if (fs.existsSync(source)) fs.cpSync(source, path.join(targetDir, name), { recursive: true, force: false });
    }
    console.log(`Copied previous Sytronic Runner workspace data from ${legacyDir}`);
  } catch (error) {
    console.error(`Could not copy previous workspace data: ${error?.message || error}`);
  }
}

if (!customDataDir) migrateLegacyPortableData(dataDir);
app.setPath('userData', path.join(dataDir, '.electron-profile'));

let mainWindow = null;
let store = null;
let service = null;
let tray = null;
let trayMenu = null;
let trayActions = null;
let isQuitting = false;
let helperPath = null;
let systemLanguage = 'en';
let rendererReady = false;
let minecraftAuth = null;
let cloudAuth = null;
let playtimeTracker = null;
let cloudHeartbeat = null;
let cloudSyncInFlight = false;
let presenceSyncInFlight = false;
let launcherAwayForGame = false;

function syncMinecraftAuthState() {
  if (!minecraftAuth || !service) return;
  const state = minecraftAuth.getState();
  service.minecraftAccount = state.account;
  service.minecraftMode = state.mode;
  service.minecraftLocalAccount = state.localAccount;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function broadcast() {
  if (!service) return;
  send('sytronic:state', service.snapshot());
}

function handle(channel, listener) {
  ipcMain.handle(`sytronic:${channel}`, async (_event, ...args) => {
    try {
      return await listener(...args);
    } catch (error) {
      console.error(`[ipc:${channel}] ${error?.message || error}`);
      throw new Error(error?.message || 'The operation failed.');
    }
  });
}

function textOption(value, max = 200) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (store) createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function applyGameLaunchWindowBehavior() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const behavior = store?.state?.settings?.gameLaunchBehavior || 'hide';
  if (behavior === 'hide') {
    launcherAwayForGame = true;
    mainWindow.hide();
  } else if (behavior === 'minimize') {
    launcherAwayForGame = true;
    mainWindow.minimize();
  }
}

function restoreLauncherAfterGameExit() {
  if (!launcherAwayForGame) return;
  if (service && service.running.size > 0) return;
  launcherAwayForGame = false;
  showMainWindow();
}

function copyResourceToData(relativeSource, relativeDestination) {
  const source = path.join(resourcesDir, relativeSource);
  const destination = path.join(store.dataDir, relativeDestination);
  if (!fs.existsSync(source)) return null;
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
  return destination;
}

function getLanguage() {
  return effectiveLanguage(store?.state?.settings?.language || 'system', systemLanguage);
}

function trayLabel(key) {
  return translate(getLanguage(), key);
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed() || !trayActions) return;
  trayMenu = Menu.buildFromTemplate([
    { label: trayLabel('tray.open'), click: trayActions.open },
    { label: trayLabel('tray.exit'), click: trayActions.exit },
  ]);
  tray.setContextMenu(trayMenu);
}

function createTray() {
  if (tray && !tray.isDestroyed()) return;
  try {
    // nativeImage/Tray work most reliably from a real file on disk rather than
    // a path inside app.asar, so keep one small runtime copy in the data dir.
    // Windows should be given a multi-resolution ICO here; resized PNGs can
    // end up blank in the notification area on some DPI/shell combinations.
    const windowsTray = process.platform === 'win32';
    const iconPath = copyResourceToData(
      windowsTray ? 'icon.ico' : 'icon.png',
      windowsTray ? 'runtime/tray.ico' : 'runtime/tray.png',
    );
    if (!iconPath) throw new Error('The tray icon file is missing.');
    const image = nativeImage.createFromPath(iconPath);
    if (image.isEmpty()) throw new Error('The tray icon could not be loaded.');
    tray = new Tray(windowsTray ? iconPath : image);
    tray.setToolTip('Sytronic Runner');

    trayActions = {
      open: () => showMainWindow(),
      exit: () => {
        isQuitting = true;
        app.quit();
      },
    };
    updateTrayMenu();
    tray.on('click', trayActions.open);
    tray.on('double-click', trayActions.open);
  } catch (error) {
    console.error(`Could not create the tray icon: ${error?.message || error}`);
  }
}

function isPng(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > PNG_SIGNATURE.length && buffer.subarray(0, 8).equals(PNG_SIGNATURE);
}

function iconFile(profileId) {
  return path.join(store.dataDir, 'icons', `${profileId}.png`);
}

function removeTemp(file) {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    /* ignore */
  }
}

const MAX_CUSTOM_ICON_BYTES = 2 * 1024 * 1024;

function customIconFile(profileId) {
  return path.join(store.dataDir, 'icons', `${profileId}-custom.png`);
}

function normalizeCustomIconBytes(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_CUSTOM_ICON_BYTES || !isPng(bytes)) {
    throw new Error('The custom icon must be a PNG image up to 2 MB.');
  }
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('That file is not a readable image.');
  const size = image.getSize();
  const largest = Math.max(size.width, size.height);
  const resized = largest > 256
    ? image.resize({
        width: Math.max(1, Math.round((size.width * 256) / largest)),
        height: Math.max(1, Math.round((size.height * 256) / largest)),
        quality: 'best',
      })
    : image;
  const png = resized.toPNG();
  if (!isPng(png) || png.length > MAX_CUSTOM_ICON_BYTES) throw new Error('The custom icon could not be converted to PNG.');
  return png;
}

async function iconFileToDataUrl(sourcePath) {
  let image = nativeImage.createFromPath(sourcePath);
  if (image.isEmpty()) {
    try {
      image = nativeImage.createFromBuffer(fs.readFileSync(sourcePath));
    } catch {
      image = nativeImage.createEmpty();
    }
  }
  if (image.isEmpty()) throw new Error('That file is not a supported image. Choose a PNG, JPG, WebP, ICO, or BMP image.');
  const size = image.getSize();
  const largest = Math.max(size.width, size.height);
  if (largest > 258) {
    const scale = 256 / largest;
    image = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: 'best',
    });
  }
  const bytes = normalizeCustomIconBytes(image.toPNG());
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

async function prepareIconHelper() {
  try {
    return copyResourceToData(path.join('tools', 'SytronicIconExtractor.exe'), path.join('tools', 'SytronicIconExtractor.exe'));
  } catch (error) {
    console.error(`Could not prepare the icon extractor: ${error?.message || error}`);
    return null;
  }
}

/**
 * Pull the icon embedded in the game's .exe. The tiny bundled Windows helper
 * asks the shell for the largest available image (typically 256px); Electron's
 * own file-icon API is the fallback when that helper is unavailable or fails.
 */
async function extractProfileIcon(profile, { clearOnFailure = false } = {}) {
  if (!store) return false;
  if (isMinecraftProfile(profile)) return false;
  const iconsDir = path.join(store.dataDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  const target = iconFile(profile.id);
  const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let extracted = false;

  if (helperPath && process.platform === 'win32') {
    const temporary = path.join(iconsDir, `.${profile.id}.${nonce}.png`);
    try {
      await execFileAsync(helperPath, [profile.exePath, temporary], {
        windowsHide: true,
        timeout: 6000,
        maxBuffer: 1024 * 1024,
      });
      if (fs.existsSync(temporary)) {
        const bytes = fs.readFileSync(temporary);
        if (isPng(bytes) && bytes.length <= MAX_ICON_BYTES) {
          fs.renameSync(temporary, target);
          extracted = true;
        }
      }
    } catch {
      /* Fall through to Electron's file-icon lookup. */
    } finally {
      removeTemp(temporary);
    }
  }

  if (!extracted) {
    try {
      const image = await app.getFileIcon(profile.exePath, { size: 'large' });
      if (!image.isEmpty()) {
        const bytes = image.toPNG();
        if (isPng(bytes) && bytes.length <= MAX_ICON_BYTES) {
          const temporary = path.join(iconsDir, `.${profile.id}.${nonce}-fallback.png`);
          fs.writeFileSync(temporary, bytes);
          fs.renameSync(temporary, target);
          extracted = true;
        }
      }
    } catch {
      /* No usable icon. The UI keeps its generated geometric tile. */
    }
  }

  if (!extracted && clearOnFailure) removeTemp(target);
  return extracted;
}

async function ensureMissingProfileIcons() {
  if (!store) return;
  fs.mkdirSync(path.join(store.dataDir, 'icons'), { recursive: true });
  const missing = store.state.profiles.filter((profile) => !fs.existsSync(iconFile(profile.id)));
  await Promise.all(missing.map((profile) => extractProfileIcon(profile, { clearOnFailure: false })));
}

function createWindow() {
  Menu.setApplicationMenu(null);
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 1080,
    minHeight: 710,
    show: false,
    title: 'Sytronic Runner',
    backgroundColor: '#F3F2EE',
    icon: path.join(resourcesDir, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#16191C',
      symbolColor: '#D8D9D4',
      height: 36,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  rendererReady = false;
  mainWindow.webContents.on('did-finish-load', () => {
    rendererReady = true;
  });
  mainWindow.webContents.on('did-start-loading', () => {
    rendererReady = false;
  });

  mainWindow.on('close', (event) => {
    if (isQuitting || !store) return;
    const behavior = store.state.settings.closeBehavior;
    if (behavior === 'exit') return;
    if (behavior === 'tray') {
      event.preventDefault();
      mainWindow.hide();
      return;
    }
    // "ask": let the renderer show the localized close prompt. If the page is
    // still loading or unavailable, do not leave an unclosable window behind.
    if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
      event.preventDefault();
      mainWindow.webContents.send('sytronic:close-request');
    } else {
      isQuitting = true;
      app.quit();
    }
  });

  // The local-only UI never opens child windows or navigates away.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const current = mainWindow.webContents.getURL();
    if (targetUrl !== current) event.preventDefault();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const devUrl = process.env.SYTRONIC_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(rootDir, 'dist', 'index.html'));
  }
}

function publishCloudState() {
  if (!service || !cloudAuth) return;
  service.cloudState = cloudAuth.getPublicState();
  service.emitChanged();
}

async function syncPendingPlaySessions() {
  if (!service || !cloudAuth || !playtimeTracker) return;
  if (!cloudAuth.getPublicState().signedIn || cloudSyncInFlight) return;
  cloudSyncInFlight = true;
  try {
    let changed = false;
    for (let round = 0; round < 10; round += 1) {
      const pending = playtimeTracker.takePending(50).map((session) => {
        // Queued sessions from older builds only stored the profile name.
        // Enrich them with the current profile's real game name/edition/exe
        // before their first upload.
        const legacyShape = !session.edition && !session.executableName
          && session.profileName === session.gameName;
        if (!legacyShape) return session;
        const profile = service.store.state.profiles.find((item) => item.id === session.profileId);
        return profile ? { ...session, ...gameSessionInfo(profile, PRESETS) } : session;
      });
      if (!pending.length) break;
      await cloudAuth.syncPlaySessions(pending);
      playtimeTracker.markSynced(pending.map((session) => session.id));
      changed = true;
    }
    if (changed) {
      service.playtime = playtimeTracker;
      service.emitChanged();
    }
  } catch {
    // Play sessions remain in the local queue and are retried on the next
    // login, launch exit or Cloud page refresh.
  } finally {
    cloudSyncInFlight = false;
  }
}

async function syncCloudPresence() {
  if (!cloudAuth || !playtimeTracker || presenceSyncInFlight) return;
  if (!cloudAuth.getPublicState().signedIn) return;
  const active = playtimeTracker.getPublicState().active[0] || null;
  presenceSyncInFlight = true;
  try {
    const profile = active
      ? service.store.state.profiles.find((item) => item.id === active.profileId)
      : null;
    await cloudAuth.syncPresence(
      active
        ? {
            profileId: active.profileId,
            gameName: gameDisplayLabel(profile, PRESETS, active.gameName),
            startedAt: active.startedAt,
          }
        : null,
    );
  } catch {
    // Presence is best-effort and expires server-side if the network is down.
  } finally {
    presenceSyncInFlight = false;
  }
}

function registerIpc() {
  let updateInstallInProgress = false;
  let activeUpdateControl = null;
  let minecraftLoginPrompt = null;
  let minecraftDownloadAbort = null;
  let minecraftDownloadAbortReason = null;
  handle('bootstrap', () => service.snapshot());

  handle('dialog:pick-executable', async (options = {}) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: textOption(options.title, 80) || 'Choose an executable',
      properties: ['openFile'],
      filters: [{ name: 'Windows applications', extensions: ['exe'] }],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  handle('dialog:pick-folder', async (options = {}) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: textOption(options.title, 80) || 'Choose a folder',
      defaultPath: textOption(options.defaultPath, 500) || undefined,
      properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  handle('dialog:pick-game-icon', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a game icon',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'ico', 'bmp'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return iconFileToDataUrl(result.filePaths[0]);
  });

  handle('dialog:pick-mod-file', async (profileId, kind) => {
    if (kind === 'folder') {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose a mod folder',
        properties: ['openDirectory'],
      });
      if (result.canceled) return { cancelled: true };
      return service.importMods(profileId, kind, result.filePaths[0]);
    }
    if (kind === 'zip') {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose a mod archive',
        properties: ['openFile'],
        filters: [{ name: 'Zip archives', extensions: ['zip'] }],
      });
      if (result.canceled) return { cancelled: true };
      return service.importMods(profileId, kind, result.filePaths[0]);
    }
    throw new Error('Choose a folder or zip archive.');
  });

  handle('dialog:pick-minecraft-mods', async (profileId, kind = 'mod') => {
    const contentKind = ['mod', 'resourcepack', 'shader'].includes(kind) ? kind : 'mod';
    const extension = contentKind === 'mod' ? 'jar' : 'zip';
    const label = contentKind === 'mod' ? 'Minecraft mods' : contentKind === 'resourcepack' ? 'Minecraft resource packs' : 'Minecraft shader packs';
    const result = await dialog.showOpenDialog(mainWindow, {
      title: contentKind === 'mod' ? 'Choose Minecraft mod JARs' : contentKind === 'resourcepack' ? 'Choose Minecraft resource packs' : 'Choose Minecraft shader packs',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: label, extensions: [extension] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { cancelled: true };
    return service.importMinecraftMods(profileId, result.filePaths, contentKind);
  });

  handle('dialog:import-minecraft-modpack', async (profileId) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Minecraft modpack',
      properties: ['openFile'],
      filters: [{ name: 'Minecraft modpack', extensions: ['mrpack', 'zip'] }],
    });
    if (result.canceled || !result.filePaths[0]) return { cancelled: true };
    return service.importMinecraftModpack(profileId, result.filePaths[0]);
  });

  handle('dialog:export-minecraft-modpack', async (profileId) => {
    const profile = service.profile(profileId);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Modrinth modpack',
      defaultPath: `${String(profile.name || 'Minecraft').replace(/[<>:"/\\|?*]/g, '_')}.mrpack`,
      filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    return service.exportMinecraftModpack(profileId, result.filePath);
  });

  handle('dialog:export-hmcl-modpack', async (profileId) => {
    const profile = service.profile(profileId);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export HMCL modpack',
      defaultPath: `${String(profile.name || 'Minecraft').replace(/[<>:"/\\|?*]/g, '_')}.zip`,
      filters: [{ name: 'HMCL modpack', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    return service.exportHmclModpack(profileId, result.filePath);
  });

  handle('dialog:export-curseforge-modpack', async (profileId) => {
    const profile = service.profile(profileId);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export CurseForge modpack',
      defaultPath: `${String(profile.name || 'Minecraft').replace(/[<>:"/\\|?*]/g, '_')}.zip`,
      filters: [{ name: 'CurseForge modpack', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    return service.exportCurseForgeModpack(profileId, result.filePath);
  });

  handle('dialog:export-mcbbs-modpack', async (profileId) => {
    const profile = service.profile(profileId);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export MCBBS modpack',
      defaultPath: `${String(profile.name || 'Minecraft').replace(/[<>:"/\\|?*]/g, '_')}-mcbbs.zip`,
      filters: [{ name: 'MCBBS modpack', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    return service.exportMcbbsModpack(profileId, result.filePath);
  });

  handle('minecraft:scan', (gameDir) => listMinecraftVersions(gameDir));
  handle('minecraft:modrinth-context', (profileId) => {
    const profile = service.profile(profileId);
    if (!isMinecraftProfile(profile)) throw new Error('Online MODs are only available for Minecraft profiles.');
    return minecraftLoaderInfo(profile);
  });
  handle('minecraft:search-modrinth', (input) => searchModrinth(input || {}));
  handle('minecraft:install-modrinth', (profileId, projectId, projectType = 'mod') => service.installModrinthProject(profileId, String(projectId || ''), projectType || 'mod'));
  handle('minecraft:check-updates', (profileId) => service.checkMinecraftContentUpdates(profileId));
  handle('minecraft:latest-crash', (profileId) => service.latestMinecraftCrashReport(profileId));
  handle('minecraft:open-logs', async (profileId) => {
    const profile = service.profile(profileId);
    if (!isMinecraftProfile(profile)) throw new Error('Logs are only available for Minecraft profiles.');
    const logsDir = path.join(minecraftGameDirectory(profile), 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const error = await shell.openPath(logsDir);
    if (error) throw new Error(error);
    return true;
  });
  handle('minecraft:open-crash-report', async (profileId) => {
    const report = service.latestMinecraftCrashReport(profileId);
    if (!report) throw new Error('No Minecraft crash report was found.');
    const error = await shell.openPath(report.path);
    if (error) throw new Error(error);
    return true;
  });
  handle('game:detect-anime-loader', (input) => detectAnimeLoader(input || {}));

  handle('minecraft:manifest', () => fetchMinecraftManifest());

  handle('minecraft:download-version', async (input = {}) => {
    const versionId = String(input.versionId || '');
    const gameDir = String(input.gameDir || '');
    const loader = MINECRAFT_LOADERS.includes(input.loader) ? input.loader : 'vanilla';
    const source = input.source === 'bmclapi' ? 'bmclapi' : 'official';
    if (!versionId) throw new Error('Choose a Minecraft version to download.');
    if (!gameDir || !path.isAbsolute(gameDir)) throw new Error('Choose a Minecraft download folder first.');
    if (minecraftDownloadAbort) throw new Error('A Minecraft download is already in progress.');
    const controller = new AbortController();
    minecraftDownloadAbort = controller;
    minecraftDownloadAbortReason = null;
    let lastSent = 0;
    const sendProgress = (progress) => {
      const now = Date.now();
      if (now - lastSent > 150 || progress.phase === 'done' || progress.phase === 'installer' && progress.current === 0 || progress.current >= progress.total) {
        lastSent = now;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('sytronic:minecraft-download-progress', progress);
        }
      }
    };
    try {
      const result = await downloadMinecraftVersion({ versionId, gameDir, onProgress: sendProgress, source, signal: controller.signal });
      let installedLoader = null;
      if (loader !== 'vanilla') {
        installedLoader = await installMinecraftLoader({
          loader,
          gameVersion: versionId,
          gameDir: result.gameDir,
          javaPath: String(input.javaPath || ''),
          onProgress: sendProgress,
          dataDir,
        });
      }
      return {
        ...result,
        loader,
        selectedVersionId: installedLoader?.versionId || versionId,
        loaderVersion: installedLoader?.loaderVersion || '',
      };
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(minecraftDownloadAbortReason === 'pause' ? 'Minecraft download paused.' : 'Minecraft download cancelled.');
      }
      throw error;
    } finally {
      if (minecraftDownloadAbort === controller) minecraftDownloadAbort = null;
      if (minecraftDownloadAbort === null) minecraftDownloadAbortReason = null;
    }
  });

  handle('minecraft:download-cancel', () => {
    if (!minecraftDownloadAbort) return false;
    minecraftDownloadAbortReason = 'cancel';
    minecraftDownloadAbort.abort();
    return true;
  });

  handle('minecraft:pause-download', () => {
    if (!minecraftDownloadAbort) return false;
    minecraftDownloadAbortReason = 'pause';
    minecraftDownloadAbort.abort();
    return true;
  });

  handle('minecraft:repair-version', async (input = {}) => {
    const gameDir = String(input.gameDir || '');
    const versionId = String(input.versionId || '');
    if (!gameDir || !path.isAbsolute(gameDir)) throw new Error('Choose a Minecraft game folder first.');
    if (!versionId) throw new Error('Choose an installed Minecraft version first.');
    if (minecraftDownloadAbort) throw new Error('A Minecraft download is already in progress.');
    const root = path.resolve(gameDir);
    const baseVersion = minecraftBaseVersion(root, versionId);
    const controller = new AbortController();
    minecraftDownloadAbort = controller;
    minecraftDownloadAbortReason = null;
    let lastSent = 0;
    const sendProgress = (progress) => {
      const now = Date.now();
      if (now - lastSent > 150 || progress.phase === 'done' || progress.current >= progress.total) {
        lastSent = now;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('sytronic:minecraft-download-progress', progress);
        }
      }
    };
    try {
      const source = input.source === 'bmclapi' ? 'bmclapi' : 'official';
      const result = await downloadMinecraftVersion({ versionId: baseVersion, gameDir: root, onProgress: sendProgress, source, signal: controller.signal });
      return { ...result, repairedBaseVersion: baseVersion, selectedVersionId: versionId };
    } finally {
      if (minecraftDownloadAbort === controller) minecraftDownloadAbort = null;
      if (minecraftDownloadAbort === null) minecraftDownloadAbortReason = null;
    }
  });

  handle('minecraft:install-loader', async (input = {}) => {
    const gameDir = String(input.gameDir || '');
    const gameVersion = String(input.gameVersion || '');
    const loader = String(input.loader || '');
    if (!gameDir || !path.isAbsolute(gameDir)) throw new Error('Choose a Minecraft game folder first.');
    if (!gameVersion) throw new Error('Choose an installed vanilla Minecraft version first.');
    if (!MINECRAFT_LOADERS.includes(loader) || loader === 'vanilla') throw new Error('Choose Fabric, Quilt, Forge, NeoForge, OptiFine, LiteLoader, or Forge + OptiFine.');
    if (minecraftDownloadAbort) throw new Error('A Minecraft download is already in progress.');
    const baseJson = path.join(path.resolve(gameDir), 'versions', gameVersion, `${gameVersion}.json`);
    if (!fs.existsSync(baseJson)) throw new Error(`Vanilla Minecraft ${gameVersion} is not installed in that folder.`);
    const controller = new AbortController();
    minecraftDownloadAbort = controller;
    minecraftDownloadAbortReason = null;
    let lastSent = 0;
    const sendProgress = (progress) => {
      const now = Date.now();
      if (now - lastSent > 150 || progress.phase === 'installer' && progress.current === 0) {
        lastSent = now;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('sytronic:minecraft-download-progress', progress);
        }
      }
    };
    try {
      return await installMinecraftLoader({
        loader,
        gameVersion,
        gameDir: path.resolve(gameDir),
        javaPath: String(input.javaPath || ''),
        onProgress: sendProgress,
        dataDir,
      });
    } finally {
      if (minecraftDownloadAbort === controller) minecraftDownloadAbort = null;
      if (minecraftDownloadAbort === null) minecraftDownloadAbortReason = null;
    }
  });

  handle('minecraft:delete-version', (gameDir, versionId) => {
    const root = path.resolve(String(gameDir || ''));
    const id = String(versionId || '');
    if (!gameDir || !path.isAbsolute(String(gameDir))) throw new Error('Choose a Minecraft game folder first.');
    if (!id || path.basename(id) !== id || id === '.' || id === '..') throw new Error('Invalid Minecraft version id.');
    if (service.running.size > 0) throw new Error('Close running games before deleting a Minecraft version.');
    const versionsDir = path.join(root, 'versions');
    const target = path.resolve(versionsDir, id);
    if (!target.startsWith(path.resolve(versionsDir) + path.sep) || !fs.existsSync(target)) throw new Error('That Minecraft version folder was not found.');
    const installed = listMinecraftVersions(root);
    if (!installed.some((version) => version.id === id)) throw new Error('That Minecraft version was not found in the installed version list.');
    const dependents = installed.filter((version) => version.inheritsFrom === id);
    if (dependents.length > 0) {
      throw new Error(`Other installed versions depend on ${id}: ${dependents.map((version) => version.id).join(', ')}. Delete those versions first.`);
    }
    const usedBy = service.store.state.profiles.filter((profile) => isMinecraftProfile(profile) && profile.minecraftDir && path.resolve(profile.minecraftDir) === root && profile.minecraftVersion === id);
    if (usedBy.length > 0) throw new Error(`Version ${id} is selected by profile(s): ${usedBy.map((profile) => profile.name).join(', ')}. Choose another version first.`);
    fs.rmSync(target, { recursive: true, force: true });
    return { deleted: id };
  });

  handle('minecraft:download-java', async (input = {}) => {
    const gameDir = String(input.gameDir || '');
    const versionId = String(input.versionId || '');
    if (!gameDir || !path.isAbsolute(gameDir)) throw new Error('Choose a Minecraft game folder first.');
    if (!versionId) throw new Error('Choose an installed Minecraft version first.');
    const major = requiredJavaMajorForVersion(gameDir, versionId);
    if (!major) throw new Error('This Minecraft version does not declare a required Java version.');
    return downloadJavaRuntime({
      major,
      dataDir,
      onProgress: (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('sytronic:minecraft-download-progress', progress);
        }
      },
    });
  });

  handle('minecraft:login-start', async () => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    const prompt = await minecraftAuth.startLogin();
    minecraftLoginPrompt = prompt.verificationUri;
    try {
      const url = new URL(prompt.verificationUri);
      if (url.protocol === 'https:' && (url.hostname === 'www.microsoft.com' || url.hostname === 'microsoft.com')) {
        await shell.openExternal(url.toString());
      }
    } catch {
      /* the code is still shown in the app if the browser cannot be opened */
    }
    return prompt;
  });

  handle('minecraft:login-poll', async () => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    const result = await minecraftAuth.pollLogin();
    if (result.status === 'success') {
      syncMinecraftAuthState();
      service.emitChanged();
      minecraftLoginPrompt = null;
    }
    if (result.status === 'expired' || result.status === 'declined') minecraftLoginPrompt = null;
    return result;
  });

  handle('minecraft:open-login', async () => {
    if (!minecraftLoginPrompt) return false;
    try {
      const url = new URL(minecraftLoginPrompt);
      if (url.protocol !== 'https:' || !['www.microsoft.com', 'microsoft.com'].includes(url.hostname)) return false;
      await shell.openExternal(url.toString());
      return true;
    } catch {
      return false;
    }
  });

  handle('minecraft:logout', () => {
    if (!minecraftAuth) return false;
    minecraftAuth.logout();
    syncMinecraftAuthState();
    service.emitChanged();
    return true;
  });

  handle('minecraft:set-mode', (mode) => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    const result = minecraftAuth.setMode(mode);
    syncMinecraftAuthState();
    service.emitChanged();
    return result;
  });

  handle('minecraft:save-local-account', (input) => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    const result = minecraftAuth.saveLocalAccount(input || {});
    syncMinecraftAuthState();
    service.emitChanged();
    return result;
  });

  handle('minecraft:accounts', () => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    return minecraftAuth.getAccountsView();
  });

  handle('minecraft:activate-account', (key) => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    const result = minecraftAuth.activateAccount(key);
    syncMinecraftAuthState();
    service.emitChanged();
    return { mode: result.mode, account: result.account };
  });

  handle('minecraft:remove-account', (key) => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    const result = minecraftAuth.removeAccount(key);
    syncMinecraftAuthState();
    service.emitChanged();
    return { mode: result.mode, account: result.account };
  });

  handle('minecraft:login-authlib', async (input) => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    const result = await minecraftAuth.loginAuthlib(input || {});
    syncMinecraftAuthState();
    service.emitChanged();
    return { mode: result.mode, account: result.account };
  });

  handle('dialog:pick-minecraft-skin', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a Minecraft skin PNG',
      properties: ['openFile'],
      filters: [{ name: 'Minecraft skin PNG', extensions: ['png'] }],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });

  handle('minecraft:profile-info', async () => {
    if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
    if (minecraftAuth.getMode() === 'offline') {
      const local = minecraftAuth.getOfflineProfile();
      if (!local) throw new Error('Enter a local offline username first.');
      return {
        id: local.id,
        name: local.name,
        mode: 'offline',
        skin: local.skinDataUrl ? { state: 'LOCAL', url: '', dataUrl: local.skinDataUrl } : null,
      };
    }
    if (minecraftAuth.getMode() === 'authlib') {
      const account = minecraftAuth.getAccount();
      if (!account) throw new Error('Sign in to a third-party account first.');
      return { id: account.id, name: account.name, mode: 'authlib', skin: null };
    }
    const info = await minecraftAuth.getProfileInfo();
    const skin = info.skins.find((item) => item.state === 'ACTIVE') || info.skins[0] || null;
    let dataUrl = null;
    if (skin?.url) {
      try {
        const url = new URL(skin.url);
        if (
          (url.protocol === 'https:' || url.protocol === 'http:') &&
          ['textures.minecraft.net', 's3.amazonaws.com'].includes(url.hostname)
        ) {
          const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
          if (response.ok) {
            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.length <= 2 * 1024 * 1024 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
              dataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
            }
          }
        }
      } catch {
        /* profile text still renders when the skin texture cannot be fetched */
      }
    }
    return {
      id: info.id,
      name: info.name,
      mode: 'online',
      skin: skin ? { state: skin.state, url: skin.url, dataUrl } : null,
    };
  });

  handle('game:create', async (input) => {
    const profile = service.addProfile(input);
    await extractProfileIcon(profile, { clearOnFailure: false });
    service.emitChanged();
    return profile;
  });
  handle('game:update', async (profileId, input) => {
    const before = service.profile(profileId);
    const previousExe = before.exePath;
    const updated = service.updateProfile(profileId, input);
    if (previousExe !== updated.exePath) {
      await extractProfileIcon(updated, { clearOnFailure: true });
      service.emitChanged();
    }
    return updated;
  });

  handle('game:set-icon', (profileId, dataUrl) => {
    service.profile(profileId);
    const match = /^data:image\/png;base64,(.+)$/s.exec(String(dataUrl || ''));
    if (!match) throw new Error('Choose a PNG image for the custom game icon.');
    const bytes = normalizeCustomIconBytes(Buffer.from(match[1], 'base64'));
    fs.mkdirSync(path.dirname(customIconFile(profileId)), { recursive: true });
    fs.writeFileSync(customIconFile(profileId), bytes);
    service.emitChanged();
    return true;
  });

  handle('game:clear-icon', (profileId) => {
    service.profile(profileId);
    fs.rmSync(customIconFile(profileId), { force: true });
    service.emitChanged();
    return true;
  });
  handle('game:delete', (profileId) => service.removeProfile(profileId));
  handle('game:delete-many', (profileIds) => service.removeProfiles(profileIds));
  handle('game:duplicate-many', (profileIds) => service.duplicateProfiles(profileIds));
  handle('game:set-active', (profileId) => service.setActiveProfile(profileId));

  handle('mods:toggle', (modId, enabled) => service.toggleMod(modId, enabled));
  handle('mods:remove', (modId) => service.removeMod(modId));

  handle('launch:profile', async (profileId, options = {}) => {
    const profile = service.profile(profileId);
    if (isMinecraftProfile(profile)) {
      if (!minecraftAuth) throw new Error('Minecraft sign-in is not available.');
      const session = await minecraftAuth.ensureSession();
      if (minecraftAuth.getMode() === 'authlib') session.authlibJar = await ensureAuthlibInjector({ dataDir });
      syncMinecraftAuthState();
      const result = await service.launchProfile(profileId, { ...(options || {}), minecraftSession: session });
      applyGameLaunchWindowBehavior();
      return result;
    }
    const result = await service.launchProfile(profileId, options || {});
    applyGameLaunchWindowBehavior();
    return result;
  });

  handle('settings:update', (patch) => service.updateSettings(patch || {}));

  handle('close:resolve', ({ action, remember } = {}) => {
    if (action !== 'tray' && action !== 'exit') throw new Error('Unknown close action.');
    if (remember) {
      store.state.settings.closeBehavior = action;
      store.log(
        'system',
        'Close behavior saved',
        action === 'tray' ? 'Minimize to tray' : 'Exit application',
      );
      store.save();
      broadcast();
      updateTrayMenu();
    }
    if (action === 'exit') {
      isQuitting = true;
      setImmediate(() => app.quit());
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
    return true;
  });

  handle('app:open-data-folder', async () => {
    const error = await shell.openPath(store.dataDir);
    if (error) throw new Error(error);
    return true;
  });

  handle('clipboard:write', (text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  handle('app:open-feedback', async () => {
    await shell.openExternal('https://github.com/sytronichub/sytronicrunner/issues');
    return true;
  });

  handle('cloud:login-start', async () => cloudAuth.startLogin());
  handle('cloud:open-login', async () => {
    let uri = 'https://login.microsoft.com/device';
    try {
      const candidate = new URL(cloudAuth.getVerificationUri());
      if (
        candidate.protocol === 'https:' &&
        ['login.microsoft.com', 'login.microsoftonline.com', 'login.live.com', 'www.microsoft.com'].includes(candidate.hostname)
      ) {
        uri = candidate.toString();
      }
    } catch {
      /* use the known Microsoft device page */
    }
    await shell.openExternal(uri);
    return true;
  });
  handle('cloud:login-poll', async () => {
    const result = await cloudAuth.pollLogin();
    if (result.status === 'success') {
      await syncPendingPlaySessions();
      publishCloudState();
      void syncCloudPresence();
    }
    return result;
  });
  handle('cloud:login-cancel', () => {
    cloudAuth.cancelLogin();
    return true;
  });
  handle('cloud:microsoft-link-start', () => cloudAuth.startMicrosoftLink());
  handle('cloud:microsoft-link-poll', async () => {
    const result = await cloudAuth.pollMicrosoftLink();
    if (result.status === 'success') {
      publishCloudState();
      void syncCloudPresence();
    }
    return result;
  });
  handle('cloud:microsoft-link-cancel', () => {
    cloudAuth.cancelLogin();
    return true;
  });
  handle('cloud:microsoft-unlink', async () => {
    const result = await cloudAuth.unlinkMicrosoft();
    publishCloudState();
    return result;
  });
  handle('cloud:logout', async () => {
    try {
      await cloudAuth.syncPresence(null);
    } catch {
      /* Best effort; the server-side presence expires automatically. */
    }
    await cloudAuth.logout();
    publishCloudState();
    return true;
  });
  const openHubAuthorize = async (mode) => {
    const result = await cloudAuth.startHubAuth(mode);
    const target = new URL(result.authorizeUrl);
    if (target.protocol !== 'https:') throw new Error('Sytronic Hub sign-in must use HTTPS.');
    await shell.openExternal(target.toString());
    return { pollToken: result.pollToken, expiresAt: result.expiresAt };
  };
  handle('cloud:hub-login-start', () => openHubAuthorize('login'));
  handle('cloud:hub-link-start', () => openHubAuthorize('link'));
  handle('cloud:hub-auth-poll', async (pollToken) => {
    const result = await cloudAuth.pollHubAuth(String(pollToken || ''));
    if (result.status === 'success') {
      if (result.token) await syncPendingPlaySessions();
      publishCloudState();
      void syncCloudPresence();
    }
    return result;
  });
  handle('cloud:hub-sharing-set', async (patch = {}) => {
    const result = await cloudAuth.setHubSharing(Boolean(patch.sharePlaytime), Boolean(patch.shareStatus));
    publishCloudState();
    void syncCloudPresence();
    return result;
  });
  handle('cloud:hub-unlink', async () => {
    const result = await cloudAuth.unlinkHub();
    publishCloudState();
    return result;
  });
  handle('cloud:overview', async () => {
    await syncPendingPlaySessions();
    return cloudAuth.getOverview();
  });
  handle('cloud:backup-create', async () => {
    await syncPendingPlaySessions();
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    const name = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    return cloudAuth.createBackup(name, service.exportTextConfigBackup());
  });
  handle('cloud:backup-restore', async (backupId) => {
    const backup = await cloudAuth.getBackup(String(backupId || ''));
    return service.restoreTextConfigBackup(backup?.payload);
  });
  handle('cloud:backup-delete', async (backupId) => cloudAuth.deleteBackup(String(backupId || '')));
  handle('cloud:delete-account', async () => {
    await cloudAuth.deleteAccount();
    publishCloudState();
    return true;
  });

  handle('updates:check', () =>
    checkForUpdates({
      currentVersion: app.getVersion(),
      feedUrl: process.env.SYTRONIC_UPDATE_FEED_URL || undefined,
      allowLocalDownload: Boolean(process.env.SYTRONIC_UPDATE_FEED_URL),
    }),
  );

  handle('updates:open-release', async (url) => {
    if (!isAllowedReleaseUrl(url)) throw new Error('That release link is not allowed.');
    await shell.openExternal(String(url));
    return true;
  });

  handle('updates:install', async (requestedVersion) => {
    if (!app.isPackaged) throw new Error('In-app updates are only available in the packaged app.');
    if (updateInstallInProgress) throw new Error('An update is already being installed.');
    updateInstallInProgress = true;
    let control = null;

    const sendProgress = (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('sytronic:update-progress', payload);
      }
    };
    let workDir = null;
    let lastProgressAt = 0;
    try {
      const latest = await checkForUpdates({
        currentVersion: app.getVersion(),
        feedUrl: process.env.SYTRONIC_UPDATE_FEED_URL || undefined,
        allowLocalDownload: Boolean(process.env.SYTRONIC_UPDATE_FEED_URL),
      });
      if (!latest.available) return { installing: false, currentVersion: app.getVersion() };
      if (requestedVersion && String(requestedVersion) !== latest.latestVersion) {
        throw new Error('The newer release changed. Check for updates again.');
      }
      if (!latest.installable || !latest.downloadUrl || !latest.sha256) {
        throw new Error('This release cannot be installed automatically. Open its GitHub release page instead.');
      }

      const exePath = app.getPath('exe');
      const installDir = path.dirname(exePath);
      const exeName = path.basename(exePath);
      // Keep downloads inside the app's own writable data directory. This also
      // works for portable installs and sandboxed/low-integrity launches where
      // the system TEMP folder may not be writable.
      workDir = path.join(dataDir, 'update-cache', latest.latestVersion);
      fs.rmSync(workDir, { recursive: true, force: true });
      fs.mkdirSync(workDir, { recursive: true });
      const zipPath = path.join(workDir, latest.assetName || `Sytronic-Runner-${latest.latestVersion}-win-x64.zip`);
      control = new UpdateDownloadControl();
      activeUpdateControl = control;

      try {
        await downloadReleaseAsset({
          url: latest.downloadUrl,
          dest: zipPath,
          expectedSha256: latest.sha256,
          expectedSize: latest.assetSize,
          control,
          allowLocalDownload: Boolean(process.env.SYTRONIC_UPDATE_FEED_URL),
          onProgress: (progress) => {
            if (control?.paused || control?.cancelled) return;
            const now = Date.now();
            if (now - lastProgressAt > 150 || (progress.total && progress.received >= progress.total)) {
              lastProgressAt = now;
              sendProgress({ phase: 'downloading', received: progress.received, total: progress.total });
            }
          },
        });
      } catch (downloadError) {
        if (downloadError instanceof UpdateDownloadCancelledError || control?.cancelled) {
          activeUpdateControl = null;
          updateInstallInProgress = false;
          if (workDir) {
            try {
              fs.rmSync(workDir, { recursive: true, force: true });
            } catch {
              /* ignore cleanup failure */
            }
          }
          sendProgress({ phase: 'cancelled' });
          return { installing: false, cancelled: true };
        }
        throw downloadError;
      }
      activeUpdateControl = null;
      control = null;
      sendProgress({ phase: 'installing' });

      const installer = prepareUpdateInstaller({
        workDir,
        installDir,
        exeName,
        parentPid: process.pid,
        launchArgs: process.argv.slice(1),
        zipPath,
        relaunch: true,
      });
      const helperOut = fs.openSync(path.join(workDir, 'helper.stdout.log'), 'a');
      const helperErr = fs.openSync(path.join(workDir, 'helper.stderr.log'), 'a');
      let helper;
      try {
        helper = spawn(installer.command, installer.args, {
          cwd: workDir,
          detached: true,
          stdio: ['ignore', helperOut, helperErr],
          windowsHide: true,
          env: process.env,
        });
      } finally {
        fs.closeSync(helperOut);
        fs.closeSync(helperErr);
      }
      helper.on('error', (error) => console.error('[updates:install] helper error', error));
      if (!helper.pid) throw new Error('Could not start the update helper.');
      helper.unref();
      console.error('[updates:install] helper started', helper.pid);
      setTimeout(() => {
        isQuitting = true;
        app.quit();
      }, 1200);
      return { installing: true, version: latest.latestVersion };
    } catch (error) {
      const wasCancelled = error instanceof UpdateDownloadCancelledError || Boolean(control?.cancelled);
      activeUpdateControl = null;
      updateInstallInProgress = false;
      if (workDir) {
        try {
          fs.rmSync(workDir, { recursive: true, force: true });
        } catch {
          /* ignore cleanup failure */
        }
      }
      if (wasCancelled) return { installing: false, cancelled: true };
      console.error('[updates:install]', error?.stack || error);
      throw error;
    }
  });

  handle('updates:pause', () => {
    if (!activeUpdateControl || activeUpdateControl.cancelled) throw new Error('No update is downloading.');
    activeUpdateControl.pause();
    return { paused: true };
  });

  handle('updates:resume', () => {
    if (!activeUpdateControl || activeUpdateControl.cancelled) throw new Error('No paused update download was found.');
    activeUpdateControl.resume();
    return { paused: false };
  });

  handle('updates:cancel', () => {
    if (!activeUpdateControl || activeUpdateControl.cancelled) return { cancelling: false };
    activeUpdateControl.cancel();
    return { cancelling: true };
  });
}

function installTestHooks() {
  if (!TEST_HOOKS) return;
  globalThis.__sytronicTest = {
    getTrayState: () => ({
      exists: Boolean(tray && !tray.isDestroyed()),
      menuLabels: trayMenu ? trayMenu.items.map((item) => item.label).filter(Boolean) : [],
    }),
    invokeTrayItem: (label) => {
      const item = trayMenu?.items.find((candidate) => candidate.label === label);
      if (item && typeof item.click === 'function') {
        item.click(item, mainWindow, {});
        return true;
      }
      const action = label === 'Open Sytronic Runner Window' ? trayActions?.open : label === 'Exit' ? trayActions?.exit : null;
      if (!action) return false;
      action();
      return true;
    },
    getWindowState: () => {
      const windows = BrowserWindow.getAllWindows();
      return {
        count: windows.length,
        visible: Boolean(windows[0] && !windows[0].isDestroyed() && windows[0].isVisible()),
        minimized: Boolean(windows[0] && !windows[0].isDestroyed() && windows[0].isMinimized()),
      };
    },
    getCloseBehavior: () => store?.state.settings.closeBehavior || null,
    getLanguage: () => getLanguage(),
    getSystemLanguage: () => systemLanguage,
    isQuitting: () => isQuitting,
  };
}

async function start() {
  systemLanguage = resolveLanguage(process.env.SYTRONIC_SYSTEM_LANGUAGE || app.getLocale());
  store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  service = new RunnerService({
    store,
    dataDir,
    resourcesDir,
    version: app.getVersion(),
    systemLanguage,
  });
  minecraftAuth = new MinecraftAuthManager({ dataDir, safeStorage });
  try {
    await minecraftAuth.load();
  } catch {
    /* A failed account read leaves the app signed out. */
  }
  service.minecraftAccount = minecraftAuth.getAccount();
  syncMinecraftAuthState();
  cloudAuth = new CloudAccountManager({ dataDir, safeStorage }).load();
  cloudAuth.onChange = () => publishCloudState();
  playtimeTracker = new PlaytimeTracker({ dataDir, deviceName: hostname() }).load();
  service.cloudState = cloudAuth.getPublicState();
  service.playtime = playtimeTracker;
  helperPath = await prepareIconHelper();
  await ensureMissingProfileIcons();
  service.on('changed', () => {
    broadcast();
    updateTrayMenu();
  });
  service.on('launch-exit', () => {
    restoreLauncherAfterGameExit();
  });
  service.on('launch-start', ({ profileId }) => {
    try {
      const profile = service.profile(profileId);
      playtimeTracker.start(profile, gameSessionInfo(profile, PRESETS));
      service.emitChanged();
    } catch {
      /* A missing profile should not break the launch itself. */
    }
    void syncCloudPresence();
  });
  service.on('launch-exit', ({ profileId }) => {
    try {
      playtimeTracker.finish(profileId);
      service.emitChanged();
    } catch {
      /* Keep the game exit flow working even if local stats cannot be saved. */
    }
    void syncPendingPlaySessions();
    void syncCloudPresence();
  });
  cloudHeartbeat = setInterval(() => {
    try {
      playtimeTracker?.heartbeat();
    } catch {
      /* The next heartbeat can try again. */
    }
    if (playtimeTracker?.getPublicState().active.length) void syncCloudPresence();
  }, 30_000);
  cloudHeartbeat.unref?.();
  void syncPendingPlaySessions();
  void syncCloudPresence();

  registerIpc();
  createTray();
  installTestHooks();
  createWindow();
}

if (gotLock) {
  app.whenReady().then(start).catch((error) => {
    console.error(error);
    dialog.showErrorBox('Sytronic Runner could not start', error?.stack || String(error));
    app.quit();
  });
  app.on('before-quit', () => {
    isQuitting = true;
  });
  app.on('will-quit', () => {
    if (cloudHeartbeat) clearInterval(cloudHeartbeat);
    cloudHeartbeat = null;
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
    trayMenu = null;
    trayActions = null;
  });
  app.on('activate', () => {
    showMainWindow();
  });
  app.on('window-all-closed', () => {
    if (process.platform === 'darwin') return;
    if (!isQuitting && store?.state.settings.closeBehavior === 'tray') return;
    app.quit();
  });
}
