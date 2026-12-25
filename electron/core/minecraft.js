import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';
import { versionSatisfies } from './minecraft-dependencies.js';

export const MINECRAFT_PRESET_ID = 'minecraft';

export function isMinecraftProfile(profile) {
  return profile?.presetId === MINECRAFT_PRESET_ID;
}

/** The install root (versions/libraries/assets) and the per-profile game directory can differ. */
export function minecraftGameDirectory(profile) {
  if (profile?.minecraftGameDir) return path.resolve(String(profile.minecraftGameDir));
  const root = String(profile?.minecraftDir || '');
  if (profile?.minecraftIsolation && profile?.minecraftVersion) {
    return path.join(root, 'versions', String(profile.minecraftVersion), 'sytronic');
  }
  return root;
}

function detectLoader(id, data) {
  const libraries = Array.isArray(data?.libraries) ? data.libraries.map((item) => item?.name || '').join(' ') : '';
  const text = `${id} ${libraries}`.toLowerCase();
  if (text.includes('fabric-loader') || text.includes('net.fabricmc:fabric-loader')) return 'fabric';
  if (text.includes('quilt-loader') || text.includes('org.quiltmc:quilt-loader')) return 'quilt';
  if (text.includes('liteloader')) return 'liteloader';
  if (text.includes('optifine')) return 'optifine';
  if (text.includes('neoforge')) return 'neoforge';
  if (/\bforge\b/.test(text) || text.includes('minecraftforge')) return 'forge';
  return 'vanilla';
}

/** List the installed vanilla versions and mod-loader bases in a .minecraft folder. */
export function listMinecraftVersions(gameDir) {
  const root = String(gameDir || '').trim();
  if (!root) throw new Error('Choose your Minecraft game folder first.');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('That Minecraft game folder was not found.');
  }
  const versionsDir = path.join(root, 'versions');
  if (!fs.existsSync(versionsDir) || !fs.statSync(versionsDir).isDirectory()) {
    return [];
  }
  const versions = [];
  for (const entry of fs.readdirSync(versionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const jsonPath = path.join(versionsDir, entry.name, `${entry.name}.json`);
    if (!fs.existsSync(jsonPath)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      if (!data || typeof data !== 'object') continue;
      versions.push({
        id: entry.name,
        type: String(data.type || 'release'),
        loader: detectLoader(entry.name, data),
        inheritsFrom: data.inheritsFrom ? String(data.inheritsFrom) : null,
        releaseTime: data.releaseTime || data.time || null,
      });
    } catch {
      // Ignore a malformed version entry; the rest of the folder is still usable.
    }
  }
  const loaderRank = { vanilla: 0, fabric: 1, quilt: 2, forge: 3, neoforge: 4 };
  return versions.sort((left, right) => {
    const time = String(right.releaseTime || '').localeCompare(String(left.releaseTime || ''));
    if (time !== 0) return time;
    const loader = (loaderRank[left.loader] ?? 9) - (loaderRank[right.loader] ?? 9);
    return loader !== 0 ? loader : left.id.localeCompare(right.id);
  });
}

function loadVersion(gameDir, versionId) {
  const jsonPath = path.join(gameDir, 'versions', versionId, `${versionId}.json`);
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`Minecraft version "${versionId}" was not found. Refresh the version list or install it with the official launcher.`);
  }
  try {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch {
    throw new Error(`Minecraft version "${versionId}" has an invalid version file.`);
  }
}

function resolveChain(gameDir, versionId) {
  const chain = [];
  const seen = new Set();
  let current = versionId;
  while (current) {
    if (seen.has(current)) throw new Error('The selected Minecraft version has a circular inheritance chain.');
    seen.add(current);
    const data = loadVersion(gameDir, current);
    chain.push({ id: current, data });
    current = data.inheritsFrom ? String(data.inheritsFrom) : null;
  }
  return chain.reverse();
}

export function requiredJavaMajorForVersion(gameDir, versionId) {
  let major = null;
  for (const { data } of resolveChain(gameDir, versionId)) {
    if (Number(data.javaVersion?.majorVersion) > 0) major = Number(data.javaVersion.majorVersion);
  }
  return major;
}

function platformContext() {
  const osName = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
  const arch =
    process.arch === 'x64' ? 'x86_64' : process.arch === 'ia32' ? 'x86' : process.arch === 'arm64' ? 'arm64' : process.arch;
  return {
    osName,
    osVersion: os.release(),
    arch,
    archBits: process.arch === 'ia32' ? '32' : '64',
    features: {
      is_demo_user: false,
      has_custom_resolution: false,
      has_quick_plays_support: false,
      is_quick_play_singleplayer: false,
      is_quick_play_multiplayer: false,
      is_quick_play_realms: false,
    },
  };
}

function ruleMatches(rule, context) {
  if (rule?.os) {
    if (rule.os.name && rule.os.name !== context.osName) return false;
    if (rule.os.arch) {
      const wanted = String(rule.os.arch);
      const archEquivalent =
        wanted === context.arch ||
        (context.arch === 'x86_64' && ['x64', 'amd64', 'x86_64'].includes(wanted)) ||
        (context.arch === 'x86' && ['x86', 'i386', 'ia32'].includes(wanted));
      if (!archEquivalent) return false;
    }
    if (rule.os.version) {
      try {
        if (!new RegExp(String(rule.os.version)).test(context.osVersion)) return false;
      } catch {
        if (String(rule.os.version) !== context.osVersion) return false;
      }
    }
  }
  if (rule?.features) {
    for (const [feature, wanted] of Object.entries(rule.features)) {
      if (Boolean(context.features[feature]) !== Boolean(wanted)) return false;
    }
  }
  return true;
}

function rulesAllow(rules, context) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (rule?.action === 'allow' && ruleMatches(rule, context)) allowed = true;
    else if (rule?.action === 'disallow' && ruleMatches(rule, context)) allowed = false;
  }
  return allowed;
}

function mavenPath(name, classifier = null) {
  const parts = String(name || '').split(':');
  if (parts.length < 3) return null;
  const [group, artifact, version] = parts;
  const extension = parts.length >= 5 ? parts[4] : 'jar';
  const suffix = classifier || (parts.length >= 4 ? parts[3] : '');
  return path.join(
    ...group.split('.'),
    artifact,
    version,
    `${artifact}-${version}${suffix ? `-${suffix}` : ''}.${extension}`,
  );
}

/** Identity used to replace a library version with a child override. */
function libraryIdentity(name) {
  const parts = String(name || '').split(':');
  if (parts.length < 3) return String(name || '');
  const classifier = parts.length >= 4 ? parts[3] : '';
  const extension = parts.length >= 5 ? parts[4] : 'jar';
  return `${parts[0]}:${parts[1]}:${classifier}:${extension}`;
}

function expandArgument(value, replacements) {
  if (typeof value !== 'string') return null;
  let missing = false;
  const expanded = value.replace(/\$\{([^}]+)\}/g, (_match, key) => {
    if (replacements[key] !== undefined) return String(replacements[key]);
    missing = true;
    return '';
  });
  if (!expanded && missing) return null;
  return expanded;
}

function expandArguments(list, context, replacements) {
  const result = [];
  for (const item of list || []) {
    if (typeof item === 'string') {
      const value = expandArgument(item, replacements);
      if (value !== null) result.push(value);
      continue;
    }
    if (item && typeof item === 'object' && rulesAllow(item.rules, context)) {
      const value = expandArgument(item.value, replacements);
      if (value !== null) result.push(value);
    }
  }
  return result;
}

const javaVersionCache = new Map();

export function parseJavaMajorVersion(output) {
  const text = String(output || '');
  const quoted = /version\s+"([^"]+)"/i.exec(text)?.[1] || '';
  const legacy = /^1\.(\d+)/.exec(quoted);
  if (legacy) return Number(legacy[1]);
  const modern = /^(\d+)/.exec(quoted);
  return modern ? Number(modern[1]) : null;
}

function javaMajorVersion(executable) {
  if (javaVersionCache.has(executable)) return javaVersionCache.get(executable);
  let major = null;
  try {
    const result = spawnSync(executable, ['-version'], { encoding: 'utf8', timeout: 6000, windowsHide: true });
    major = parseJavaMajorVersion(`${result.stderr || ''}\n${result.stdout || ''}`);
  } catch {
    major = null;
  }
  javaVersionCache.set(executable, major);
  return major;
}

function collectJavaCandidates(profile, gameDir, env, extraRuntimeRoots = []) {
  const candidates = [];
  if (profile.javaPath) candidates.push(profile.javaPath);
  if (env.JAVA_HOME) {
    candidates.push(path.join(env.JAVA_HOME, 'bin', 'javaw.exe'), path.join(env.JAVA_HOME, 'bin', 'java.exe'));
  }
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    candidates.push(path.join(dir, 'javaw.exe'), path.join(dir, 'java.exe'), path.join(dir, 'java'));
  }
  const scanRuntime = (root, depth = 0, maxDepth = 4) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) scanRuntime(full, depth + 1, maxDepth);
      else if (/^(javaw?|java)\.exe$|^java$/i.test(entry.name)) candidates.push(full);
    }
  };
  scanRuntime(path.join(gameDir, 'runtime'));
  for (const root of extraRuntimeRoots) {
    if (root) scanRuntime(root);
  }
  const commonRoots = [
    env.ProgramFiles && path.join(env.ProgramFiles, 'Java'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Eclipse Adoptium'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Temurin'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Microsoft'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Zulu'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'BellSoft'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Amazon Corretto'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Java'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Eclipse Adoptium'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Zulu'),
  ].filter(Boolean);
  for (const root of commonRoots) scanRuntime(root, 0, 3);
  return [...new Set(candidates.map((candidate) => String(candidate || '')).filter(Boolean))];
}

export function findJavaExecutable(profile, gameDir, env = process.env, requiredMajor = null, extraRuntimeRoots = []) {
  if (profile.javaPath && fs.existsSync(profile.javaPath) && fs.statSync(profile.javaPath).isFile()) {
    return profile.javaPath;
  }
  const evaluated = collectJavaCandidates(profile, gameDir, env, extraRuntimeRoots)
    .filter((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
    .map((candidate) => ({ path: candidate, major: javaMajorVersion(candidate) }));
  if (evaluated.length === 0) {
    throw new Error('Java was not found. Set the Java executable in the Minecraft profile, or install a Java runtime.');
  }
  const detected = evaluated.filter((candidate) => candidate.major);
  if (requiredMajor && detected.length > 0) {
    const exact = detected.find((candidate) => candidate.major === Number(requiredMajor));
    if (exact) return exact.path;
    const newer = detected.filter((candidate) => candidate.major > Number(requiredMajor)).sort((a, b) => a.major - b.major)[0];
    if (newer) return newer.path;
    return detected.sort((a, b) => b.major - a.major)[0].path;
  }
  return (detected[0] || evaluated[0]).path;
}

/**
 * Resolve version inheritance, libraries, natives, assets, and the complete
 * argument list for a Minecraft Java launch. Supports vanilla and installed
 * Fabric / Quilt / Forge / NeoForge version JSONs.
 */
export function buildMinecraftLaunch({ profile, dataDir, clean = false, session, appVersion = '0.0.0', mods = [] }) {
  const installDir = path.resolve(String(profile.minecraftDir || ''));
  if (!fs.existsSync(installDir) || !fs.statSync(installDir).isDirectory()) {
    throw new Error('The Minecraft game folder could not be found. Edit the profile and check its path.');
  }
  const gameDir = minecraftGameDirectory({ ...profile, minecraftDir: installDir });
  fs.mkdirSync(gameDir, { recursive: true });
  const selectedId = String(profile.minecraftVersion || '');
  if (!selectedId) throw new Error('Select a Minecraft version or mod base first.');
  if (!session?.accessToken || !session?.name || !session?.id) {
    throw new Error('Minecraft needs an online Microsoft account or a local offline username before launch.');
  }

  const selectedChain = resolveChain(installDir, selectedId);
  const baseVersionId = selectedChain[0].id;
  const launchVersionId = clean ? baseVersionId : selectedId;
  const chain = clean ? resolveChain(installDir, launchVersionId) : selectedChain;
  const context = platformContext();

  const libraries = new Map();
  const jvmArguments = [];
  const gameArguments = [];
  let legacyArguments = null;
  let mainClass = '';
  let assetIndex = null;
  let assetsName = null;
  let versionType = 'release';
  let clientDownload = null;
  let loggingClient = null;
  let requiredJavaMajor = null;

  for (const { data } of chain) {
    for (const library of data.libraries || []) {
      if (library?.name) libraries.set(libraryIdentity(library.name), library);
    }
    if (data.arguments?.jvm) jvmArguments.push(...data.arguments.jvm);
    if (data.arguments?.game) gameArguments.push(...data.arguments.game);
    if (data.minecraftArguments) legacyArguments = data.minecraftArguments;
    if (data.mainClass) mainClass = data.mainClass;
    if (data.assetIndex) assetIndex = data.assetIndex;
    if (data.assets) assetsName = data.assets;
    if (data.type) versionType = data.type;
    if (data.downloads?.client) clientDownload = data.downloads.client;
    if (data.logging?.client) loggingClient = data.logging.client;
    if (Number(data.javaVersion?.majorVersion) > 0) requiredJavaMajor = Number(data.javaVersion.majorVersion);
  }
  if (!mainClass) throw new Error('The selected Minecraft version does not define a main class.');

  const librariesDir = path.join(installDir, 'libraries');
  const classpathEntries = [];
  const nativeJars = [];
  const missing = [];
  for (const library of libraries.values()) {
    if (!rulesAllow(library.rules, context)) continue;
    const artifactPath = library.downloads?.artifact?.path || mavenPath(library.name);
    if (artifactPath) classpathEntries.push(path.join(librariesDir, ...String(artifactPath).split('/')));
    const nativeClassifierTemplate = library.natives?.[context.osName];
    if (nativeClassifierTemplate) {
      const classifier = String(nativeClassifierTemplate).replace('${arch}', context.archBits);
      const nativePath = library.downloads?.classifiers?.[classifier]?.path || mavenPath(library.name, classifier);
      if (nativePath) nativeJars.push(path.join(librariesDir, ...String(nativePath).split('/')));
    }
  }
  const requiredLibraryFiles = uniqueList([...classpathEntries, ...nativeJars]);
  for (const file of requiredLibraryFiles) {
    if (!fs.existsSync(file)) missing.push(path.basename(file));
  }

  let clientJar;
  if (clientDownload?.path) {
    const relative = String(clientDownload.path);
    clientJar = path.isAbsolute(relative) ? relative : path.join(installDir, 'versions', relative);
  } else {
    clientJar = path.join(installDir, 'versions', baseVersionId, `${baseVersionId}.jar`);
  }
  if (!fs.existsSync(clientJar)) missing.push(path.basename(clientJar));
  if (missing.length > 0) {
    throw new Error(
      `Minecraft files are incomplete (${[...new Set(missing)].slice(0, 4).join(', ')}). Open the official Minecraft launcher once to finish installing this version.`,
    );
  }

  const assetsDir = path.join(installDir, 'assets');
  const assetIndexId = assetIndex?.id || assetsName || 'legacy';
  const assetIndexPath = path.join(assetsDir, 'indexes', `${assetIndexId}.json`);
  if (!fs.existsSync(assetIndexPath)) {
    throw new Error('Minecraft assets for this version are missing. Open the official Minecraft launcher once to finish installing it.');
  }
  let assetIndexData = {};
  try {
    assetIndexData = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8'));
  } catch {
    assetIndexData = {};
  }
  const gameAssetsDir = assetIndexData.virtual
    ? path.join(assetsDir, 'virtual', assetIndexId)
    : assetIndexData.map_to_resources
      ? path.join(installDir, 'resources')
      : assetsDir;

  const nativesDir = path.join(dataDir, 'minecraft-natives', profile.id);
  fs.rmSync(nativesDir, { recursive: true, force: true });
  fs.mkdirSync(nativesDir, { recursive: true });
  const nativeExtension = /\.(dll|so|dylib)$/i;
  for (const jar of uniqueList(nativeJars)) {
    let extracted;
    try {
      extracted = unzipSync(new Uint8Array(fs.readFileSync(jar)), {
        filter: (file) => !file.name.endsWith('/') && !file.name.startsWith('META-INF/') && nativeExtension.test(file.name),
      });
    } catch {
      throw new Error(`Could not read a Minecraft native library: ${path.basename(jar)}.`);
    }
    for (const [name, bytes] of Object.entries(extracted)) {
      const target = path.resolve(nativesDir, name);
      if (!target.startsWith(path.resolve(nativesDir) + path.sep)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    }
  }

  const classpath = uniqueList([...classpathEntries, clientJar]).join(path.delimiter);
  const javaExecutable = findJavaExecutable(profile, installDir, process.env, requiredJavaMajor, [path.join(dataDir, 'runtimes')]);
  const replacements = {
    auth_player_name: session.name,
    version_name: launchVersionId,
    game_directory: gameDir,
    assets_root: assetsDir,
    assets_index_name: assetIndexId,
    game_assets: gameAssetsDir,
    auth_uuid: session.id,
    auth_access_token: session.accessToken,
    auth_session: `token:${session.accessToken}:${session.id}`,
    clientid: 'sytronic-runner',
    auth_xuid: session.xuid || '',
    user_type: session.userType || 'msa',
    version_type: versionType,
    user_properties: '{}',
    natives_directory: nativesDir,
    launcher_name: 'Sytronic Runner',
    launcher_version: appVersion,
    classpath,
    classpath_separator: path.delimiter,
    library_directory: librariesDir,
  };

  let jvm = jvmArguments.length > 0
    ? expandArguments(jvmArguments, context, replacements)
    : ['-Djava.library.path=${natives_directory}', '-Dminecraft.launcher.brand=${launcher_name}', '-Dminecraft.launcher.version=${launcher_version}', '-cp', '${classpath}']
      .map((item) => expandArgument(item, replacements));
  jvm = jvm.filter(Boolean);
  // Forge/NeoForge pass -DignoreList=...,${version_name}.jar to exclude the raw
  // Minecraft client jar from the module path. For inherited profiles the jar
  // actually on our classpath is named after the base version (for example
  // 1.20.4.jar), not the selected loader profile. SecureJarHandler would
  // otherwise see both the raw and patched client modules and fail with a
  // split-package ResolutionException.
  const actualClientJarName = path.basename(clientJar);
  jvm = jvm.map((argument) => {
    if (!/^-DignoreList=/i.test(argument)) return argument;
    const entries = argument.slice('-DignoreList='.length).split(',');
    return entries.includes(actualClientJarName) ? argument : `${argument},${actualClientJarName}`;
  });
  if (!jvm.includes('-cp') && !jvm.includes('-classpath')) {
    jvm.push('-Djava.library.path=' + nativesDir, '-cp', classpath);
  }
  const memoryMB = Math.min(32768, Math.max(512, Number(profile.minecraftMemoryMB) || 2048));
  if (!jvm.some((item) => /^-Xm[sx]/.test(item))) jvm.unshift(`-Xmx${memoryMB}M`);
  if (loggingClient?.argument && loggingClient?.file?.id) {
    const loggingPath = path.join(assetsDir, 'log_configs', String(loggingClient.file.id));
    if (fs.existsSync(loggingPath)) {
      jvm.push(String(loggingClient.argument).replace(/\$\{path\}/g, loggingPath));
    }
  }
  if (session.authlibApiRoot) {
    if (!session.authlibJar || !fs.existsSync(session.authlibJar)) {
      throw new Error('authlib-injector is missing. Sign in to the third-party account again.');
    }
    jvm.unshift(`-javaagent:${session.authlibJar}=${session.authlibApiRoot}`);
  }

  let game = legacyArguments
    ? legacyArguments.split(/\s+/).filter(Boolean)
    : gameArguments.length > 0
      ? expandArguments(gameArguments, context, replacements)
      : [];
  if (!legacyArguments && game.length === 0) {
    throw new Error('The selected Minecraft version has no launch arguments.');
  }
  if (legacyArguments) game = game.map((item) => expandArgument(item, replacements)).filter(Boolean);

  const enabledMods = clean ? [] : mods.filter((mod) => mod.enabled);
  return {
    command: javaExecutable,
    args: [...jvm, mainClass, ...game],
    cwd: gameDir,
    versionId: launchVersionId,
    selectedVersionId: selectedId,
    clean: Boolean(clean),
    modCount: enabledMods.length,
  };
}

function uniqueList(items) {
  return [...new Set(items)];
}

// ------------------------------------------------------------------- staging

function deploymentFile(dataDir, profileId) {
  return path.join(dataDir, 'deploy', `minecraft-${profileId}.json`);
}

export function readMinecraftDeployment(dataDir, profileId) {
  const file = deploymentFile(dataDir, profileId);
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data && Array.isArray(data.files)) return { mods: data.files, resourcepacks: [], shaderpacks: [] };
    if (data && data.groups) {
      return {
        mods: Array.isArray(data.groups.mods) ? data.groups.mods : [],
        resourcepacks: Array.isArray(data.groups.resourcepacks) ? data.groups.resourcepacks : [],
        shaderpacks: Array.isArray(data.groups.shaderpacks) ? data.groups.shaderpacks : [],
      };
    }
  } catch {
    /* no deployment */
  }
  return { mods: [], resourcepacks: [], shaderpacks: [] };
}

/** Add/remove only Sytronic-managed resource packs in options.txt; leave user entries alone. */
function updateManagedResourcePackOptions(gameDir, removeNames = [], addNames = []) {
  if (removeNames.length === 0 && addNames.length === 0) return;
  const optionsPath = path.join(gameDir, 'options.txt');
  let lines = [];
  try {
    if (fs.existsSync(optionsPath)) lines = fs.readFileSync(optionsPath, 'utf8').split(/\r?\n/);
  } catch {
    return;
  }
  const index = lines.findIndex((line) => line.startsWith('resourcePacks:'));
  let packs = [];
  if (index >= 0) {
    try {
      const parsed = JSON.parse(lines[index].slice('resourcePacks:'.length));
      if (Array.isArray(parsed)) packs = parsed.map(String);
    } catch {
      packs = [];
    }
  }
  const removeSet = new Set(removeNames.map((name) => `file/${name}`));
  packs = packs.filter((entry) => !removeSet.has(entry));
  for (const name of addNames) {
    const entry = `file/${name}`;
    if (!packs.includes(entry)) packs.push(entry);
  }
  const value = `resourcePacks:${JSON.stringify(packs)}`;
  if (index >= 0) lines[index] = value;
  else if (addNames.length > 0) {
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    lines.push(value, '');
  } else {
    return;
  }
  try {
    fs.mkdirSync(gameDir, { recursive: true });
    fs.writeFileSync(optionsPath, lines.join('\n'), 'utf8');
  } catch {
    /* options.txt is optional; launch still works if it is read-only */
  }
}

function updateShaderConfigFile(filePath, removeNames = [], addNames = [], iris = false) {
  if (removeNames.length === 0 && addNames.length === 0) return;
  let lines = [];
  try {
    if (fs.existsSync(filePath)) lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  } catch {
    return;
  }
  const find = (key) => lines.findIndex((line) => line.trim().startsWith(`${key}=`));
  const set = (key, value) => {
    const index = find(key);
    if (index >= 0) lines[index] = `${key}=${value}`;
    else {
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      lines.push(`${key}=${value}`, '');
    }
  };
  const currentIndex = find('shaderPack');
  const current = currentIndex >= 0 ? lines[currentIndex].slice(lines[currentIndex].indexOf('=') + 1).trim() : '';
  if (removeNames.length > 0 && removeNames.includes(current)) {
    set('shaderPack', '');
    if (iris) set('enableShaders', 'false');
  }
  if (addNames.length > 0) {
    set('shaderPack', addNames[0]);
    if (iris) set('enableShaders', 'true');
  }
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
  } catch {
    /* shader config is best-effort; the pack file is still staged */
  }
}

function updateManagedShaderConfigs(gameDir, removeNames = [], addNames = []) {
  updateShaderConfigFile(path.join(gameDir, 'config', 'iris.properties'), removeNames, addNames, true);
  updateShaderConfigFile(path.join(gameDir, 'optionsshaders.txt'), removeNames, addNames, false);
}

export function clearMinecraftDeployment(dataDir, profile, modsDirOverride = null) {
  const root = minecraftGameDirectory(profile) || profile.minecraftDir || '';
  const groups = readMinecraftDeployment(dataDir, profile.id);
  const directories = {
    mods: modsDirOverride || path.join(root, 'mods'),
    resourcepacks: path.join(root, 'resourcepacks'),
    shaderpacks: path.join(root, 'shaderpacks'),
  };
  let removed = 0;
  for (const kind of Object.keys(directories)) {
    const dir = directories[kind];
    if (dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      for (const name of groups[kind] || []) {
        if (!name || path.basename(name) !== name) continue;
        try {
          fs.rmSync(path.join(dir, name), { force: true });
          removed += 1;
        } catch {
          /* ignore individual cleanup failure */
        }
      }
    }
  }
  if (groups.resourcepacks?.length) updateManagedResourcePackOptions(root, groups.resourcepacks, []);
  if (groups.shaderpacks?.length) updateManagedShaderConfigs(root, groups.shaderpacks, []);
  fs.rmSync(deploymentFile(dataDir, profile.id), { force: true });
  return removed;
}

export function stageMinecraftMods({ dataDir, profile, mods }) {
  clearMinecraftDeployment(dataDir, profile);
  const gameDir = minecraftGameDirectory(profile);
  const groups = { mods: [], resourcepacks: [], shaderpacks: [] };
  const directories = {
    mods: path.join(gameDir, 'mods'),
    resourcepacks: path.join(gameDir, 'resourcepacks'),
    shaderpacks: path.join(gameDir, 'shaderpacks'),
  };
  const enabled = mods.filter((mod) => mod.enabled);
  for (const mod of enabled) {
    const fileName = String(mod.fileName || '').trim();
    if (!fileName || path.basename(fileName) !== fileName) continue;
    const source = path.join(dataDir, 'library', profile.id, mod.id, fileName);
    if (!fs.existsSync(source)) throw new Error(`The jar for ${mod.name} is missing from the library.`);
    const managedName = `syt_${mod.id}__${fileName}`.replace(/[<>:"/\\|?*]/g, '_');
    const kind = mod.minecraftKind === 'resourcepack' ? 'resourcepacks' : mod.minecraftKind === 'shader' ? 'shaderpacks' : 'mods';
    fs.mkdirSync(directories[kind], { recursive: true });
    fs.copyFileSync(source, path.join(directories[kind], managedName));
    groups[kind].push(managedName);
  }
  fs.mkdirSync(path.dirname(deploymentFile(dataDir, profile.id)), { recursive: true });
  fs.writeFileSync(deploymentFile(dataDir, profile.id), JSON.stringify({ groups }, null, 2));
  if (groups.resourcepacks.length) updateManagedResourcePackOptions(gameDir, [], groups.resourcepacks);
  if (groups.shaderpacks.length) updateManagedShaderConfigs(gameDir, [], groups.shaderpacks);
  return { staged: Object.values(groups).reduce((sum, list) => sum + list.length, 0), mode: 'copied' };
}

/** Optional pack.mcmeta metadata for a resource pack zip. */
export function parseMinecraftResourcePackMetadata(buffer, fileName = '') {
  const fallback = {
    name: path.basename(String(fileName || 'pack.zip')).replace(/\.zip$/i, '') || 'Resource pack',
    author: '',
    version: '',
    description: '',
    modId: '',
    loaders: [],
    requiredMods: [],
    modRequirements: [],
    mcVersion: '',
  };
  try {
    const files = unzipSync(new Uint8Array(buffer), { filter: (file) => file.name === 'pack.mcmeta' });
    if (!files['pack.mcmeta']) return fallback;
    const data = JSON.parse(new TextDecoder().decode(files['pack.mcmeta']));
    const description = typeof data?.pack?.description === 'string' ? data.pack.description : '';
    return { ...fallback, description: String(description).replace(/§./g, '').slice(0, 500) };
  } catch {
    return fallback;
  }
}

// --------------------------------------------------------- Minecraft JAR metadata

function metadataAuthors(value) {
  if (!value) return '';
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item : item?.name || item?.login || ''))
      .filter(Boolean)
      .slice(0, 4)
      .join(', ');
  }
  if (typeof value === 'object') return Object.keys(value).slice(0, 4).join(', ');
  return String(value).slice(0, 80);
}

/** Read optional name/author/version/description metadata from common mod JAR descriptors. */
export function parseMinecraftModMetadata(buffer, fileName = '') {
  const fallback = {
    name: path.basename(String(fileName || 'mod.jar')).replace(/\.jar$/i, '') || 'Imported mod',
    author: '',
    version: '',
    description: '',
    modId: '',
  };
  let files;
  try {
    files = unzipSync(new Uint8Array(buffer), {
      filter: (file) =>
        ['fabric.mod.json', 'quilt.mod.json', 'META-INF/mods.toml', 'META-INF/neoforge.mods.toml', 'mcmod.info'].includes(file.name),
    });
  } catch {
    return fallback;
  }
  const text = (name) => (files[name] ? new TextDecoder().decode(files[name]) : null);
  const fabricText = text('fabric.mod.json');
  if (fabricText) {
    try {
      const data = JSON.parse(fabricText);
      const depends = data.depends && typeof data.depends === 'object' ? data.depends : {};
      const recommends = data.recommends && typeof data.recommends === 'object' ? data.recommends : {};
      const incompatible = {
        ...(data.breaks && typeof data.breaks === 'object' ? data.breaks : {}),
        ...(data.conflicts && typeof data.conflicts === 'object' ? data.conflicts : {}),
      };
      const builtins = new Set(['minecraft', 'fabricloader', 'java']);
      return {
        name: String(data.name || fallback.name).slice(0, 80),
        author: metadataAuthors(data.authors),
        version: String(data.version || '').slice(0, 40),
        description: String(data.description || '').slice(0, 500),
        modId: String(data.id || '').slice(0, 80),
        loaders: ['fabric'],
        requiredMods: Object.keys(depends).filter((id) => !builtins.has(id)).slice(0, 60),
        modRequirements: Object.entries(depends)
          .filter(([id]) => !builtins.has(id))
          .map(([id, range]) => ({ id, range: Array.isArray(range) ? range.join(' ') : String(range || '') }))
          .slice(0, 60),
        mcVersion: typeof depends.minecraft === 'string' ? depends.minecraft.slice(0, 80) : '',
        optionalMods: Object.entries(recommends)
          .filter(([id]) => !builtins.has(id))
          .map(([id, range]) => ({ id, range: Array.isArray(range) ? range.join(' ') : String(range || '') }))
          .slice(0, 60),
        incompatibleMods: Object.entries(incompatible)
          .filter(([id]) => !builtins.has(id))
          .map(([id, range]) => ({ id, range: Array.isArray(range) ? range.join(' ') : String(range || '') }))
          .slice(0, 60),
      };
    } catch {
      /* try the next descriptor */
    }
  }
  const quiltText = text('quilt.mod.json');
  if (quiltText) {
    try {
      const data = JSON.parse(quiltText)?.quilt_loader || {};
      const meta = data.metadata || {};
      const builtins = new Set(['minecraft', 'quilt_loader', 'java']);
      const dependEntries = [];
      if (Array.isArray(data.depends)) {
        for (const dependency of data.depends) {
          if (typeof dependency === 'string') dependEntries.push({ id: dependency });
          else if (dependency?.id) dependEntries.push(dependency);
          else if (dependency && typeof dependency === 'object') {
            dependEntries.push(...Object.keys(dependency).map((id) => ({ id })));
          }
        }
      } else if (data.depends && typeof data.depends === 'object') {
        dependEntries.push(...Object.keys(data.depends).map((id) => ({ id })));
      }
      const extraEntries = (value) => {
        const entries = [];
        if (Array.isArray(value)) {
          for (const dependency of value) {
            if (typeof dependency === 'string') entries.push({ id: dependency });
            else if (dependency?.id) entries.push(dependency);
            else if (dependency && typeof dependency === 'object') {
              entries.push(...Object.keys(dependency).map((id) => ({ id, versions: dependency[id] })));
            }
          }
        } else if (value && typeof value === 'object') {
          entries.push(...Object.keys(value).map((id) => ({ id, versions: value[id] })));
        }
        return entries;
      };
      const optionalEntries = extraEntries(data.recommends);
      const incompatibleEntries = [...extraEntries(data.breaks), ...extraEntries(data.conflicts)];
      return {
        name: String(meta.name || fallback.name).slice(0, 80),
        author: metadataAuthors(meta.contributors),
        version: String(data.version || '').slice(0, 40),
        description: String(meta.description || '').slice(0, 500),
        modId: String(data.id || '').slice(0, 80),
        loaders: ['quilt'],
        requiredMods: dependEntries.map((dependency) => dependency.id).filter((id) => !builtins.has(id)).slice(0, 60),
        modRequirements: dependEntries
          .filter((dependency) => !builtins.has(dependency.id))
          .map((dependency) => ({
            id: dependency.id,
            range: Array.isArray(dependency.versions) ? dependency.versions.join(' ') : String(dependency.versions || ''),
          }))
          .slice(0, 60),
        mcVersion: String(dependEntries.find((dependency) => dependency.id === 'minecraft')?.versions || '').slice(0, 80),
        optionalMods: optionalEntries
          .filter((dependency) => !builtins.has(dependency.id))
          .map((dependency) => ({ id: dependency.id, range: Array.isArray(dependency.versions) ? dependency.versions.join(' ') : String(dependency.versions || '') }))
          .slice(0, 60),
        incompatibleMods: incompatibleEntries
          .filter((dependency) => !builtins.has(dependency.id))
          .map((dependency) => ({ id: dependency.id, range: Array.isArray(dependency.versions) ? dependency.versions.join(' ') : String(dependency.versions || '') }))
          .slice(0, 60),
      };
    } catch {
      /* try the next descriptor */
    }
  }
  const neoForgeText = text('META-INF/neoforge.mods.toml') || '';
  const forgeText = text('META-INF/mods.toml') || '';
  const tomlText = neoForgeText || forgeText;
  if (tomlText) {
    const modsBlock = /\[\[mods\]\]([\s\S]*?)(?=\n\[\[|$)/.exec(tomlText)?.[1] || tomlText;
    const first = (key) => {
      const match = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm').exec(modsBlock);
      return match ? match[1] : '';
    };
    const authorMatch = /^\s*authors\s*=\s*["']([^"']+)["']/m.exec(tomlText);
    const name = first('displayName') || fallback.name;
    const builtins = new Set(['forge', 'neoforge', 'minecraft', 'fml', 'javafml', 'lowcodefml']);
    const requiredMods = [];
    const requirements = [];
    const optionalMods = [];
    const incompatibleMods = [];
    let mcVersion = '';
    const dependencyBlock = /\[\[dependencies\.[^\]]+\]\]([\s\S]*?)(?=\n\[\[|$)/g;
    for (const match of tomlText.matchAll(dependencyBlock)) {
      const block = match[1];
      const id = /^\s*modId\s*=\s*["']([^"']+)["']/m.exec(block)?.[1] || '';
      if (!id) continue;
      if (id === 'minecraft') {
        mcVersion = /^\s*versionRange\s*=\s*["']([^"']+)["']/m.exec(block)?.[1] || mcVersion;
        continue;
      }
      if (builtins.has(id)) continue;
      const versionRange = /^\s*versionRange\s*=\s*["']([^"']+)["']/m.exec(block)?.[1] || '';
      const dependencyType = ( /^\s*type\s*=\s*["']([^"']+)["']/mi.exec(block)?.[1] || '' ).toLowerCase();
      const mandatoryMatch = /^\s*mandatory\s*=\s*(true|false)\b/im.exec(block);
      const mandatory = mandatoryMatch ? mandatoryMatch[1].toLowerCase() === 'true' : dependencyType === 'required';
      if (dependencyType === 'incompatible') {
        incompatibleMods.push({ id, range: versionRange });
      } else if (mandatory) {
        requiredMods.push(id);
        requirements.push({ id, range: versionRange });
      } else if (dependencyType === 'optional' || mandatoryMatch?.[1].toLowerCase() === 'false' || /^\s*optional\s*=\s*true\b/im.test(block)) {
        optionalMods.push({ id, range: versionRange });
      }
    }
    return {
      name: String(name).slice(0, 80),
      author: authorMatch ? authorMatch[1].slice(0, 80) : '',
      version: String(first('version') || '').slice(0, 40),
      description: String(first('description') || '').slice(0, 500),
      modId: String(first('modId') || '').slice(0, 80),
      loaders: neoForgeText ? ['neoforge'] : ['forge', 'neoforge'],
      requiredMods: [...new Set(requiredMods)].slice(0, 60),
      modRequirements: requirements.slice(0, 60),
      mcVersion: String(mcVersion).slice(0, 80),
      optionalMods: optionalMods.slice(0, 60),
      incompatibleMods: incompatibleMods.slice(0, 60),
    };
  }
  const infoText = text('mcmod.info');
  if (infoText) {
    try {
      const parsed = JSON.parse(infoText);
      const data = Array.isArray(parsed) ? parsed[0] : parsed?.modList?.[0];
      if (data) {
        return {
          name: String(data.name || fallback.name).slice(0, 80),
          author: metadataAuthors(data.authorList || data.author),
          version: String(data.version || '').slice(0, 40),
          description: String(data.description || '').slice(0, 500),
          modId: String(data.modid || '').slice(0, 80),
          loaders: ['forge'],
          requiredMods: Array.isArray(data.requiredMods) ? data.requiredMods.map(String).slice(0, 60) : [],
          modRequirements: [],
          mcVersion: String(data.mcversion || '').slice(0, 80),
          optionalMods: [],
          incompatibleMods: [],
        };
      }
    } catch {
      /* fall through to filename */
    }
  }
  return fallback;
}

const LOADER_COMPATIBILITY = {
  fabric: new Set(['fabric']),
  quilt: new Set(['fabric', 'quilt']),
  forge: new Set(['forge', 'neoforge']),
  neoforge: new Set(['neoforge', 'forge']),
};

/**
 * Check the obvious launch blockers that HMCL/PCL2 also warn about: a vanilla
 * selected version with mods armed, a mod for another loader family, and
 * missing required MOD IDs. Version-range resolving is intentionally not
 * claimed here.
 */
export function minecraftBaseVersion(gameDir, versionId) {
  try {
    return resolveChain(gameDir, versionId)[0]?.id || versionId;
  } catch {
    return versionId;
  }
}

export function minecraftLoaderInfo(profile) {
  try {
    const installDir = path.resolve(String(profile.minecraftDir || ''));
    const loader = detectLoader(profile.minecraftVersion, loadVersion(installDir, profile.minecraftVersion));
    return { loader, gameVersion: minecraftBaseVersion(profile.minecraftDir, profile.minecraftVersion) };
  } catch {
    return { loader: 'vanilla', gameVersion: profile.minecraftVersion || '' };
  }
}

export function getMinecraftModDependencyReport({ profile, mods, dataDir }) {
  const report = {
    loader: 'vanilla',
    baseVersion: minecraftBaseVersion(profile.minecraftDir, profile.minecraftVersion),
    issues: [],
    missing: [],
    mismatched: [],
    conflicts: [],
    incompatible: [],
    optionalMismatches: [],
    warnings: [],
  };
  const enabled = (mods || []).filter((mod) => mod.enabled && (mod.minecraftKind || 'mod') === 'mod');
  if (enabled.length === 0) return report;
  const installDir = path.resolve(String(profile.minecraftDir || ''));
  try {
    report.loader = detectLoader(profile.minecraftVersion, loadVersion(installDir, profile.minecraftVersion));
  } catch {
    report.issues.push('The selected Minecraft version could not be read.');
    return report;
  }
  if (report.loader === 'vanilla') {
    report.issues.push('Mods are armed, but the selected Minecraft version is vanilla. Choose a Fabric, Quilt, Forge, or NeoForge mod base or disarm the mods.');
    return report;
  }
  const enriched = enabled.map((mod) => {
    if (Array.isArray(mod.modLoaders) && mod.modLoaders.length > 0) return mod;
    try {
      const fileName = String(mod.fileName || '');
      if (!dataDir || !fileName) return mod;
      const jarPath = path.join(dataDir, 'library', profile.id, mod.id, fileName);
      const parsed = parseMinecraftModMetadata(fs.readFileSync(jarPath), fileName);
      return { ...mod, ...parsed };
    } catch {
      return mod;
    }
  });
  const presentById = new Map();
  for (const mod of enriched) {
    if (!mod.modId) continue;
    if (!presentById.has(mod.modId)) presentById.set(mod.modId, []);
    presentById.get(mod.modId).push(mod);
  }
  for (const [modId, versions] of presentById) {
    if (versions.length > 1) {
      report.conflicts.push({ id: modId, mods: versions.map((mod) => `${mod.name || mod.fileName || mod.id} ${mod.version || ''}`.trim()) });
      report.issues.push(`Conflicting MOD files for ${modId}: ${versions.map((mod) => `${mod.name || mod.fileName || mod.id} ${mod.version || ''}`.trim()).join(', ')}. Keep only one enabled.`);
    }
  }
  for (const mod of enriched) {
    const declared = Array.isArray(mod.modLoaders) ? mod.modLoaders : [];
    if (declared.length > 0 && !declared.some((family) => LOADER_COMPATIBILITY[report.loader]?.has(family))) {
      report.issues.push(`${mod.name} is for ${declared.join('/')} and cannot load on ${report.loader}.`);
    }
    const requirements = Array.isArray(mod.modRequirements) && mod.modRequirements.length > 0
      ? mod.modRequirements
      : (mod.requiredMods || []).map((id) => ({ id, range: '' }));
    for (const requirement of requirements) {
      const candidates = presentById.get(requirement.id) || [];
      if (candidates.length === 0) {
        report.missing.push({ id: requirement.id, by: mod.name, range: requirement.range || '' });
        report.issues.push(`${mod.name} needs a missing required MOD: ${requirement.id}.`);
        continue;
      }
      if (requirement.range && !candidates.some((candidate) => versionSatisfies(candidate.version || '', requirement.range))) {
        const versions = [...new Set(candidates.map((candidate) => candidate.version || '(unknown)'))];
        report.mismatched.push({ id: requirement.id, by: mod.name, range: requirement.range, versions });
        report.issues.push(`${mod.name} requires ${requirement.id} ${requirement.range}, but the armed version ${versions.join(', ')} does not satisfy it.`);
      }
    }
    for (const incompatible of Array.isArray(mod.incompatibleMods) ? mod.incompatibleMods : []) {
      const candidates = presentById.get(incompatible.id) || [];
      if (candidates.length === 0) continue;
      const hit = candidates.find((candidate) => !incompatible.range || versionSatisfies(candidate.version || '', incompatible.range));
      if (hit) {
        report.incompatible.push({ id: incompatible.id, by: mod.name, range: incompatible.range || '' });
        report.issues.push(
          `${mod.name} is incompatible with ${hit.name}${hit.version ? ` ${hit.version}` : ''}${incompatible.range ? ` (range ${incompatible.range})` : ''}. Disarm one of them.`,
        );
      }
    }
    for (const optional of Array.isArray(mod.optionalMods) ? mod.optionalMods : []) {
      const candidates = presentById.get(optional.id) || [];
      if (candidates.length === 0) continue;
      if (optional.range && !candidates.some((candidate) => versionSatisfies(candidate.version || '', optional.range))) {
        const versions = [...new Set(candidates.map((candidate) => candidate.version || '(unknown)'))];
        const warning = `${mod.name} recommends optional MOD ${optional.id} ${optional.range}, but the armed version ${versions.join(', ')} does not match.`;
        report.optionalMismatches.push({ id: optional.id, by: mod.name, range: optional.range, versions });
        report.warnings.push(warning);
      }
    }
  }
  report.issues = [...new Set(report.issues)];
  report.warnings = [...new Set(report.warnings)];
  return report;
}

export function validateMinecraftMods(input) {
  return getMinecraftModDependencyReport(input).issues;
}
