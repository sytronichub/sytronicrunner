import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';

export const MINECRAFT_PRESET_ID = 'minecraft';

export function isMinecraftProfile(profile) {
  return profile?.presetId === MINECRAFT_PRESET_ID;
}

function detectLoader(id, data) {
  const libraries = Array.isArray(data?.libraries) ? data.libraries.map((item) => item?.name || '').join(' ') : '';
  const text = `${id} ${libraries}`.toLowerCase();
  if (text.includes('fabric-loader') || text.includes('net.fabricmc:fabric-loader')) return 'fabric';
  if (text.includes('quilt-loader') || text.includes('org.quiltmc:quilt-loader')) return 'quilt';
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

export function findJavaExecutable(profile, gameDir, env = process.env) {
  const candidates = [];
  if (profile.javaPath) candidates.push(profile.javaPath);
  if (env.JAVA_HOME) {
    candidates.push(path.join(env.JAVA_HOME, 'bin', 'javaw.exe'), path.join(env.JAVA_HOME, 'bin', 'java.exe'));
  }
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    candidates.push(path.join(dir, 'javaw.exe'), path.join(dir, 'java.exe'), path.join(dir, 'java'));
  }
  const runtimeRoots = [path.join(gameDir, 'runtime')];
  const scanRuntime = (root, depth = 0) => {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) scanRuntime(full, depth + 1);
      else if (/^(javaw?|java)\.exe$|^java$/i.test(entry.name)) candidates.push(full);
    }
  };
  for (const root of runtimeRoots) scanRuntime(root);
  const found = candidates.find((candidate) => candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile());
  if (!found) {
    throw new Error('Java was not found. Set the Java executable in the Minecraft profile, or install a Java runtime.');
  }
  return found;
}

/**
 * Resolve version inheritance, libraries, natives, assets, and the complete
 * argument list for a Minecraft Java launch. Supports vanilla and installed
 * Fabric / Quilt / Forge / NeoForge version JSONs.
 */
export function buildMinecraftLaunch({ profile, dataDir, clean = false, session, appVersion = '0.0.0', mods = [] }) {
  const gameDir = path.resolve(String(profile.minecraftDir || ''));
  if (!fs.existsSync(gameDir) || !fs.statSync(gameDir).isDirectory()) {
    throw new Error('The Minecraft game folder could not be found. Edit the profile and check its path.');
  }
  const selectedId = String(profile.minecraftVersion || '');
  if (!selectedId) throw new Error('Select a Minecraft version or mod base first.');
  if (!session?.accessToken || !session?.name || !session?.id) {
    throw new Error('Minecraft needs an online Microsoft account or a local offline username before launch.');
  }

  const selectedChain = resolveChain(gameDir, selectedId);
  const baseVersionId = selectedChain[0].id;
  const launchVersionId = clean ? baseVersionId : selectedId;
  const chain = clean ? resolveChain(gameDir, launchVersionId) : selectedChain;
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
  }
  if (!mainClass) throw new Error('The selected Minecraft version does not define a main class.');

  const librariesDir = path.join(gameDir, 'libraries');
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
    clientJar = path.isAbsolute(relative) ? relative : path.join(gameDir, 'versions', relative);
  } else {
    clientJar = path.join(gameDir, 'versions', baseVersionId, `${baseVersionId}.jar`);
  }
  if (!fs.existsSync(clientJar)) missing.push(path.basename(clientJar));
  if (missing.length > 0) {
    throw new Error(
      `Minecraft files are incomplete (${[...new Set(missing)].slice(0, 4).join(', ')}). Open the official Minecraft launcher once to finish installing this version.`,
    );
  }

  const assetsDir = path.join(gameDir, 'assets');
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
      ? path.join(gameDir, 'resources')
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
  const javaExecutable = findJavaExecutable(profile, gameDir);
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
  if (!jvm.includes('-cp') && !jvm.includes('-classpath')) {
    jvm.push('-Djava.library.path=' + nativesDir, '-cp', classpath);
  }
  if (!jvm.some((item) => /^-Xm[sx]/.test(item))) jvm.unshift('-Xmx2G');
  if (loggingClient?.argument && loggingClient?.file?.id) {
    const loggingPath = path.join(assetsDir, 'log_configs', String(loggingClient.file.id));
    if (fs.existsSync(loggingPath)) {
      jvm.push(String(loggingClient.argument).replace(/\$\{path\}/g, loggingPath));
    }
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

export function clearMinecraftDeployment(dataDir, profile, modsDirOverride = null) {
  const root = profile.minecraftDir || '';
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
  fs.rmSync(deploymentFile(dataDir, profile.id), { force: true });
  return removed;
}

export function stageMinecraftMods({ dataDir, profile, mods }) {
  clearMinecraftDeployment(dataDir, profile);
  const groups = { mods: [], resourcepacks: [], shaderpacks: [] };
  const directories = {
    mods: path.join(profile.minecraftDir, 'mods'),
    resourcepacks: path.join(profile.minecraftDir, 'resourcepacks'),
    shaderpacks: path.join(profile.minecraftDir, 'shaderpacks'),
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
        ['fabric.mod.json', 'quilt.mod.json', 'META-INF/mods.toml', 'mcmod.info'].includes(file.name),
    });
  } catch {
    return fallback;
  }
  const text = (name) => (files[name] ? new TextDecoder().decode(files[name]) : null);
  const fabricText = text('fabric.mod.json');
  if (fabricText) {
    try {
      const data = JSON.parse(fabricText);
      return {
        name: String(data.name || fallback.name).slice(0, 80),
        author: metadataAuthors(data.authors),
        version: String(data.version || '').slice(0, 40),
        description: String(data.description || '').slice(0, 500),
        modId: String(data.id || '').slice(0, 80),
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
      return {
        name: String(meta.name || fallback.name).slice(0, 80),
        author: metadataAuthors(meta.contributors),
        version: String(data.version || '').slice(0, 40),
        description: String(meta.description || '').slice(0, 500),
        modId: String(data.id || '').slice(0, 80),
      };
    } catch {
      /* try the next descriptor */
    }
  }
  const tomlText = text('META-INF/mods.toml') || '';
  if (tomlText) {
    const first = (key) => {
      const match = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm').exec(tomlText);
      return match ? match[1] : '';
    };
    const authorMatch = /^\s*authors\s*=\s*["']([^"']+)["']/m.exec(tomlText);
    const name = first('displayName') || fallback.name;
    return {
      name: String(name).slice(0, 80),
      author: authorMatch ? authorMatch[1].slice(0, 80) : '',
      version: String(first('version') || '').slice(0, 40),
      description: String(first('description') || '').slice(0, 500),
      modId: String(first('modId') || '').slice(0, 80),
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
        };
      }
    } catch {
      /* fall through to filename */
    }
  }
  return fallback;
}
