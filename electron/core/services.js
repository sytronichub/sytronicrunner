import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { strToU8, unzipSync, zipSync } from 'fflate';
import {
  analyzeEntries,
  parseModIni,
  readFolderEntries,
  readZipEntries,
  splitModUnits,
  writeEntries,
} from './archive.js';
import { buildProfileRecord } from './profiles.js';
import { clearManagedDeployment, patchD3dxIni, readDeployment, stageMods } from './deploy.js';
import { PRESETS } from './presets.js';
import {
  buildMinecraftLaunch,
  clearMinecraftDeployment,
  getMinecraftModDependencyReport,
  isMinecraftProfile,
  minecraftBaseVersion,
  minecraftLoaderInfo,
  parseMinecraftModMetadata,
  parseMinecraftResourcePackMetadata,
  readMinecraftDeployment,
  stageMinecraftMods,
  validateMinecraftMods,
} from './minecraft.js';
import { downloadModrinthDependency, versionSatisfies } from './minecraft-dependencies.js';
import { fetchModrinthProjectFile } from './modrinth.js';
import { LANGUAGE_SETTINGS, normalizeLanguage } from '../../shared/i18n.js';
import {
  clampText,
  exists,
  formatDuration,
  makeId,
  splitArgs,
} from './util.js';

export class RunnerService extends EventEmitter {
  constructor({ store, dataDir, resourcesDir, version = '0.6.11', systemLanguage = 'en' }) {
    super();
    this.store = store;
    this.dataDir = dataDir;
    this.resourcesDir = resourcesDir;
    this.version = version;
    this.systemLanguage = normalizeLanguage(systemLanguage);
    this.running = new Map();
    this.presetIcons = new Map();
    this.minecraftAccount = null;
    this.minecraftMode = 'online';
    this.minecraftLocalAccount = null;
    for (const preset of PRESETS) {
      try {
        const bytes = fs.readFileSync(path.join(this.resourcesDir, 'preset-icons', `${preset.id}.png`));
        if (bytes.length <= 512 * 1024) {
          this.presetIcons.set(preset.id, `data:image/png;base64,${bytes.toString('base64')}`);
        }
      } catch {
        // A missing bundled icon simply falls back to the game executable icon
        // or the generated geometric tile.
      }
    }
  }

  snapshot() {
    return {
      workspace: this.workspaceForRenderer(),
      presets: PRESETS.map((preset) => ({
        ...preset,
        iconDataUrl: this.presetIcons.get(preset.id) || null,
      })),
      runtime: {
        runningProfileIds: [...this.running.keys()],
        dataDir: this.dataDir,
        version: this.version,
        platform: process.platform,
        systemLanguage: this.systemLanguage,
        minecraftAccount: this.minecraftAccount || null,
        minecraftMode: this.minecraftMode,
        minecraftLocalAccount: this.minecraftLocalAccount || null,
      },
    };
  }

  workspaceForRenderer() {
    const workspace = this.store.publicState();
    for (const profile of workspace.profiles) {
      let customIcon = null;
      let exeIcon = null;
      try {
        const bytes = fs.readFileSync(path.join(this.dataDir, 'icons', `${profile.id}-custom.png`));
        if (bytes.length <= 2 * 1024 * 1024) {
          customIcon = `data:image/png;base64,${bytes.toString('base64')}`;
        }
      } catch {
        // No custom icon was configured.
      }
      try {
        const bytes = fs.readFileSync(path.join(this.dataDir, 'icons', `${profile.id}.png`));
        if (bytes.length <= 512 * 1024) {
          exeIcon = `data:image/png;base64,${bytes.toString('base64')}`;
        }
      } catch {
        // No executable icon is available.
      }
      if (exeIcon) profile.iconDataUrl = exeIcon;
      // Custom icon > bundled icon for a known game > icon read from the
      // selected executable > renderer's geometric tile.
      const presetIcon = this.presetIcons.get(profile.presetId) || null;
      profile.imageDataUrl = customIcon || presetIcon || exeIcon || null;
      profile.iconSource = customIcon ? 'custom' : presetIcon ? 'preset' : exeIcon ? 'exe' : 'none';
    }
    return workspace;
  }

  emitChanged() {
    this.emit('changed');
  }

  profile(profileId) {
    const profile = this.store.state.profiles.find((item) => item.id === profileId);
    if (!profile) throw new Error('That game profile was not found.');
    return profile;
  }

  mod(modId) {
    const mod = this.store.state.mods.find((item) => item.id === modId);
    if (!mod) throw new Error('That mod was not found in the library.');
    return mod;
  }

  ensureNotRunning(profileId) {
    if (this.running.has(profileId)) {
      throw new Error('Close the game before changing its profile or mods.');
    }
  }

  // ------------------------------------------------------------------ profiles

  addProfile(input) {
    const profile = buildProfileRecord(input);
    if (this.store.state.profiles.some((item) => item.name.toLowerCase() === profile.name.toLowerCase())) {
      throw new Error('A profile with that name already exists.');
    }
    this.store.state.profiles.push(profile);
    if (!this.store.state.activeProfileId) this.store.state.activeProfileId = profile.id;
    this.store.log('profile', 'Profile created', `${profile.name} · ${profile.loaderFamily}`);
    this.store.save();
    this.emitChanged();
    return profile;
  }

  updateProfile(profileId, input) {
    const existing = this.profile(profileId);
    this.ensureNotRunning(profileId);
    const next = buildProfileRecord(input, existing);
    if (
      this.store.state.profiles.some(
        (item) => item.id !== profileId && item.name.toLowerCase() === next.name.toLowerCase(),
      )
    ) {
      throw new Error('A profile with that name already exists.');
    }
    const pathsChanged =
      existing.exePath !== next.exePath ||
      existing.loaderPath !== next.loaderPath ||
      existing.loaderArgs !== next.loaderArgs ||
      existing.modsDir !== next.modsDir ||
      existing.loaderType !== next.loaderType ||
      existing.minecraftDir !== next.minecraftDir ||
      existing.minecraftVersion !== next.minecraftVersion ||
      existing.minecraftGameDir !== next.minecraftGameDir ||
      existing.javaPath !== next.javaPath;
    if (pathsChanged) {
      if (isMinecraftProfile(existing)) clearMinecraftDeployment(this.dataDir, existing);
      else clearManagedDeployment(this.dataDir, existing);
    }
    Object.assign(existing, next);
    this.store.log('profile', 'Profile updated', `${next.name} · next launch uses the new setup`);
    this.store.save();
    this.emitChanged();
    return existing;
  }

  removeProfile(profileId) {
    const profile = this.profile(profileId);
    this.ensureNotRunning(profileId);
    if (isMinecraftProfile(profile)) clearMinecraftDeployment(this.dataDir, profile);
    else clearManagedDeployment(this.dataDir, profile);
    const profileMods = this.store.state.mods.filter((mod) => mod.profileId === profileId);
    this.store.state.mods = this.store.state.mods.filter((mod) => mod.profileId !== profileId);
    fs.rmSync(path.join(this.dataDir, 'library', profileId), { recursive: true, force: true });
    fs.rmSync(path.join(this.dataDir, 'deploy', `${profileId}.json`), { force: true });
    fs.rmSync(path.join(this.dataDir, 'icons', `${profileId}.png`), { force: true });
    fs.rmSync(path.join(this.dataDir, 'icons', `${profileId}-custom.png`), { force: true });
    this.store.state.profiles = this.store.state.profiles.filter((item) => item.id !== profileId);
    if (this.store.state.activeProfileId === profileId) {
      this.store.state.activeProfileId = this.store.state.profiles[0]?.id || null;
    }
    this.store.log('profile', 'Profile removed', `${profile.name} · ${profileMods.length} library entries removed`);
    this.store.save();
    this.emitChanged();
  }

  setActiveProfile(profileId) {
    this.profile(profileId);
    this.store.state.activeProfileId = profileId;
    this.store.save();
    this.emitChanged();
  }

  // ---------------------------------------------------------------------- mods

  importModsFromEntries(profileId, entries) {
    const profile = this.profile(profileId);
    this.ensureNotRunning(profileId);
    if (profile.loaderType === 'none') {
      throw new Error('This profile only stores a game location. Add a launch method in Edit profile before importing mods.');
    }
    const units = splitModUnits(entries);
    const added = [];
    const now = new Date().toISOString();

    try {
      for (const unit of units) {
        const iniBuffer = unit.files.get('mod.ini');
        const ini = iniBuffer ? parseModIni(iniBuffer) : {};
        const name = clampText(ini.name || unit.name, 80) || 'Imported mod';
        const id = makeId('mod');
        const dest = path.join(this.dataDir, 'library', profileId, id);
        try {
          writeEntries(dest, unit.files);
        } catch (error) {
          fs.rmSync(dest, { recursive: true, force: true });
          throw error;
        }
        const stats = analyzeEntries(unit.files);
        const mod = {
          id,
          profileId,
          name,
          author: clampText(ini.author, 60),
          version: clampText(ini.version, 24),
          category: 'Uncategorised',
          description: clampText(ini.description, 500),
          enabled: false,
          sizeBytes: stats.sizeBytes,
          fileCount: stats.fileCount,
          installedAt: now,
          source: 'local',
        };
        this.store.state.mods.push(mod);
        added.push(mod);
      }
    } catch (error) {
      // A pack import is all-or-nothing: roll back entries already created in
      // memory and on disk so a malformed later folder cannot leave a partial
      // library that is not in workspace.json.
      for (const mod of added) {
        this.store.state.mods = this.store.state.mods.filter((item) => item.id !== mod.id);
        fs.rmSync(path.join(this.dataDir, 'library', profileId, mod.id), { recursive: true, force: true });
      }
      throw error;
    }

    this.store.log(
      'mod',
      added.length === 1 ? 'Mod imported' : 'Mods imported',
      `${added.length} added to ${profile.name} from local files · unarmed`,
    );
    this.store.save();
    this.emitChanged();
    return { added };
  }

  importMods(profileId, kind, sourcePath) {
    this.profile(profileId);
    this.ensureNotRunning(profileId);
    if (!sourcePath || !exists(sourcePath)) throw new Error('The selected import source no longer exists.');
    let entries;
    if (kind === 'folder') {
      entries = readFolderEntries(sourcePath);
    } else if (kind === 'zip') {
      if (path.extname(sourcePath).toLowerCase() !== '.zip') {
        throw new Error('Choose a .zip archive. Extract other archive types first.');
      }
      entries = readZipEntries(fs.readFileSync(sourcePath));
    } else {
      throw new Error('Choose a folder or a .zip archive to import.');
    }
    const result = this.importModsFromEntries(profileId, entries);
    this.emitChanged();
    return result;
  }

  importMinecraftMods(profileId, sourcePaths, kind = 'mod') {
    const profile = this.profile(profileId);
    if (!isMinecraftProfile(profile)) throw new Error('JAR mods can only be added to a Minecraft profile.');
    this.ensureNotRunning(profileId);
    const contentKind = ['mod', 'resourcepack', 'shader'].includes(kind) ? kind : 'mod';
    const expectedExtension = contentKind === 'mod' ? '.jar' : '.zip';
    const paths = Array.isArray(sourcePaths) ? sourcePaths : [];
    const added = [];
    const now = new Date().toISOString();
    try {
      for (const sourcePath of paths) {
        const source = path.resolve(String(sourcePath || ''));
        if (path.extname(source).toLowerCase() !== expectedExtension) {
          throw new Error(contentKind === 'mod' ? 'Choose Minecraft .jar mod files.' : 'Choose Minecraft .zip resource or shader packs.');
        }
        const stat = fs.statSync(source);
        if (!stat.isFile()) throw new Error('A selected Minecraft mod is not a file.');
        if (stat.size > 256 * 1024 * 1024) throw new Error('A Minecraft mod is larger than 256 MB.');
        const buffer = fs.readFileSync(source);
        const originalName = path.basename(source);
        const metadata =
          contentKind === 'mod'
            ? parseMinecraftModMetadata(buffer, originalName)
            : contentKind === 'resourcepack'
              ? parseMinecraftResourcePackMetadata(buffer, originalName)
              : {
                  name: originalName.replace(/\.zip$/i, ''),
                  author: '',
                  version: '',
                  description: '',
                };
        const id = makeId('mod');
        const dest = path.join(this.dataDir, 'library', profileId, id);
        fs.mkdirSync(dest, { recursive: true });
        const fileName = originalName;
        fs.writeFileSync(path.join(dest, fileName), buffer);
        const mod = {
          id,
          profileId,
          name: clampText(metadata.name, 80) || 'Imported mod',
          author: clampText(metadata.author, 60),
          version: clampText(metadata.version, 24),
          category: contentKind === 'mod' ? 'Minecraft' : contentKind === 'resourcepack' ? 'Resource packs' : 'Shader packs',
          description: clampText(metadata.description, 500),
          enabled: false,
          sizeBytes: stat.size,
          fileCount: 1,
          fileName,
          minecraftKind: contentKind,
          modId: contentKind === 'mod' ? metadata.modId || '' : '',
          modLoaders: contentKind === 'mod' ? metadata.loaders || [] : [],
          requiredMods: contentKind === 'mod' ? metadata.requiredMods || [] : [],
          modRequirements: contentKind === 'mod' ? metadata.modRequirements || [] : [],
          mcVersion: contentKind === 'mod' ? metadata.mcVersion || '' : '',
          installedAt: now,
          source: 'local',
        };
        this.store.state.mods.push(mod);
        added.push(mod);
      }
    } catch (error) {
      for (const mod of added) {
        this.store.state.mods = this.store.state.mods.filter((item) => item.id !== mod.id);
        fs.rmSync(path.join(this.dataDir, 'library', profileId, mod.id), { recursive: true, force: true });
      }
      throw error;
    }
    this.store.log(
      'mod',
      added.length === 1 ? 'Mod imported' : 'Mods imported',
      `${added.length} added to ${profile.name} from local files · unarmed`,
    );
    this.store.save();
    this.emitChanged();
    return { added };
  }

  redeployIfPreviouslyManaged(profile, hadDeployment) {
    if (!hadDeployment) return false;
    try {
      stageMods({
        dataDir: this.dataDir,
        profile,
        mods: this.store.state.mods.filter((mod) => mod.profileId === profile.id),
      });
      return true;
    } catch (error) {
      clearManagedDeployment(this.dataDir, profile);
      this.store.log('mod', 'Staging needs attention', error.message, profile.id);
      return false;
    }
  }

  toggleMod(modId, enabled) {
    const mod = this.mod(modId);
    const profile = this.profile(mod.profileId);
    this.ensureNotRunning(profile.id);
    const hadDeployment = isMinecraftProfile(profile)
      ? Object.values(readMinecraftDeployment(this.dataDir, profile.id)).some((files) => files.length > 0)
      : Boolean(readDeployment(this.dataDir, profile.id));
    mod.enabled = Boolean(enabled);
    this.store.log('mod', mod.enabled ? 'Mod armed' : 'Mod disarmed', `${mod.name} · ${profile.name}`);
    this.store.save();
    if (isMinecraftProfile(profile)) {
      if (hadDeployment) {
        try {
          stageMinecraftMods({
            dataDir: this.dataDir,
            profile,
            mods: this.store.state.mods.filter((item) => item.profileId === profile.id),
          });
        } catch (error) {
          this.store.log('mod', 'Staging needs attention', error.message, profile.id);
        }
      }
    } else if (hadDeployment) this.redeployIfPreviouslyManaged(profile, hadDeployment);
    this.emitChanged();
    return mod;
  }

  removeMod(modId) {
    const mod = this.mod(modId);
    const profile = this.profile(mod.profileId);
    this.ensureNotRunning(profile.id);
    const hadDeployment = isMinecraftProfile(profile)
      ? Object.values(readMinecraftDeployment(this.dataDir, profile.id)).some((files) => files.length > 0)
      : Boolean(readDeployment(this.dataDir, profile.id));
    if (hadDeployment) {
      if (isMinecraftProfile(profile)) clearMinecraftDeployment(this.dataDir, profile);
      else clearManagedDeployment(this.dataDir, profile);
    }
    this.store.state.mods = this.store.state.mods.filter((item) => item.id !== modId);
    fs.rmSync(path.join(this.dataDir, 'library', profile.id, mod.id), { recursive: true, force: true });
    this.store.log('mod', 'Mod removed', `${mod.name} · ${profile.name}`);
    this.store.save();
    if (hadDeployment) {
      if (isMinecraftProfile(profile)) {
        try {
          stageMinecraftMods({
            dataDir: this.dataDir,
            profile,
            mods: this.store.state.mods.filter((item) => item.profileId === profile.id),
          });
        } catch (error) {
          this.store.log('mod', 'Staging needs attention', error.message, profile.id);
        }
      } else this.redeployIfPreviouslyManaged(profile, hadDeployment);
    }
    this.emitChanged();
  }

  // -------------------------------------------------------------------- launching

  attachRunningSession(profile, child, startedAt, detail) {
    const profileId = profile.id;
    this.running.set(profileId, { child, startedAt });
    profile.lastPlayedAt = new Date().toISOString();
    this.store.log('launch', 'Launch requested', detail);
    this.store.save();
    this.emitChanged();

    let finalized = false;
    const finish = (code, signal, error = null) => {
      if (finalized) return;
      finalized = true;
      const activeRun = this.running.get(profileId);
      if (!activeRun || activeRun.child !== child) return;
      this.running.delete(profileId);
      const elapsed = formatDuration(Date.now() - startedAt);
      this.store.log(
        'launch',
        error ? 'Session ended with an error' : 'Session closed',
        error
          ? `${profile.name} · ${error.message}`
          : `${profile.name} · ${elapsed} · exit code ${code ?? 'n/a'}${signal ? ` · ${signal}` : ''}`,
      );
      this.store.save();
      this.emit('launch-exit', { profileId, code, signal, error });
      this.emitChanged();
    };
    child.once('exit', (code, signal) => finish(code, signal));
    child.once('error', (error) => finish(null, null, error));
    return { profileId, pid: child.pid };
  }

  async spawnTracked(profile, command, args, cwd, detail) {
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        // GUI launchers and games inherit Windows STARTUPINFO from spawn.
        // windowsHide:true sets SW_HIDE here and can make the game's first
        // window invisible even though the process is running. Never hide the
        // launched game/loader/Java process; only background helpers should be
        // hidden.
        windowsHide: false,
        stdio: 'ignore',
        shell: false,
        detached: false,
      });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
    } catch (error) {
      this.store.log('launch', 'Launch failed', `${profile.name} · ${error.message}`);
      this.store.save();
      this.emitChanged();
      throw new Error(`Could not start ${path.basename(command)}: ${error.message}`);
    }
    return this.attachRunningSession(profile, child, Date.now(), detail);
  }

  modpackKind(filePath) {
    const normalized = String(filePath || '').replace(/\\/g, '/');
    if (/^(?:(?:overrides|minecraft)\/)?mods\//.test(normalized)) return 'mod';
    if (/^(?:(?:overrides|minecraft)\/)?resourcepacks\//.test(normalized)) return 'resourcepack';
    if (/^(?:(?:overrides|minecraft)\/)?shaderpacks\//.test(normalized)) return 'shader';
    return null;
  }

  async importMinecraftModpack(profileId, sourcePath) {
    const profile = this.profile(profileId);
    if (!isMinecraftProfile(profile)) throw new Error('Modpacks can only be imported into a Minecraft profile.');
    this.ensureNotRunning(profileId);
    const extension = path.extname(String(sourcePath || '')).toLowerCase();
    if (!['.mrpack', '.zip'].includes(extension)) throw new Error('Choose a Modrinth .mrpack or HMCL .zip modpack.');
    let archive;
    try {
      archive = unzipSync(new Uint8Array(fs.readFileSync(sourcePath)));
    } catch {
      throw new Error('The selected modpack archive could not be read.');
    }
    const baseVersion = minecraftBaseVersion(profile.minecraftDir, profile.minecraftVersion);
    let index = null;
    if (archive['modrinth.index.json']) {
      try {
        index = JSON.parse(Buffer.from(archive['modrinth.index.json']).toString('utf8'));
      } catch {
        throw new Error('The modpack index could not be read.');
      }
      if (index?.game && index.game !== 'minecraft') throw new Error('This modpack is not a Minecraft modpack.');
      const targetVersion = index?.dependencies?.minecraft;
      if (targetVersion && String(targetVersion) !== String(baseVersion)) {
        throw new Error(`This modpack targets Minecraft ${targetVersion}, but the selected profile uses ${baseVersion}.`);
      }
    } else if (archive['modpack.json']) {
      let manifest;
      let packJson = null;
      try {
        manifest = JSON.parse(Buffer.from(archive['modpack.json']).toString('utf8'));
        if (archive['minecraft/pack.json']) {
          packJson = JSON.parse(Buffer.from(archive['minecraft/pack.json']).toString('utf8'));
        }
      } catch {
        throw new Error('This HMCL modpack metadata could not be read.');
      }
      const patches = Array.isArray(packJson?.patches) ? packJson.patches : [];
      const targetVersion =
        manifest?.gameVersion ||
        patches.find((patch) => String(patch?.id || '').toLowerCase() === 'game')?.version ||
        packJson?.inheritsFrom ||
        packJson?.clientVersion ||
        null;
      if (targetVersion && String(targetVersion) !== String(baseVersion)) {
        throw new Error(`This HMCL modpack targets Minecraft ${targetVersion}, but the selected profile uses ${baseVersion}.`);
      }
      const loaderPatch = patches.find((patch) => ['fabric', 'quilt', 'forge', 'neoforge'].includes(String(patch?.id || '').toLowerCase()));
      if (loaderPatch) {
        const expected = String(loaderPatch.id).toLowerCase();
        const info = minecraftLoaderInfo(profile);
        if (info.loader !== expected) {
          throw new Error(`This HMCL modpack uses ${expected}, but the selected profile uses ${info.loader}. Choose a profile with a matching mod loader.`);
        }
      }
    } else {
      throw new Error('This archive is neither a Modrinth .mrpack nor an HMCL modpack (modpack.json missing).');
    }
    const units = [];
    for (const [name, bytes] of Object.entries(archive)) {
      if (['modrinth.index.json', 'modpack.json', 'minecraft/pack.json', 'mcbbs.packmeta'].includes(name) || name.endsWith('/')) continue;
      const kind = this.modpackKind(name);
      if (kind) units.push({ kind, fileName: path.basename(name), bytes: Buffer.from(bytes) });
    }
    for (const entry of Array.isArray(index?.files) ? index.files : []) {
      const kind = this.modpackKind(entry?.path);
      if (!kind) continue;
      const url = String(entry?.downloads?.[0] || '');
      if (!/^https:\/\//.test(url)) throw new Error('A modpack file has an unsupported download URL.');
      let response;
      try {
        response = await fetch(url, { headers: { 'User-Agent': 'Sytronic-Runner/0.6.11' }, signal: AbortSignal.timeout(60_000) });
      } catch {
        throw new Error('Could not download a file referenced by the modpack.');
      }
      if (!response.ok) throw new Error(`Could not download a modpack file (${response.status}).`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length === 0 || bytes.length > 256 * 1024 * 1024) throw new Error('A modpack file has an invalid size.');
      units.push({ kind, fileName: path.basename(String(entry.path)), bytes });
    }
    if (units.length === 0) throw new Error('This modpack contains no mods, resource packs, or shader packs that Sytronic Runner can import.');
    const tempDir = path.join(this.dataDir, 'modpack-temp');
    fs.mkdirSync(tempDir, { recursive: true });
    const added = [];
    try {
      for (const unit of units) {
        const tempFile = path.join(tempDir, unit.fileName);
        fs.writeFileSync(tempFile, unit.bytes);
        const result = this.importMinecraftMods(profileId, [tempFile], unit.kind);
        for (const mod of result.added) {
          mod.enabled = true;
          added.push(mod);
        }
        fs.rmSync(tempFile, { force: true });
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    this.store.log('mod', 'Modpack imported', `${added.length} items from ${path.basename(sourcePath)} · ${profile.name}`);
    this.store.save();
    this.emitChanged();
    return { added };
  }

  async installModrinthProject(profileId, projectId) {
    const profile = this.profile(profileId);
    if (!isMinecraftProfile(profile)) throw new Error('Online MODs can only be installed into a Minecraft profile.');
    this.ensureNotRunning(profileId);
    const info = minecraftLoaderInfo(profile);
    if (!['fabric', 'quilt', 'forge', 'neoforge'].includes(info.loader)) {
      throw new Error('Online MOD search needs a Fabric, Quilt, Forge, or NeoForge profile. Choose a MOD base first.');
    }
    const file = await fetchModrinthProjectFile({
      projectId: String(projectId || ''),
      loader: info.loader,
      gameVersion: info.gameVersion,
    });
    if (!file) throw new Error('No Modrinth file is compatible with this profile’s Minecraft version and loader.');
    const tempDir = path.join(this.dataDir, 'modrinth-temp');
    const tempFile = path.join(tempDir, path.basename(file.filename));
    fs.mkdirSync(tempDir, { recursive: true });
    fs.writeFileSync(tempFile, file.bytes);
    try {
      const imported = this.importMinecraftMods(profileId, [tempFile], 'mod');
      const added = imported.added[0];
      if (added) {
        added.enabled = true;
        this.store.save();
        this.store.log(
          'mod',
          'MOD installed from Modrinth',
          `${added.name} · ${file.versionNumber || 'latest'} · ${profile.name}`,
          profileId,
        );
        this.emitChanged();
      }
      return { added: imported.added };
    } finally {
      fs.rmSync(tempFile, { force: true });
      try {
        fs.rmdirSync(tempDir);
      } catch {
        /* ignore */
      }
    }
  }

  exportMinecraftModpack(profileId, destination) {
    const profile = this.profile(profileId);
    if (!isMinecraftProfile(profile)) throw new Error('Only Minecraft profiles can be exported as a Modrinth modpack.');
    this.ensureNotRunning(profileId);
    if (path.extname(String(destination || '')).toLowerCase() !== '.mrpack') destination = `${destination}.mrpack`;
    const index = {
      formatVersion: 1,
      game: 'minecraft',
      versionId: '1.0.0',
      name: profile.name,
      files: [],
      dependencies: { minecraft: minecraftBaseVersion(profile.minecraftDir, profile.minecraftVersion) },
    };
    const archive = {};
    const used = new Set();
    let count = 0;
    for (const mod of this.store.state.mods.filter((item) => item.profileId === profileId)) {
      const kind = mod.minecraftKind || 'mod';
      const fileName = String(mod.fileName || '');
      if (!fileName) continue;
      const source = path.join(this.dataDir, 'library', profileId, mod.id, fileName);
      if (!fs.existsSync(source)) continue;
      const folder = kind === 'resourcepack' ? 'resourcepacks' : kind === 'shader' ? 'shaderpacks' : 'mods';
      let archiveName = `overrides/${folder}/${fileName}`;
      let suffix = 1;
      while (used.has(archiveName.toLowerCase())) {
        const extension = path.extname(fileName);
        archiveName = `overrides/${folder}/${path.basename(fileName, extension)}_${suffix}${extension}`;
        suffix += 1;
      }
      used.add(archiveName.toLowerCase());
      archive[archiveName] = new Uint8Array(fs.readFileSync(source));
      count += 1;
    }
    archive['modrinth.index.json'] = strToU8(JSON.stringify(index, null, 2));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, zipSync(archive));
    this.store.log('mod', 'Modpack exported', `${count} items · ${profile.name} · ${path.basename(destination)}`);
    this.store.save();
    this.emitChanged();
    return { path: destination, files: count };
  }

  async resolveMinecraftMissingMods(profile) {
    let report = getMinecraftModDependencyReport({
      profile,
      mods: this.store.state.mods.filter((mod) => mod.profileId === profile.id),
      dataDir: this.dataDir,
    });
    if (report.missing.length === 0 && report.mismatched.length === 0) return report;
    const tried = new Set();
    const attemptedMismatch = new Set();
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const mismatch = report.mismatched.find((entry) => !attemptedMismatch.has(`${entry.id}:${entry.range}`));
      if (mismatch) {
        attemptedMismatch.add(`${mismatch.id}:${mismatch.range}`);
        const found = await downloadModrinthDependency({
          modId: mismatch.id,
          range: mismatch.range,
          loader: report.loader,
          gameVersion: report.baseVersion,
        });
        if (found) {
          const tempDir = path.join(this.dataDir, 'dependency-temp');
          const tempFile = path.join(tempDir, path.basename(found.filename));
          fs.mkdirSync(tempDir, { recursive: true });
          fs.writeFileSync(tempFile, found.bytes);
          try {
            const imported = this.importMinecraftMods(profile.id, [tempFile], 'mod');
            const replacement = imported.added[0];
            if (replacement) {
              replacement.enabled = true;
              for (const existing of this.store.state.mods) {
                if (
                  existing.profileId === profile.id &&
                  (existing.minecraftKind || 'mod') === 'mod' &&
                  existing.modId === mismatch.id &&
                  existing.id !== replacement.id &&
                  !versionSatisfies(existing.version || '', mismatch.range)
                ) {
                  existing.enabled = false;
                }
              }
              this.store.save();
              this.store.log(
                'mod',
                'Dependency updated',
                `${replacement.name} · ${found.versionNumber} · satisfies ${mismatch.id} ${mismatch.range} · required by ${mismatch.by}`,
                profile.id,
              );
              this.emitChanged();
            }
          } catch {
            /* the final report still shows the unsatisfied version */
          } finally {
            fs.rmSync(tempFile, { force: true });
            try {
              fs.rmdirSync(tempDir);
            } catch {
              /* ignore */
            }
          }
        }
        report = getMinecraftModDependencyReport({
          profile,
          mods: this.store.state.mods.filter((mod) => mod.profileId === profile.id),
          dataDir: this.dataDir,
        });
        continue;
      }
      const missing = report.missing.find((entry) => !tried.has(entry.id));
      if (!missing) break;
      tried.add(missing.id);
      const existing = this.store.state.mods.find(
        (mod) => mod.profileId === profile.id && (mod.minecraftKind || 'mod') === 'mod' && mod.modId === missing.id,
      );
      if (existing) {
        if (!existing.enabled) {
          existing.enabled = true;
          this.store.save();
          this.store.log('mod', 'Dependency enabled', `${existing.name} · required by ${missing.by}`, profile.id);
          this.emitChanged();
        }
      } else {
        const found = await downloadModrinthDependency({
          modId: missing.id,
          range: missing.range,
          loader: report.loader,
          gameVersion: report.baseVersion,
        });
        if (!found) continue;
        const tempDir = path.join(this.dataDir, 'dependency-temp');
        const tempFile = path.join(tempDir, path.basename(found.filename));
        fs.mkdirSync(tempDir, { recursive: true });
        fs.writeFileSync(tempFile, found.bytes);
        try {
          const imported = this.importMinecraftMods(profile.id, [tempFile], 'mod');
          const mod = imported.added[0];
          if (mod) {
            mod.enabled = true;
            this.store.save();
            this.store.log(
              'mod',
              'Dependency downloaded',
              `${mod.name} · ${found.versionNumber} · required by ${missing.by} · Modrinth`,
              profile.id,
            );
            this.emitChanged();
          }
        } catch {
          /* the final validation reports the unresolved dependency */
        } finally {
          fs.rmSync(tempFile, { force: true });
          try {
            fs.rmdirSync(tempDir);
          } catch {
            /* ignore */
          }
        }
      }
      report = getMinecraftModDependencyReport({
        profile,
        mods: this.store.state.mods.filter((mod) => mod.profileId === profile.id),
        dataDir: this.dataDir,
      });
    }
    return report;
  }

  async launchMinecraftProfile(profile, options = {}) {
    if (!options.minecraftSession) {
      throw new Error('Sign in with a Microsoft account that owns Minecraft: Java Edition first.');
    }
    const clean = Boolean(options.clean);
    let profileMods = this.store.state.mods.filter((mod) => mod.profileId === profile.id);
    if (!clean) {
      let report = getMinecraftModDependencyReport({ profile, mods: profileMods, dataDir: this.dataDir });
      if (report.missing.length > 0 || report.mismatched.length > 0) report = await this.resolveMinecraftMissingMods(profile);
      if (report.issues.length > 0) throw new Error(`Minecraft MOD check failed: ${report.issues.join(' ')}`);
      profileMods = this.store.state.mods.filter((mod) => mod.profileId === profile.id);
    }
    let staged = { staged: 0, mode: 'none' };
    if (clean) {
      clearMinecraftDeployment(this.dataDir, profile);
    } else {
      try {
        staged = stageMinecraftMods({ dataDir: this.dataDir, profile, mods: profileMods });
      } catch (error) {
        throw new Error(`Could not stage mods: ${error.message}`);
      }
    }
    const launch = buildMinecraftLaunch({
      profile,
      dataDir: this.dataDir,
      clean,
      session: options.minecraftSession,
      appVersion: this.version,
      mods: profileMods,
    });
    const detail = clean
      ? `${profile.name} · ${launch.versionId} · clean launch · no MODs`
      : `${profile.name} · ${launch.versionId} · ${staged.staged} mod${staged.staged === 1 ? '' : 's'} armed · copied`;
    const result = await this.spawnTracked(profile, launch.command, launch.args, launch.cwd, detail);
    return { ...result, staged: clean ? 0 : staged.staged, mode: clean ? 'vanilla' : 'minecraft' };
  }

  async launchProfile(profileId, options = {}) {
    const profile = this.profile(profileId);
    if (this.running.has(profileId)) throw new Error(`${profile.name} is already running.`);
    if (isMinecraftProfile(profile)) return this.launchMinecraftProfile(profile, options);
    if (!exists(profile.exePath)) {
      throw new Error('The game executable could not be found. Edit the profile and update its game path.');
    }

    if (profile.loaderType === 'none') {
      const result = await this.spawnTracked(
        profile,
        profile.exePath,
        [],
        path.dirname(profile.exePath),
        `${profile.name} · direct launch · launch method not added`,
      );
      return { ...result, staged: 0, mode: 'vanilla' };
    }

    if (options.clean) {
      try {
        clearManagedDeployment(this.dataDir, profile);
      } catch {
        /* clean launch still runs the game executable directly */
      }
      const result = await this.spawnTracked(
        profile,
        profile.exePath,
        [],
        path.dirname(profile.exePath),
        `${profile.name} · clean launch · no MODs`,
      );
      return { ...result, staged: 0, mode: 'vanilla' };
    }

    if (!exists(profile.loaderPath)) {
      throw new Error('The launcher could not be found. Edit the profile and update its launcher path.');
    }

    let configNote = null;
    if (profile.loaderType === '3dmigoto') {
      const iniPath = path.join(path.dirname(profile.loaderPath), 'd3dx.ini');
      if (!exists(iniPath)) {
        throw new Error('d3dx.ini was not found next to the 3DMigoto loader. Check the loader installation.');
      }
      if (this.store.state.settings.autoConfigureD3dx) {
        const result = patchD3dxIni(iniPath, { exePath: profile.exePath });
        if (result.changed) configNote = 'd3dx.ini pointed at this game';
      }
    }

    const profileMods = this.store.state.mods.filter((mod) => mod.profileId === profileId);
    let staged;
    try {
      staged = stageMods({ dataDir: this.dataDir, profile, mods: profileMods });
    } catch (error) {
      throw new Error(`Could not stage mods: ${error.message}`);
    }
    const armed = profileMods.filter((mod) => mod.enabled);
    const detail = `${profile.name} · ${armed.length} mod${armed.length === 1 ? '' : 's'} armed · ${
      staged.mode === 'copy' ? 'copied' : 'linked'
    }${configNote ? ` · ${configNote}` : ''}`;
    const result = await this.spawnTracked(profile, profile.loaderPath, splitArgs(profile.loaderArgs), path.dirname(profile.loaderPath), detail);
    return { ...result, staged: staged.staged, mode: staged.mode };
  }

  // -------------------------------------------------------------------- settings

  updateSettings(patch) {
    let changed = false;
    if (typeof patch?.autoConfigureD3dx === 'boolean') {
      this.store.state.settings.autoConfigureD3dx = patch.autoConfigureD3dx;
      changed = true;
    }
    if (['ask', 'tray', 'exit'].includes(patch?.closeBehavior)) {
      if (this.store.state.settings.closeBehavior !== patch.closeBehavior) {
        this.store.state.settings.closeBehavior = patch.closeBehavior;
        changed = true;
      }
    }
    if (LANGUAGE_SETTINGS.includes(patch?.language)) {
      if (this.store.state.settings.language !== patch.language) {
        this.store.state.settings.language = patch.language;
        changed = true;
      }
    }
    if (['hide', 'minimize', 'keep'].includes(patch?.gameLaunchBehavior)) {
      if (this.store.state.settings.gameLaunchBehavior !== patch.gameLaunchBehavior) {
        this.store.state.settings.gameLaunchBehavior = patch.gameLaunchBehavior;
        changed = true;
      }
    }
    if (changed) {
      this.store.save();
      this.emitChanged();
    }
  }
}
