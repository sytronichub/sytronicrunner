import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { once } from 'node:events';
import { createHash } from 'node:crypto';

import {
  buildMinecraftLaunch,
  clearMinecraftDeployment,
  getMinecraftModDependencyReport,
  listMinecraftVersions,
  minecraftGameDirectory,
  parseJavaMajorVersion,
  parseMinecraftModMetadata,
  parseMinecraftResourcePackMetadata,
  readMinecraftDeployment,
  requiredJavaMajorForVersion,
  stageMinecraftMods,
  validateMinecraftMods,
} from '../electron/core/minecraft.js';
import {
  downloadMinecraftVersion,
  downloadJavaRuntime,
  fetchMinecraftManifest,
  installMinecraftLoader,
  mapMinecraftDownloadUrl,
} from '../electron/core/minecraft-downloader.js';
import { downloadModrinthDependency, versionSatisfies } from '../electron/core/minecraft-dependencies.js';
import {
  completeMicrosoftAuth,
  exchangeDeviceCode,
  MinecraftAuthManager,
  offlineUuid,
  requestDeviceCode,
} from '../electron/core/minecraft-auth.js';
import { RunnerService } from '../electron/core/services.js';
import { detectAnimeLoader } from '../electron/core/anime-detect.js';
import { fetchModrinthProjectFile, searchModrinth } from '../electron/core/modrinth.js';
import { normalizeWorkspace, WorkspaceStore } from '../electron/core/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resourcesDir = path.join(root, 'resources');
const tempParent = path.join(root, 'tests', '.tmp');
fs.mkdirSync(tempParent, { recursive: true });

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(tempParent, 'minecraft-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeMinecraftFixture(gameDir) {
  const versions = path.join(gameDir, 'versions');
  const libraries = path.join(gameDir, 'libraries');
  const baseId = '1.20.1';
  const loaderId = 'fabric-loader-0.16.0-1.20.1';
  fs.mkdirSync(path.join(versions, baseId), { recursive: true });
  fs.mkdirSync(path.join(versions, loaderId), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'assets', 'indexes'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'assets', 'indexes', '5.json'), '{}');
  fs.writeFileSync(path.join(versions, baseId, `${baseId}.jar`), 'client jar');
  const base = {
    id: baseId,
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    assets: '1.20',
    assetIndex: { id: '5' },
    downloads: { client: { path: `${baseId}/${baseId}.jar` } },
    arguments: {
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'],
      game: [
        '--username', '${auth_player_name}', '--version', '${version_name}', '--gameDir', '${game_directory}',
        '--assetsDir', '${assets_root}', '--assetIndex', '${assets_index_name}', '--uuid', '${auth_uuid}',
        '--accessToken', '${auth_access_token}', '--userType', '${user_type}', '--versionType', '${version_type}',
      ],
    },
    libraries: [
      {
        name: 'com.example:lib:1.0.0',
        downloads: { artifact: { path: 'com/example/lib/1.0.0/lib-1.0.0.jar' } },
      },
      {
        name: 'org.example:native:2.0.0',
        natives: { windows: 'natives-windows' },
        downloads: {
          artifact: { path: 'org/example/native/2.0.0/native-2.0.0.jar' },
          classifiers: { 'natives-windows': { path: 'org/example/native/2.0.0/native-2.0.0-natives-windows.jar' } },
        },
        rules: [{ action: 'allow', os: { name: 'windows' } }],
      },
      {
        name: 'org.example:not-windows:1.0.0',
        downloads: { artifact: { path: 'org/example/not-windows/1.0.0/not-windows-1.0.0.jar' } },
        rules: [{ action: 'allow', os: { name: 'osx' } }],
      },
    ],
  };
  fs.writeFileSync(path.join(versions, baseId, `${baseId}.json`), JSON.stringify(base));
  const loader = {
    id: loaderId,
    inheritsFrom: baseId,
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    arguments: { jvm: ['-DFabricMcEmu=net.minecraft.client.main.Main'], game: [] },
    libraries: [
      { name: 'net.fabricmc:fabric-loader:0.16.0' },
      {
        name: 'com.example:lib:2.0.0',
        downloads: { artifact: { path: 'com/example/lib/2.0.0/lib-2.0.0.jar' } },
      },
    ],
  };
  fs.writeFileSync(path.join(versions, loaderId, `${loaderId}.json`), JSON.stringify(loader));
  for (const relative of [
    'com/example/lib/1.0.0/lib-1.0.0.jar',
    'org/example/native/2.0.0/native-2.0.0.jar',
    'net/fabricmc/fabric-loader/0.16.0/fabric-loader-0.16.0.jar',
    'com/example/lib/2.0.0/lib-2.0.0.jar',
  ]) {
    fs.mkdirSync(path.dirname(path.join(libraries, relative)), { recursive: true });
    fs.writeFileSync(path.join(libraries, relative), 'library');
  }
  fs.mkdirSync(path.join(libraries, 'org/example/native/2.0.0'), { recursive: true });
  fs.writeFileSync(
    path.join(libraries, 'org/example/native/2.0.0/native-2.0.0-natives-windows.jar'),
    zipSync({ 'lwjgl.dll': strToU8('native dll') }),
  );
  const java = path.join(gameDir, 'fake-java.exe');
  fs.writeFileSync(java, 'fake java');
  return { baseId, loaderId, java };
}

test('Minecraft folder scan lists vanilla and installed loader versions', (t) => {
  const gameDir = tempDir(t);
  const { baseId, loaderId } = writeMinecraftFixture(gameDir);
  const versions = listMinecraftVersions(gameDir);
  assert.deepEqual(versions.map((version) => version.id).sort(), [baseId, loaderId].sort());
  assert.equal(versions.find((version) => version.id === loaderId).loader, 'fabric');
  assert.equal(versions.find((version) => version.id === loaderId).inheritsFrom, baseId);
  assert.equal(versions.find((version) => version.id === baseId).loader, 'vanilla');
  assert.deepEqual(listMinecraftVersions(tempDir(t)), []);
  assert.throws(() => listMinecraftVersions(path.join(gameDir, 'missing')), /not found/i);
});

test('Minecraft launch arguments merge Fabric inheritance, libraries, natives, and auth session', (t) => {
  const gameDir = tempDir(t);
  const { baseId, loaderId, java } = writeMinecraftFixture(gameDir);
  const dataDir = path.join(tempDir(t), 'data');
  const profile = {
    id: 'mc-profile',
    presetId: 'minecraft',
    minecraftDir: gameDir,
    minecraftVersion: loaderId,
    javaPath: java,
  };
  const session = { id: 'player-uuid', name: 'Player', accessToken: 'secret-access-token', xuid: 'xuid-42' };
  const modded = buildMinecraftLaunch({
    profile,
    dataDir,
    clean: false,
    session,
    appVersion: '0.6.0',
    mods: [{ enabled: true }, { enabled: false }],
  });
  assert.equal(modded.command, java);
  assert.equal(modded.versionId, loaderId);
  assert.equal(modded.modCount, 1);
  assert.equal(modded.args.includes('net.fabricmc.loader.impl.launch.knot.KnotClient'), true);
  assert.equal(modded.args.includes('net.minecraft.client.main.Main'), false);
  const classpath = modded.args[modded.args.indexOf('-cp') + 1];
  assert.match(classpath, /fabric-loader-0\.16\.0\.jar/);
  assert.match(classpath, /1\.20\.1\.jar/);
  assert.match(classpath, /lib-2\.0\.0\.jar/, 'a child loader library overrides the older parent version');
  assert.doesNotMatch(classpath, /lib-1\.0\.0\.jar/, 'the superseded parent library is not launched twice');
  assert.doesNotMatch(classpath, /not-windows/);
  assert.ok(modded.args.includes(`-Djava.library.path=${path.join(dataDir, 'minecraft-natives', 'mc-profile')}`));
  assert.ok(fs.existsSync(path.join(dataDir, 'minecraft-natives', 'mc-profile', 'lwjgl.dll')));
  assert.equal(modded.args[modded.args.indexOf('--username') + 1], 'Player');
  assert.equal(modded.args[modded.args.indexOf('--version') + 1], loaderId);
  assert.equal(modded.args[modded.args.indexOf('--accessToken') + 1], 'secret-access-token');
  assert.equal(modded.args[modded.args.indexOf('--uuid') + 1], 'player-uuid');
  assert.equal(modded.args[modded.args.indexOf('--gameDir') + 1], gameDir);

  const clean = buildMinecraftLaunch({ profile, dataDir, clean: true, session, appVersion: '0.6.0' });
  assert.equal(clean.versionId, baseId, 'clean launch uses the vanilla parent version');
  assert.equal(clean.modCount, 0);
  assert.equal(clean.args.includes('net.minecraft.client.main.Main'), true);
  assert.equal(clean.args.includes('net.fabricmc.loader.impl.launch.knot.KnotClient'), false);
  assert.doesNotMatch(clean.args[clean.args.indexOf('-cp') + 1], /fabric-loader/);
  assert.match(clean.args[clean.args.indexOf('-cp') + 1], /lib-1\.0\.0\.jar/, 'clean vanilla launch still uses the parent library');
  assert.equal(clean.args[clean.args.indexOf('--version') + 1], baseId);

  const offline = buildMinecraftLaunch({
    profile,
    dataDir,
    clean: true,
    session: { id: offlineUuid('OfflineAlex'), name: 'OfflineAlex', accessToken: '0', xuid: '', userType: 'legacy' },
    appVersion: '0.6.2',
  });
  assert.equal(offline.args[offline.args.indexOf('--username') + 1], 'OfflineAlex');
  assert.equal(offline.args[offline.args.indexOf('--accessToken') + 1], '0');
  assert.equal(offline.args[offline.args.indexOf('--userType') + 1], 'legacy');
  assert.equal(offline.args[offline.args.indexOf('--uuid') + 1], offlineUuid('OfflineAlex'));

  const authlibJar = path.join(dataDir, 'authlib-injector-test.jar');
  fs.writeFileSync(authlibJar, 'jar fixture');
  const authlibLaunch = buildMinecraftLaunch({
    profile,
    dataDir,
    session: { ...session, authlibApiRoot: 'https://example.com/api/yggdrasil/', authlibJar },
    appVersion: '0.6.6',
  });
  assert.ok(authlibLaunch.args.includes(`-javaagent:${authlibJar}=https://example.com/api/yggdrasil/`));
});

test('inherited NeoForge ignoreList includes the actual parent client jar filename', (t) => {
  const gameDir = tempDir(t);
  const baseId = '1.20.4';
  const loaderId = 'neoforge-20.4.253';
  fs.mkdirSync(path.join(gameDir, 'versions', baseId), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', loaderId), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'assets', 'indexes'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'assets', 'indexes', '5.json'), '{}');
  fs.writeFileSync(path.join(gameDir, 'versions', baseId, `${baseId}.jar`), 'client jar placeholder');
  fs.writeFileSync(path.join(gameDir, 'versions', baseId, `${baseId}.json`), JSON.stringify({ id: baseId, mainClass: 'net.minecraft.client.main.Main', assets: '1.20', assetIndex: { id: '5' }, downloads: { client: { path: `${baseId}/${baseId}.jar` } }, arguments: { game: [] }, libraries: [] }));
  fs.writeFileSync(path.join(gameDir, 'versions', loaderId, `${loaderId}.json`), JSON.stringify({
    id: loaderId,
    inheritsFrom: baseId,
    mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    arguments: {
      jvm: ['-DignoreList=client-extra,neoforge-,${version_name}.jar', '-p', '${library_directory}', '--add-modules', 'ALL-MODULE-PATH'],
      game: ['--version', '${version_name}'],
    },
    libraries: [],
  }));
  const java = path.join(gameDir, 'java.exe');
  fs.writeFileSync(java, 'fixture');
  const launch = buildMinecraftLaunch({
    profile: { id: 'neoforge-test', name: 'NeoForge Test', minecraftDir: gameDir, minecraftVersion: loaderId, javaPath: java, minecraftIsolation: false },
    dataDir: path.join(gameDir, 'data'),
    session: { id: '00000000-0000-0000-0000-000000000001', name: 'Tester', accessToken: '0', userType: 'legacy' },
    appVersion: 'test',
  });
  const ignoreList = launch.args.find((argument) => String(argument).startsWith('-DignoreList='));
  assert.ok(ignoreList, 'NeoForge ignoreList argument should be preserved');
  assert.ok(ignoreList.split(',').includes('1.20.4.jar'), 'ignoreList must include the actual parent client jar');
  assert.equal(launch.args[launch.args.indexOf('--version') + 1], loaderId, 'game --version still names the loader profile');
});

test('Minecraft JAR metadata and staged mods are isolated from the user mods folder', (t) => {
  const jar = Buffer.from(
    zipSync({
      'fabric.mod.json': strToU8(JSON.stringify({ id: 'example', name: 'Example Mod', version: '1.2.3', authors: ['Alex'], description: 'Test mod' })),
      'assets/big.bin': strToU8('ignored'),
    }),
  );
  assert.deepEqual(parseMinecraftModMetadata(jar, 'example-1.2.3.jar'), {
    name: 'Example Mod',
    author: 'Alex',
    version: '1.2.3',
    description: 'Test mod',
    modId: 'example',
    loaders: ['fabric'],
    requiredMods: [],
    modRequirements: [],
    optionalMods: [],
    incompatibleMods: [],
    mcVersion: '',
  });
  assert.equal(parseMinecraftModMetadata(Buffer.from('not a zip'), 'NoMeta-2.0.jar').name, 'NoMeta-2.0');
  assert.equal(parseMinecraftModMetadata(Buffer.from('not a zip'), 'NoMeta-2.0.jar').author, '');

  const dataDir = tempDir(t);
  const gameDir = path.join(dataDir, 'mc');
  const profile = { id: 'mc-profile', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: '1.20.1' };
  const library = path.join(dataDir, 'library', profile.id, 'mod-1');
  fs.mkdirSync(library, { recursive: true });
  fs.writeFileSync(path.join(library, 'Example.jar'), 'mod bytes');
  fs.mkdirSync(path.join(gameDir, 'mods'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'mods', 'user-mod.jar'), 'user mod');
  const result = stageMinecraftMods({
    dataDir,
    profile,
    mods: [
      { id: 'mod-1', enabled: true, name: 'Example', fileName: 'Example.jar' },
      { id: 'mod-2', enabled: false, name: 'Unarmed', fileName: 'Unarmed.jar' },
    ],
  });
  assert.equal(result.staged, 1);
  const mods = fs.readdirSync(path.join(gameDir, 'mods')).sort();
  assert.deepEqual(mods, ['syt_mod-1__Example.jar', 'user-mod.jar']);
  assert.equal(fs.readFileSync(path.join(gameDir, 'mods', 'user-mod.jar'), 'utf8'), 'user mod');
  assert.equal(readMinecraftDeployment(dataDir, profile.id).mods.length, 1);
  clearMinecraftDeployment(dataDir, profile);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'mods')), ['user-mod.jar']);
  assert.deepEqual(readMinecraftDeployment(dataDir, profile.id), { mods: [], resourcepacks: [], shaderpacks: [] });
});

test('Microsoft device-code login exchanges Microsoft to Xbox to Minecraft and verifies Java ownership', async () => {
  const deviceResponse = {
    user_code: 'ABCD1234',
    device_code: 'device-secret',
    verification_uri: 'https://www.microsoft.com/link',
    interval: 5,
    expires_in: 900,
  };
  let deviceRequest = null;
  const prompt = await requestDeviceCode({
    fetchImpl: async (url, options) => {
      deviceRequest = { url, body: options.body };
      return new Response(JSON.stringify(deviceResponse), { status: 200 });
    },
  });
  assert.equal(deviceRequest.url, 'https://login.microsoftonline.com/common/oauth2/v2.0/devicecode');
  assert.match(deviceRequest.body, /client_id=a943663f-425f-4df0-9e96-27a02e5267d1/);
  assert.match(deviceRequest.body, /scope=XboxLive.signin\+offline_access/);
  assert.doesNotMatch(deviceRequest.body, /response_type=/);
  assert.equal(prompt.userCode, 'ABCD1234');
  const pending = await exchangeDeviceCode('device-secret', {
    fetchImpl: async () => new Response(JSON.stringify({ error: 'authorization_pending' }), { status: 400 }),
  });
  assert.equal(pending.status, 'pending');

  const calls = [];
  const result = await completeMicrosoftAuth({
    microsoftAccessToken: 'msa-token',
    refreshToken: 'refresh-token',
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, body: options.body ? JSON.parse(options.body) : null });
      const json = (body) => new Response(JSON.stringify(body), { status: 200 });
      if (url === 'https://user.auth.xboxlive.com/user/authenticate') {
        return json({ Token: 'xbl-token', DisplayClaims: { xui: [{ uhs: 'user-hash' }] } });
      }
      if (url === 'https://xsts.auth.xboxlive.com/xsts/authorize') {
        return json({ Token: 'xsts-token', DisplayClaims: { xui: [{ xid: 'xuid-42' }] } });
      }
      if (url === 'https://api.minecraftservices.com/authentication/login_with_xbox') {
        return json({ access_token: 'minecraft-token', expires_in: 3600 });
      }
      if (url === 'https://api.minecraftservices.com/entitlements/mcstore') {
        return json({ items: [{ name: 'product_minecraft' }, { name: 'game_minecraft' }] });
      }
      if (url === 'https://api.minecraftservices.com/minecraft/profile') {
        return json({ id: '0123456789abcdef0123456789abcdef', name: 'Steve' });
      }
      throw new Error('unexpected ' + url);
    },
  });
  assert.equal(calls[0].body.Properties.RpsTicket, 'd=msa-token');
  assert.equal(calls[1].body.RelyingParty, 'rp://api.minecraftservices.com/');
  assert.equal(calls[2].body.identityToken, 'XBL3.0 x=user-hash;xsts-token');
  assert.equal(result.account.name, 'Steve');
  assert.equal(result.account.id, '01234567-89ab-cdef-0123-456789abcdef');
  assert.equal(result.accessToken, 'minecraft-token');
  assert.equal(result.refreshToken, 'refresh-token');
  assert.equal(result.xuid, 'xuid-42');
  assert.ok(result.expiresAt > Date.now());

  await assert.rejects(
    completeMicrosoftAuth({
      microsoftAccessToken: 'msa-token',
      fetchImpl: async (url) => {
        const json = (body) => new Response(JSON.stringify(body), { status: 200 });
        if (url.includes('user.auth.xboxlive.com')) return json({ Token: 'xbl', DisplayClaims: { xui: [{ uhs: 'u' }] } });
        if (url.includes('xsts.auth.xboxlive.com')) return json({ Token: 'xsts', DisplayClaims: { xui: [{ xid: 'x' }] } });
        if (url.includes('login_with_xbox')) return json({ access_token: 'mc-token', expires_in: 3600 });
        if (url.includes('entitlements')) return json({ items: [] });
        return json({});
      },
    }),
    /does not own Minecraft: Java Edition/i,
  );
});

test('clean launch of a regular profile starts the game exe directly without staging mods', async (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.0' });
  const exited = once(service, 'launch-exit');
  const result = await service.launchProfile('demo-profile', { clean: true });
  assert.equal(result.staged, 0);
  assert.equal(result.mode, 'vanilla');
  assert.equal(service.running.has('demo-profile'), true);
  assert.ok(store.state.activity.some((entry) => entry.detail.includes('clean launch')));
  const [exit] = await exited;
  assert.equal(exit.code, 0);
  assert.equal(service.running.has('demo-profile'), false);
});

test('resource packs and shader packs stage into their own folders and keep user files', (t) => {
  const dataDir = tempDir(t);
  const gameDir = path.join(dataDir, 'mc');
  const profile = { id: 'mc-profile', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: '1.20.1' };
  for (const [id, fileName] of [['mod-1', 'Example.jar'], ['rp-1', 'Pack.zip'], ['sh-1', 'Shader.zip']]) {
    const dir = path.join(dataDir, 'library', profile.id, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, fileName), 'managed content');
  }
  for (const [folder, fileName] of [['mods', 'user-mod.jar'], ['resourcepacks', 'user-pack.zip'], ['shaderpacks', 'user-shader.zip']]) {
    fs.mkdirSync(path.join(gameDir, folder), { recursive: true });
    fs.writeFileSync(path.join(gameDir, folder, fileName), 'user content');
  }
  fs.writeFileSync(path.join(gameDir, 'options.txt'), 'resourcePacks:["vanilla","file/user-pack.zip"]\nlang:en_us\n');
  fs.mkdirSync(path.join(gameDir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'config', 'iris.properties'), 'maxShadowRenderDistance=32\nshaderPack=\nenableShaders=false\n');
  fs.writeFileSync(path.join(gameDir, 'optionsshaders.txt'), 'shaderPack=\n');
  const result = stageMinecraftMods({
    dataDir,
    profile,
    mods: [
      { id: 'mod-1', enabled: true, name: 'Mod', fileName: 'Example.jar' },
      { id: 'rp-1', enabled: true, name: 'Pack', fileName: 'Pack.zip', minecraftKind: 'resourcepack' },
      { id: 'sh-1', enabled: true, name: 'Shader', fileName: 'Shader.zip', minecraftKind: 'shader' },
      { id: 'off-1', enabled: false, name: 'Off', fileName: 'Off.zip', minecraftKind: 'shader' },
    ],
  });
  assert.equal(result.staged, 3);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'mods')).sort(), ['syt_mod-1__Example.jar', 'user-mod.jar']);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'resourcepacks')).sort(), ['syt_rp-1__Pack.zip', 'user-pack.zip']);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'shaderpacks')).sort(), ['syt_sh-1__Shader.zip', 'user-shader.zip']);
  const deployment = readMinecraftDeployment(dataDir, profile.id);
  assert.equal(deployment.mods.length, 1);
  assert.equal(deployment.resourcepacks.length, 1);
  assert.equal(deployment.shaderpacks.length, 1);
  assert.match(
    fs.readFileSync(path.join(gameDir, 'options.txt'), 'utf8'),
    /resourcePacks:\["vanilla","file\/user-pack\.zip","file\/syt_rp-1__Pack\.zip"\]/,
  );
  assert.match(fs.readFileSync(path.join(gameDir, 'config', 'iris.properties'), 'utf8'), /shaderPack=syt_sh-1__Shader\.zip/);
  assert.match(fs.readFileSync(path.join(gameDir, 'config', 'iris.properties'), 'utf8'), /enableShaders=true/);
  assert.match(fs.readFileSync(path.join(gameDir, 'config', 'iris.properties'), 'utf8'), /maxShadowRenderDistance=32/);
  assert.match(fs.readFileSync(path.join(gameDir, 'optionsshaders.txt'), 'utf8'), /shaderPack=syt_sh-1__Shader\.zip/);
  clearMinecraftDeployment(dataDir, profile);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'mods')), ['user-mod.jar']);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'resourcepacks')), ['user-pack.zip']);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'shaderpacks')), ['user-shader.zip']);
  const optionsAfter = fs.readFileSync(path.join(gameDir, 'options.txt'), 'utf8');
  assert.match(optionsAfter, /resourcePacks:\["vanilla","file\/user-pack\.zip"\]/);
  assert.match(optionsAfter, /lang:en_us/);
  assert.match(fs.readFileSync(path.join(gameDir, 'config', 'iris.properties'), 'utf8'), /shaderPack=\r?\n/);
  assert.match(fs.readFileSync(path.join(gameDir, 'config', 'iris.properties'), 'utf8'), /enableShaders=false/);
  assert.match(fs.readFileSync(path.join(gameDir, 'optionsshaders.txt'), 'utf8'), /shaderPack=\r?\n/);
});

test('resource pack metadata reads pack.mcmeta without inventing versions', () => {
  const pack = Buffer.from(
    zipSync({
      'pack.mcmeta': strToU8(JSON.stringify({ pack: { pack_format: 15, description: '§aFresh textures' } })),
      'assets/example/textures/block.png': strToU8('png'),
    }),
  );
  const metadata = parseMinecraftResourcePackMetadata(pack, 'FreshPack.zip');
  assert.equal(metadata.name, 'FreshPack');
  assert.equal(metadata.description, 'Fresh textures');
  assert.equal(metadata.version, '');
  assert.equal(metadata.author, '');
  assert.equal(parseMinecraftResourcePackMetadata(Buffer.from('not a zip'), 'Shader.zip').name, 'Shader');
});

test('online downloader fetches manifest, client, libraries, natives, asset index, and assets with progress', async (t) => {
  const sha1 = (buffer) => createHash('sha1').update(buffer).digest('hex');
  const bytes = {
    client: Buffer.from('client jar bytes'),
    library: Buffer.from('library bytes'),
    native: Buffer.from('natives classifier bytes'),
    index: Buffer.from(JSON.stringify({
      virtual: true,
      map_to_resources: true,
      objects: {
        'minecraft/sounds/a.ogg': { hash: sha1(Buffer.from('asset one')), size: 9 },
        'minecraft/lang/en.json': { hash: sha1(Buffer.from('asset two')), size: 9 },
      },
    })),
    assetOne: Buffer.from('asset one'),
    assetTwo: Buffer.from('asset two'),
  };
  const manifestUrl = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
  const versionUrl = 'https://piston-meta.mojang.com/v1/packages/test-version.json';
  const indexUrl = 'https://piston-meta.mojang.com/v1/packages/test-index.json';
  const clientUrl = 'https://piston-data.mojang.com/v1/objects/client.jar';
  const libraryPath = 'com/example/lib/1.0/lib-1.0.jar';
  const nativePath = 'org/example/native/1.0/native-1.0-natives-windows.jar';
  const version = {
    id: '1.20.1',
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    downloads: { client: { url: clientUrl, sha1: sha1(bytes.client), size: bytes.client.length } },
    libraries: [
      {
        name: 'com.example:lib:1.0',
        downloads: { artifact: { path: libraryPath, url: 'https://libraries.minecraft.net/' + libraryPath, sha1: sha1(bytes.library), size: bytes.library.length } },
      },
      {
        name: 'org.example:native:1.0',
        natives: { windows: 'natives-windows' },
        downloads: {
          artifact: { path: 'org/example/native/1.0/native-1.0.jar', url: 'https://libraries.minecraft.net/org/example/native/1.0/native-1.0.jar', sha1: sha1(bytes.native), size: bytes.native.length },
          classifiers: {
            'natives-windows': { path: nativePath, url: 'https://libraries.minecraft.net/' + nativePath, sha1: sha1(bytes.native), size: bytes.native.length },
          },
        },
      },
      {
        name: 'org.example:osx-only-platform:1.0',
        natives: { windows: 'natives-windows' },
        downloads: {
          classifiers: {
            'natives-osx': {
              path: 'org/example/osx-only-platform/1.0/osx-only-platform-1.0-natives-osx.jar',
              url: 'https://libraries.minecraft.net/org/example/osx-only-platform/1.0/osx-only-platform-1.0-natives-osx.jar',
              sha1: '0000000000000000000000000000000000000000',
              size: 1,
            },
          },
        },
      },
    ],
    assetIndex: { id: '5', url: indexUrl, sha1: sha1(bytes.index), size: bytes.index.length },
  };
  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(String(url));
    if (url === manifestUrl) {
      return new Response(JSON.stringify({
        latest: { release: '1.20.1', snapshot: '1.21-pre1' },
        versions: [{ id: '1.20.1', type: 'release', url: versionUrl, releaseTime: '2023-06-12T13:25:51+00:00', time: '2023-06-12T13:25:51+00:00' }],
      }), { status: 200 });
    }
    if (url === versionUrl) return new Response(JSON.stringify(version), { status: 200 });
    if (url === clientUrl) return new Response(bytes.client, { status: 200 });
    if (url === 'https://libraries.minecraft.net/' + libraryPath) return new Response(bytes.library, { status: 200 });
    if (url === 'https://libraries.minecraft.net/org/example/native/1.0/native-1.0.jar') return new Response(bytes.native, { status: 200 });
    if (url === 'https://libraries.minecraft.net/' + nativePath) return new Response(bytes.native, { status: 200 });
    if (url === indexUrl) return new Response(bytes.index, { status: 200 });
    if (url.startsWith('https://resources.download.minecraft.net/')) {
      return new Response(url.endsWith(sha1(bytes.assetOne)) ? bytes.assetOne : bytes.assetTwo, { status: 200 });
    }
    throw new Error('unexpected URL ' + url);
  };

  const manifest = await fetchMinecraftManifest({ fetchImpl });
  assert.equal(manifest.latest.release, '1.20.1');
  assert.equal(manifest.versions.length, 1);
  assert.equal(manifest.versions[0].id, '1.20.1');

  const gameDir = path.join(tempDir(t), '.minecraft');
  const progress = [];
  const result = await downloadMinecraftVersion({ versionId: '1.20.1', gameDir, fetchImpl, onProgress: (entry) => progress.push(entry) });
  assert.equal(result.versionId, '1.20.1');
  assert.equal(result.gameDir, path.resolve(gameDir));
  assert.equal(result.libraries, 3);
  assert.equal(result.assets, 2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), 'utf8')).id, '1.20.1');
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.jar')), bytes.client);
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'libraries', libraryPath)), bytes.library);
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'libraries', nativePath)), bytes.native);
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'assets', 'indexes', '5.json')), bytes.index);
  for (const asset of [bytes.assetOne, bytes.assetTwo]) {
    const hash = sha1(asset);
    assert.deepEqual(fs.readFileSync(path.join(gameDir, 'assets', 'objects', hash.slice(0, 2), hash)), asset);
  }
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'assets', 'virtual', '5', 'minecraft', 'sounds', 'a.ogg')), bytes.assetOne);
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'resources', 'minecraft', 'lang', 'en.json')), bytes.assetTwo);
  assert.ok(progress.some((entry) => entry.phase === 'libraries' && entry.total === 3));
  assert.ok(progress.some((entry) => entry.phase === 'assets' && entry.current === 2 && entry.total === 2));
  assert.ok(progress.some((entry) => entry.phase === 'done'));
  assert.ok(progress.some((entry) => entry.bytesTotal > 0 && entry.bytesReceived > 0), 'download progress reports byte sizes');
  const doneProgress = progress.find((entry) => entry.phase === 'done' && entry.bytesTotal > 0);
  assert.equal(doneProgress.bytesReceived, doneProgress.bytesTotal, 'byte progress reaches the declared total after verification');
  assert.equal(typeof doneProgress.bytesPerSecond, 'number');
  assert.equal(listMinecraftVersions(gameDir).some((entry) => entry.id === '1.20.1' && entry.loader === 'vanilla'), true);
  assert.ok(requestedUrls.some((url) => url.startsWith('https://resources.download.minecraft.net/')));
});

test('offline local account validates username and PNG skin, persists, and creates a legacy offline session', async (t) => {
  const dataDir = tempDir(t);
  const manager = new MinecraftAuthManager({ dataDir });
  await manager.load();
  assert.equal(manager.getMode(), 'online');
  assert.equal(manager.getAccount(), null);
  assert.match(offlineUuid('OfflineAlex'), /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(offlineUuid('OfflineAlex'), offlineUuid('OfflineAlex'));
  assert.notEqual(offlineUuid('OfflineAlex'), offlineUuid('OfflineBob'));
  assert.throws(() => manager.saveLocalAccount({ username: 'bad name', skinPath: '' }), /no spaces/);

  const skin = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(skin, 0);
  skin.writeUInt32BE(64, 16);
  skin.writeUInt32BE(64, 20);
  const invalidSkin = Buffer.from(skin);
  invalidSkin.writeUInt32BE(128, 20);
  const invalidPath = path.join(dataDir, 'bad-skin.png');
  fs.writeFileSync(invalidPath, invalidSkin);
  assert.throws(() => manager.saveLocalAccount({ username: 'Alex', skinPath: invalidPath }), /64×64 or 64×32/);
  const skinPath = path.join(dataDir, 'source-skin.png');
  fs.writeFileSync(skinPath, skin);

  const saved = manager.saveLocalAccount({ username: 'OfflineAlex', skinPath });
  assert.equal(saved.mode, 'online');
  assert.equal(saved.account, null);
  assert.equal(saved.localAccount.username, 'OfflineAlex');
  assert.ok(saved.localAccount.skinPath.startsWith(dataDir));
  assert.ok(fs.existsSync(saved.localAccount.skinPath));

  manager.setMode('offline');
  assert.deepEqual(manager.getAccount(), { id: offlineUuid('OfflineAlex'), name: 'OfflineAlex', mode: 'offline' });
  const session = await manager.ensureSession();
  assert.equal(session.name, 'OfflineAlex');
  assert.equal(session.id, offlineUuid('OfflineAlex'));
  assert.equal(session.accessToken, '0');
  assert.equal(session.userType, 'legacy');
  assert.equal(manager.getOfflineProfile().skinDataUrl.startsWith('data:image/png;base64,'), true);

  const reloaded = new MinecraftAuthManager({ dataDir });
  await reloaded.load();
  assert.equal(reloaded.getMode(), 'offline');
  assert.equal(reloaded.getAccount().name, 'OfflineAlex');
  assert.equal(reloaded.getAccount().mode, 'offline');
  assert.equal(reloaded.getLocalAccount().skinPath, saved.localAccount.skinPath);
  reloaded.setMode('online');
  assert.equal(reloaded.getAccount(), null);
  await assert.rejects(() => reloaded.ensureSession(), /Sign in with a Microsoft account/);
  reloaded.setMode('offline');
  assert.equal(reloaded.getAccount().mode, 'offline');
});

test('Fabric mod base installs online from official meta APIs and becomes a listed mod base', async (t) => {
  const gameDir = path.join(tempDir(t), '.minecraft');
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(
    path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'),
    JSON.stringify({ id: '1.20.1', type: 'release', mainClass: 'net.minecraft.client.main.Main', libraries: [], arguments: { jvm: [], game: [] } }),
  );
  const sha1 = (buffer) => createHash('sha1').update(buffer).digest('hex');
  const loaderJar = Buffer.from('fabric-loader-jar');
  const asmJar = Buffer.from('asm-jar');
  const metaUrl = 'https://meta.fabricmc.net/v2/versions/loader/1.20.1';
  const profileUrl = 'https://meta.fabricmc.net/v2/versions/loader/1.20.1/0.16.0/profile/json';
  const loaderUrl = 'https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.0/fabric-loader-0.16.0.jar';
  const asmUrl = 'https://maven.fabricmc.net/org/ow2/asm/asm/9.7/asm-9.7.jar';
  const profile = {
    id: 'fabric-loader-0.16.0-1.20.1',
    inheritsFrom: '1.20.1',
    type: 'release',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    arguments: { jvm: ['-DFabricMcEmu=net.minecraft.client.main.Main'], game: [] },
    libraries: [
      { name: 'net.fabricmc:fabric-loader:0.16.0', url: 'https://maven.fabricmc.net/', sha1: sha1(loaderJar), size: loaderJar.length },
      { name: 'org.ow2.asm:asm:9.7', url: 'https://maven.fabricmc.net/' },
    ],
  };
  const fetchImpl = async (url) => {
    if (url === metaUrl) {
      return new Response(JSON.stringify([
        { loader: { version: '0.17.0-beta', stable: false } },
        { loader: { version: '0.16.0', stable: true } },
      ]), { status: 200 });
    }
    if (url === profileUrl) return new Response(JSON.stringify(profile), { status: 200 });
    if (url === loaderUrl) return new Response(loaderJar, { status: 200 });
    if (url === asmUrl) return new Response(asmJar, { status: 200 });
    throw new Error('unexpected loader URL ' + url);
  };
  const progress = [];
  const result = await installMinecraftLoader({
    loader: 'fabric',
    gameVersion: '1.20.1',
    gameDir,
    fetchImpl,
    onProgress: (entry) => progress.push(entry),
  });
  assert.equal(result.loader, 'fabric');
  assert.equal(result.versionId, 'fabric-loader-0.16.0-1.20.1');
  assert.equal(result.loaderVersion, '0.16.0');
  assert.equal(JSON.parse(fs.readFileSync(path.join(gameDir, 'versions', result.versionId, `${result.versionId}.json`), 'utf8')).inheritsFrom, '1.20.1');
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'libraries', 'net', 'fabricmc', 'fabric-loader', '0.16.0', 'fabric-loader-0.16.0.jar')), loaderJar);
  assert.deepEqual(fs.readFileSync(path.join(gameDir, 'libraries', 'org', 'ow2', 'asm', 'asm', '9.7', 'asm-9.7.jar')), asmJar);
  assert.equal(listMinecraftVersions(gameDir).some((entry) => entry.id === result.versionId && entry.loader === 'fabric' && entry.inheritsFrom === '1.20.1'), true);
  assert.ok(progress.some((entry) => entry.phase === 'loader-libraries' && entry.current === 2 && entry.total === 2));
  await assert.rejects(
    () => installMinecraftLoader({ loader: 'fabric', gameVersion: '1.20.1', gameDir: path.join(tempDir(t), 'missing'), fetchImpl }),
    /Install Minecraft 1\.20\.1 before installing fabric/,
  );
});

test('legacy versions receive auth_session and game_assets, use virtual assets, and add logging config when present', (t) => {
  const gameDir = path.join(tempDir(t), '.minecraft');
  const dataDir = path.join(tempDir(t), 'data');
  const java = path.join(gameDir, 'fake-java.exe');
  fs.mkdirSync(path.join(gameDir, 'versions', '1.6.4'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', '1.2.5'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'assets', 'indexes'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'assets', 'virtual', 'legacy'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'assets', 'log_configs'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'resources'), { recursive: true });
  fs.writeFileSync(java, 'fake java');
  fs.writeFileSync(path.join(gameDir, 'assets', 'indexes', 'legacy.json'), JSON.stringify({ virtual: true, objects: {} }));
  fs.writeFileSync(path.join(gameDir, 'assets', 'indexes', 'pre-1.6.json'), JSON.stringify({ map_to_resources: true, objects: {} }));
  fs.writeFileSync(path.join(gameDir, 'assets', 'log_configs', 'client-1.12.xml'), '<Configuration/>');
  fs.writeFileSync(path.join(gameDir, 'versions', '1.6.4', '1.6.4.jar'), 'client jar');
  fs.writeFileSync(path.join(gameDir, 'versions', '1.2.5', '1.2.5.jar'), 'client jar');
  fs.writeFileSync(
    path.join(gameDir, 'versions', '1.6.4', '1.6.4.json'),
    JSON.stringify({
      id: '1.6.4',
      type: 'release',
      mainClass: 'net.minecraft.client.main.Main',
      minecraftArguments:
        '--username ${auth_player_name} --session ${auth_session} --version ${version_name} --gameDir ${game_directory} --assetsDir ${game_assets}',
      assetIndex: { id: 'legacy' },
      downloads: { client: { path: '1.6.4/1.6.4.jar' } },
      logging: {
        client: { argument: '-Dlog4j.configurationFile=${path}', file: { id: 'client-1.12.xml' } },
      },
      libraries: [],
    }),
  );
  fs.writeFileSync(
    path.join(gameDir, 'versions', '1.2.5', '1.2.5.json'),
    JSON.stringify({
      id: '1.2.5',
      type: 'release',
      mainClass: 'net.minecraft.client.main.Main',
      minecraftArguments: '${auth_player_name} ${auth_session} --gameDir ${game_directory} --assetsDir ${game_assets}',
      assetIndex: { id: 'pre-1.6' },
      downloads: { client: { path: '1.2.5/1.2.5.jar' } },
      libraries: [],
    }),
  );
  const session = { id: 'player-uuid', name: 'Player', accessToken: 'access-token', xuid: '' };
  const profile = { id: 'legacy', minecraftDir: gameDir, minecraftVersion: '1.6.4', javaPath: java };
  const legacy = buildMinecraftLaunch({ profile, dataDir, session, appVersion: '0.6.3' });
  assert.equal(legacy.args[legacy.args.indexOf('--username') + 1], 'Player');
  assert.equal(legacy.args[legacy.args.indexOf('--session') + 1], 'token:access-token:player-uuid');
  assert.equal(legacy.args[legacy.args.indexOf('--assetsDir') + 1], path.join(gameDir, 'assets', 'virtual', 'legacy'));
  assert.ok(legacy.args.includes(`-Dlog4j.configurationFile=${path.join(gameDir, 'assets', 'log_configs', 'client-1.12.xml')}`));

  const old = buildMinecraftLaunch({
    profile: { ...profile, minecraftVersion: '1.2.5' },
    dataDir,
    session,
    appVersion: '0.6.3',
  });
  const oldMain = old.args.indexOf('net.minecraft.client.main.Main');
  assert.equal(old.args[oldMain + 1], 'Player');
  assert.equal(old.args[oldMain + 2], 'token:access-token:player-uuid');
  assert.equal(old.args[old.args.indexOf('--assetsDir') + 1], path.join(gameDir, 'resources'));
});

test('Java version matching parses common version output formats', () => {
  assert.equal(parseJavaMajorVersion('openjdk version "21.0.2" 2024-01-16\nOpenJDK Runtime Environment'), 21);
  assert.equal(parseJavaMajorVersion('java version "1.8.0_401"\nJava(TM) SE Runtime Environment'), 8);
  assert.equal(parseJavaMajorVersion('openjdk version "17.0.10" 2024-01-16'), 17);
  assert.equal(parseJavaMajorVersion('not a java version'), null);
});

test('Minecraft version isolation uses a per-profile game directory while sharing install assets', (t) => {
  const gameDir = tempDir(t);
  const { loaderId, java } = writeMinecraftFixture(gameDir);
  const dataDir = path.join(tempDir(t), 'data');
  const profile = {
    id: 'isolated-profile',
    presetId: 'minecraft',
    minecraftDir: gameDir,
    minecraftVersion: loaderId,
    minecraftIsolation: true,
    minecraftGameDir: path.join(gameDir, 'versions', loaderId, 'sytronic'),
    minecraftMemoryMB: 3072,
    javaPath: java,
  };
  assert.equal(minecraftGameDirectory(profile), profile.minecraftGameDir);
  const launched = buildMinecraftLaunch({
    profile,
    dataDir,
    session: { id: 'player-uuid', name: 'Player', accessToken: 'token', xuid: '' },
    appVersion: '0.6.4',
  });
  assert.equal(launched.cwd, profile.minecraftGameDir);
  assert.equal(launched.args[launched.args.indexOf('--gameDir') + 1], profile.minecraftGameDir);
  assert.equal(launched.args[launched.args.indexOf('--assetsDir') + 1], path.join(gameDir, 'assets'));
  assert.ok(launched.args.includes('-Xmx3072M'));
  assert.ok(launched.args[launched.args.indexOf('-cp') + 1].includes(path.join(gameDir, 'libraries')));
  assert.ok(fs.existsSync(profile.minecraftGameDir));

  const libraryDir = path.join(dataDir, 'library', profile.id, 'mod-iso');
  fs.mkdirSync(libraryDir, { recursive: true });
  fs.writeFileSync(path.join(libraryDir, 'Iso.jar'), 'mod');
  const result = stageMinecraftMods({
    dataDir,
    profile,
    mods: [{ id: 'mod-iso', enabled: true, name: 'Iso', fileName: 'Iso.jar' }],
  });
  assert.equal(result.staged, 1);
  assert.equal(fs.existsSync(path.join(profile.minecraftGameDir, 'mods', 'syt_mod-iso__Iso.jar')), true);
  assert.equal(fs.existsSync(path.join(gameDir, 'mods')), false, 'isolated profile does not write to shared mods');
  clearMinecraftDeployment(dataDir, profile);
});

test('MOD metadata and validation catch wrong loader families and missing required MODs', (t) => {
  const gameDir = tempDir(t);
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', 'fabric-loader-0.16.0-1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  fs.writeFileSync(
    path.join(gameDir, 'versions', 'fabric-loader-0.16.0-1.20.1', 'fabric-loader-0.16.0-1.20.1.json'),
    JSON.stringify({ id: 'fabric-loader-0.16.0-1.20.1', inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.0' }] }),
  );
  const fabricProfile = { id: 'mc', minecraftDir: gameDir, minecraftVersion: 'fabric-loader-0.16.0-1.20.1' };
  const modA = { id: 'a', name: 'Mod A', enabled: true, modId: 'a', modLoaders: ['fabric'], requiredMods: ['b'] };
  assert.deepEqual(validateMinecraftMods({ profile: fabricProfile, mods: [modA] }), ['Mod A needs a missing required MOD: b.']);
  const modB = { id: 'b', name: 'Mod B', enabled: true, modId: 'b', modLoaders: ['fabric'], requiredMods: [] };
  assert.deepEqual(validateMinecraftMods({ profile: fabricProfile, mods: [modA, modB] }), []);
  const forgeMod = { id: 'c', name: 'Forge Mod', enabled: true, modId: 'c', modLoaders: ['forge'], requiredMods: [] };
  assert.deepEqual(validateMinecraftMods({ profile: fabricProfile, mods: [modA, modB, forgeMod] }), [
    'Forge Mod is for forge and cannot load on fabric.',
  ]);
  const vanillaProfile = { ...fabricProfile, minecraftVersion: '1.20.1' };
  assert.match(validateMinecraftMods({ profile: vanillaProfile, mods: [modA] })[0], /selected Minecraft version is vanilla/);
  const strictA = { ...modA, modRequirements: [{ id: 'b', range: '>=2.0.0' }] };
  const oldB = { ...modB, version: '1.0.0' };
  assert.match(validateMinecraftMods({ profile: fabricProfile, mods: [strictA, oldB] })[0], /requires b >=2\.0\.0.*does not satisfy/);
  const newB = { ...modB, version: '2.1.0' };
  assert.deepEqual(validateMinecraftMods({ profile: fabricProfile, mods: [strictA, newB] }), []);
  assert.match(validateMinecraftMods({ profile: fabricProfile, mods: [newB, { ...newB, id: 'b-duplicate', name: 'Other B', version: '2.2.0' }] })[0], /Conflicting MOD files for b/);

  const dependencyJar = Buffer.from(
    zipSync({
      'fabric.mod.json': strToU8(
        JSON.stringify({
          id: 'dep-a',
          name: 'Dependency A',
          version: '1.0.0',
          depends: { minecraft: '>=1.20 <1.21', fabricloader: '>=0.16', 'required-lib': '>=2.0' },
          recommends: { 'optional-lib': '>=1.0' },
          breaks: { 'conflict-lib': '*' },
        }),
      ),
    }),
  );
  const dependencyMeta = parseMinecraftModMetadata(dependencyJar, 'dep-a.jar');
  assert.deepEqual(dependencyMeta.loaders, ['fabric']);
  assert.deepEqual(dependencyMeta.requiredMods, ['required-lib']);
  assert.equal(dependencyMeta.mcVersion, '>=1.20 <1.21');
  assert.deepEqual(dependencyMeta.optionalMods, [{ id: 'optional-lib', range: '>=1.0' }]);
  assert.deepEqual(dependencyMeta.incompatibleMods, [{ id: 'conflict-lib', range: '*' }]);

  const forgeToml = [
    'modLoader="javafml"',
    'loaderVersion="[47,)"',
    'license="MIT"',
    '[[mods]]',
    'modId="demo-forge"',
    'version="1.0.0"',
    'displayName="Demo Forge"',
    'authors="Dev"',
    'description="Forge fixture"',
    '[[dependencies.demo-forge]]',
    'modId="minecraft"',
    'mandatory=true',
    'versionRange="[1.20.1,1.21)"',
    'ordering="NONE"',
    'side="BOTH"',
    '[[dependencies.demo-forge]]',
    'modId="othermod"',
    'mandatory=true',
    'versionRange="*"',
    'ordering="NONE"',
    'side="BOTH"',
    '[[dependencies.demo-forge]]',
    'modId="optionalmod"',
    'mandatory=false',
    'versionRange="*"',
    'ordering="NONE"',
    'side="BOTH"',
    '[[dependencies.demo-forge]]',
    'modId="conflictmod"',
    'type="incompatible"',
    'versionRange="*"',
  ].join('\n');
  const forgeJar = Buffer.from(zipSync({ 'META-INF/mods.toml': strToU8(forgeToml) }));
  const forgeMeta = parseMinecraftModMetadata(forgeJar, 'demo-forge.jar');
  assert.equal(forgeMeta.name, 'Demo Forge');
  assert.equal(forgeMeta.modId, 'demo-forge');
  assert.deepEqual(forgeMeta.loaders, ['forge', 'neoforge']);
  assert.deepEqual(forgeMeta.requiredMods, ['othermod']);
  assert.deepEqual(forgeMeta.optionalMods, [{ id: 'optionalmod', range: '*' }]);
  assert.deepEqual(forgeMeta.incompatibleMods, [{ id: 'conflictmod', range: '*' }]);
  assert.equal(forgeMeta.mcVersion, '[1.20.1,1.21)');

  const conflictA = { id: 'conflict-a', name: 'Mod A', enabled: true, modId: 'a', modLoaders: ['fabric'], requiredMods: [], incompatibleMods: [{ id: 'c', range: '*' }] };
  const conflictC = { id: 'conflict-c', name: 'Mod C', enabled: true, modId: 'c', modLoaders: ['fabric'], requiredMods: [], version: '1.0.0' };
  assert.deepEqual(validateMinecraftMods({ profile: fabricProfile, mods: [conflictA] }), [], 'missing incompatible target is not a conflict');
  assert.match(validateMinecraftMods({ profile: fabricProfile, mods: [conflictA, conflictC] })[0], /Mod A is incompatible with Mod C/);
  const optionalA = { id: 'optional-a', name: 'Mod Optional', enabled: true, modId: 'optional-a', modLoaders: ['fabric'], requiredMods: [], optionalMods: [{ id: 'c', range: '>=2.0.0' }] };
  assert.deepEqual(validateMinecraftMods({ profile: fabricProfile, mods: [optionalA] }), [], 'missing optional dependency must not block launch');
  const optionalReport = getMinecraftModDependencyReport({ profile: fabricProfile, mods: [optionalA, conflictC] });
  assert.equal(optionalReport.issues.length, 0);
  assert.match(optionalReport.warnings[0], /recommends optional MOD c >=2\.0\.0/);
});

test('Minecraft download source mapping switches only vanilla hosts to BMCLAPI', () => {
  assert.equal(
    mapMinecraftDownloadUrl('https://piston-meta.mojang.com/v1/packages/abc.json', 'official'),
    'https://piston-meta.mojang.com/v1/packages/abc.json',
  );
  assert.equal(
    mapMinecraftDownloadUrl('https://piston-meta.mojang.com/v1/packages/abc.json', 'bmclapi'),
    'https://bmclapi2.bangbang93.com/v1/packages/abc.json',
  );
  assert.equal(
    mapMinecraftDownloadUrl('https://libraries.minecraft.net/com/example/lib.jar', 'bmclapi'),
    'https://bmclapi2.bangbang93.com/maven/com/example/lib.jar',
  );
  assert.equal(
    mapMinecraftDownloadUrl('https://resources.download.minecraft.net/ab/abcdef', 'bmclapi'),
    'https://bmclapi2.bangbang93.com/assets/ab/abcdef',
  );
  assert.equal(
    mapMinecraftDownloadUrl('https://maven.fabricmc.net/net/fabricmc/test.jar', 'bmclapi'),
    'https://maven.fabricmc.net/net/fabricmc/test.jar',
  );
});

test('matching Java runtime downloads, verifies, extracts, and is reused from the app runtime folder', async (t) => {
  const dataDir = tempDir(t);
  const zip = Buffer.from(zipSync({
    'jre-21/bin/javaw.exe': strToU8('fake javaw'),
    'jre-21/bin/java.exe': strToU8('fake java'),
    'jre-21/bin/server/server.properties': strToU8('server=1'),
    'jre-21/release': strToU8('JAVA_VERSION="21.0.1"'),
  }));
  const checksum = createHash('sha256').update(zip).digest('hex');
  const link = 'https://github.com/adoptium/test-jre.zip';
  let requests = 0;
  const fetchImpl = async (url) => {
    requests += 1;
    if (String(url).startsWith('https://api.adoptium.net/v3/assets/latest/21/')) {
      return new Response(JSON.stringify([
        { binary: { package: { link, checksum, name: 'test-jre.zip', size: zip.length } } },
      ]), { status: 200 });
    }
    if (url === link) return new Response(zip, { status: 200 });
    throw new Error('unexpected Java URL ' + url);
  };
  const progress = [];
  const first = await downloadJavaRuntime({ major: 21, dataDir, fetchImpl, onProgress: (entry) => progress.push(entry) });
  assert.equal(first.major, 21);
  assert.equal(first.cached, false);
  assert.ok(first.javaPath.startsWith(path.join(dataDir, 'runtimes', 'temurin-21')));
  assert.equal(fs.readFileSync(first.javaPath, 'utf8'), 'fake javaw');
  assert.equal(fs.existsSync(path.join(dataDir, 'runtimes', 'temurin-21', 'release')), true);
  assert.ok(progress.some((entry) => entry.phase === 'java-download'));
  assert.ok(progress.some((entry) => entry.phase === 'java-extract'));
  const requestCount = requests;
  const second = await downloadJavaRuntime({ major: 21, dataDir, fetchImpl });
  assert.equal(second.cached, true);
  assert.equal(second.javaPath, first.javaPath);
  assert.equal(requests, requestCount, 'cached runtime does not trigger another download');
});

test('Java runtime download falls back to Microsoft OpenJDK when the Adoptium GitHub package is unreachable', async (t) => {
  const dataDir = tempDir(t);
  const zip = Buffer.from(zipSync({ 'microsoft-jdk-17/bin/javaw.exe': strToU8('fallback javaw'), 'microsoft-jdk-17/bin/java.exe': strToU8('fallback java') }));
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('https://api.adoptium.net/v3/assets/latest/17/')) {
      return new Response(JSON.stringify([{ binary: { package: { link: 'https://github.com/adoptium/test.jar', checksum: '0'.repeat(64) } } }]), { status: 200 });
    }
    if (String(url).includes('github.com/adoptium')) throw new Error('GitHub connection reset');
    if (url === 'https://aka.ms/download-jdk/microsoft-jdk-17-windows-x64.zip') return new Response(zip, { status: 200 });
    throw new Error('unexpected Java fallback URL ' + url);
  };
  const progress = [];
  const result = await downloadJavaRuntime({ major: 17, dataDir, fetchImpl, onProgress: (entry) => progress.push(entry) });
  assert.equal(result.cached, false);
  assert.equal(fs.readFileSync(result.javaPath, 'utf8'), 'fallback javaw');
  assert.ok(calls.includes('https://aka.ms/download-jdk/microsoft-jdk-17-windows-x64.zip'));
  assert.ok(progress.some((entry) => String(entry.label).includes('Microsoft OpenJDK fallback')));
});

test('required Java major comes from the version javaVersion metadata', (t) => {
  const gameDir = tempDir(t);
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(
    path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'),
    JSON.stringify({ id: '1.20.1', javaVersion: { majorVersion: 17 } }),
  );
  assert.equal(requiredJavaMajorForVersion(gameDir, '1.20.1'), 17);
});

test('multi-account registry keeps several offline accounts and an authlib third-party account', async (t) => {
  const dataDir = tempDir(t);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text, 'utf8'),
    decryptString: (buffer) => Buffer.from(buffer).toString('utf8'),
  };
  const uuid = '11111111111111111111111111111111';
  const normalized = '11111111-1111-1111-1111-111111111111';
  const calls = [];
  let refreshedToken = 'access-token-1';
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', body: options.body || '' });
    if (String(url).endsWith('/authserver/authenticate')) {
      return new Response(JSON.stringify({
        accessToken: 'access-token-1',
        clientToken: 'client-token',
        selectedProfile: { id: uuid, name: 'ThirdPlayer' },
        availableProfiles: [{ id: uuid, name: 'ThirdPlayer' }],
      }), { status: 200 });
    }
    if (String(url).endsWith('/authserver/validate')) {
      return new Response(null, { status: 204 });
    }
    if (String(url).endsWith('/authserver/refresh')) {
      refreshedToken = 'access-token-2';
      return new Response(JSON.stringify({ accessToken: refreshedToken, clientToken: 'client-token' }), { status: 200 });
    }
    throw new Error('unexpected authlib URL ' + url);
  };
  const manager = new MinecraftAuthManager({ dataDir, safeStorage, fetchImpl });
  await manager.load();
  manager.saveLocalAccount({ username: 'Alex', skinPath: '' });
  manager.saveLocalAccount({ username: 'Bob', skinPath: '' });
  assert.equal(manager.offlineAccounts.length, 2);
  const result = await manager.loginAuthlib({
    serverUrl: 'https://auth.example.test/api/yggdrasil/',
    username: 'third-user',
    password: 'not-stored-password',
  });
  assert.equal(result.mode, 'authlib');
  assert.equal(result.account.name, 'ThirdPlayer');
  assert.equal(result.account.id, normalized);
  assert.equal(result.account.serverUrl, 'https://auth.example.test/api/yggdrasil');
  assert.match(calls[0].url, /^https:\/\/auth\.example\.test\/api\/yggdrasil\/authserver\/authenticate$/);
  assert.equal(JSON.parse(calls[0].body).password, 'not-stored-password');
  const accountsView = manager.getAccountsView();
  assert.equal(accountsView.accounts.filter((entry) => entry.kind === 'offline').length, 2);
  assert.equal(accountsView.accounts.some((entry) => entry.kind === 'authlib' && entry.serverName === 'auth.example.test'), true);
  assert.equal(manager.getOfflineSession().name, 'Bob');

  const authlibSession = await manager.ensureSession();
  assert.equal(authlibSession.mode, 'authlib');
  assert.equal(authlibSession.accessToken, 'access-token-1');
  assert.equal(authlibSession.userType, 'mojang');
  assert.equal(authlibSession.authlibApiRoot, 'https://auth.example.test/api/yggdrasil');
  assert.ok(calls.some((call) => call.url.endsWith('/authserver/validate')));

  manager.activateAccount(`offline:${manager.offlineAccounts[0].id}`);
  assert.equal(manager.getMode(), 'offline');
  assert.equal(manager.getAccount().name, manager.offlineAccounts[0].username);
  manager.activateAccount(`authlib:${normalized}`);
  assert.equal(manager.getMode(), 'authlib');
  manager.removeAccount(`offline:${manager.offlineAccounts[1].id}`);
  assert.equal(manager.offlineAccounts.length, 1);
  assert.equal(fs.readFileSync(path.join(dataDir, 'minecraft-local-account.json'), 'utf8').includes('not-stored-password'), false);
  assert.equal(fs.readFileSync(path.join(dataDir, 'minecraft-authlib-accounts.json'), 'utf8').includes('not-stored-password'), false);

  const reloaded = new MinecraftAuthManager({ dataDir, safeStorage, fetchImpl });
  await reloaded.load();
  assert.equal(reloaded.getMode(), 'authlib');
  assert.equal(reloaded.getAccount().name, 'ThirdPlayer');
  assert.equal(reloaded.getAccount().serverName, 'auth.example.test');
  assert.equal(reloaded.offlineAccounts.length, 1);
  assert.equal(reloaded.authlibAccounts.length, 1);
  assert.equal(reloaded.getLocalAccount().username, 'Alex');
  await assert.rejects(() => reloaded.loginAuthlib({ serverUrl: 'http://example.com/api', username: 'a', password: 'b' }), /must use HTTPS/);
});

test('LiteLoader online installer creates a legacy launch-wrapper version and downloads its libraries', async (t) => {
  const gameDir = path.join(tempDir(t), '.minecraft');
  fs.mkdirSync(path.join(gameDir, 'versions', '1.12.2'), { recursive: true });
  fs.writeFileSync(
    path.join(gameDir, 'versions', '1.12.2', '1.12.2.json'),
    JSON.stringify({
      id: '1.12.2',
      type: 'release',
      mainClass: 'net.minecraft.client.main.Main',
      minecraftArguments: '--username ${auth_player_name} --session ${auth_session} --version ${version_name}',
      libraries: [],
    }),
  );
  const listUrl = 'https://bmclapi2.bangbang93.com/liteloader/list?mcversion=1.12.2';
  const downloadUrl = 'https://bmclapi2.bangbang93.com/liteloader/download?version=1.12.2-SNAPSHOT';
  const fetchImpl = async (url) => {
    if (url === listUrl) {
      return new Response(JSON.stringify({
        mcversion: '1.12.2',
        build: {
          version: '1.12.2-SNAPSHOT',
          file: 'liteloader-1.12.2-SNAPSHOT.jar',
          tweakClass: 'com.mumfrey.liteloader.launch.LiteLoaderTweaker',
          libraries: [{ name: 'net.minecraft:launchwrapper:1.12' }, { name: 'org.ow2.asm:asm-all:5.2' }],
        },
      }), { status: 200 });
    }
    if (url === downloadUrl) return new Response('liteloader jar', { status: 200 });
    if (url === 'https://bmclapi2.bangbang93.com/maven/net/minecraft/launchwrapper/1.12/launchwrapper-1.12.jar') {
      return new Response('launchwrapper', { status: 200 });
    }
    if (url === 'https://bmclapi2.bangbang93.com/maven/org/ow2/asm/asm-all/5.2/asm-all-5.2.jar') {
      return new Response('asm-all', { status: 200 });
    }
    throw new Error('unexpected LiteLoader URL ' + url);
  };
  const progress = [];
  const result = await installMinecraftLoader({
    loader: 'liteloader',
    gameVersion: '1.12.2',
    gameDir,
    fetchImpl,
    onProgress: (entry) => progress.push(entry),
  });
  assert.equal(result.loader, 'liteloader');
  assert.equal(result.versionId, '1.12.2-LiteLoader1.12.2-SNAPSHOT');
  const json = JSON.parse(fs.readFileSync(path.join(gameDir, 'versions', result.versionId, `${result.versionId}.json`), 'utf8'));
  assert.equal(json.inheritsFrom, '1.12.2');
  assert.equal(json.mainClass, 'net.minecraft.launchwrapper.Launch');
  assert.match(json.minecraftArguments, /--tweakClass com\.mumfrey\.liteloader\.launch\.LiteLoaderTweaker$/);
  assert.ok(json.libraries.some((library) => library.name === 'com.mumfrey:liteloader:1.12.2-SNAPSHOT'));
  assert.equal(listMinecraftVersions(gameDir).find((entry) => entry.id === result.versionId).loader, 'liteloader');
  assert.ok(fs.existsSync(path.join(gameDir, 'libraries', 'com', 'mumfrey', 'liteloader', '1.12.2-SNAPSHOT', 'liteloader-1.12.2-SNAPSHOT.jar')));
  assert.ok(progress.some((entry) => entry.phase === 'loader-download'));
});

test('a regular profile with launch method not added saves only the location and still launches directly', async (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.7' });
  const sample = service.profile('demo-profile');
  const updated = service.updateProfile('demo-profile', { ...sample, loaderType: 'none' });
  assert.equal(updated.loaderType, 'none');
  assert.equal(updated.exePath, sample.exePath);
  assert.equal(updated.loaderPath, '');
  assert.equal(updated.modsDir, '');
  assert.throws(() => service.importModsFromEntries('demo-profile', new Map([['dummy', new Map([['mod.ini', Buffer.from('')]])]])), /only stores a game location/);
  const exited = once(service, 'launch-exit');
  const result = await service.launchProfile('demo-profile');
  assert.equal(result.staged, 0);
  assert.equal(result.mode, 'vanilla');
  assert.equal(service.running.has('demo-profile'), true);
  assert.ok(store.state.activity.some((entry) => entry.detail.includes('direct launch')));
  const [exit] = await exited;
  assert.equal(exit.code, 0);
});

test('game launch window behavior setting is validated and persisted', (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.7' });
  assert.equal(store.state.settings.gameLaunchBehavior, 'hide');
  service.updateSettings({ gameLaunchBehavior: 'minimize' });
  assert.equal(store.state.settings.gameLaunchBehavior, 'minimize');
  service.updateSettings({ gameLaunchBehavior: 'invalid-value' });
  assert.equal(store.state.settings.gameLaunchBehavior, 'minimize');
  service.updateSettings({ gameLaunchBehavior: 'keep' });
  const reloaded = new WorkspaceStore({ dataDir, resourcesDir }).init();
  assert.equal(reloaded.state.settings.gameLaunchBehavior, 'keep');
});

test('multiple Microsoft accounts are stored, switchable, and sign out only the active one', async (t) => {
  const dataDir = tempDir(t);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text, 'utf8'),
    decryptString: (buffer) => Buffer.from(buffer).toString('utf8'),
  };
  let loginIndex = 0;
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    const json = (body) => new Response(JSON.stringify(body), { status: 200 });
    if (target.includes('oauth2/v2.0/devicecode')) {
      loginIndex += 1;
      return json({ device_code: `device-${loginIndex}`, user_code: 'CODE', verification_uri: 'https://www.microsoft.com/link', interval: 5, expires_in: 900 });
    }
    if (target.includes('oauth2/v2.0/token')) {
      const match = /device_code=device-(\d+)/.exec(String(options.body || ''));
      const index = match ? Number(match[1]) : loginIndex;
      return json({ access_token: `msa-${index}`, refresh_token: `refresh-${index}` });
    }
    if (target.includes('user.auth.xboxlive.com')) return json({ Token: 'xbl', DisplayClaims: { xui: [{ uhs: 'uhs' }] } });
    if (target.includes('xsts.auth.xboxlive.com')) return json({ Token: 'xsts', DisplayClaims: { xui: [{ xid: 'xuid' }] } });
    if (target.includes('login_with_xbox')) return json({ access_token: 'mc-token', expires_in: 3600 });
    if (target.includes('entitlements/mcstore')) return json({ items: [{ name: 'game_minecraft' }] });
    if (target.includes('/minecraft/profile')) {
      return json({ id: (loginIndex === 1 ? '1' : '2').repeat(32), name: loginIndex === 1 ? 'FirstMS' : 'SecondMS' });
    }
    throw new Error('unexpected Microsoft URL ' + target);
  };
  const manager = new MinecraftAuthManager({ dataDir, safeStorage, fetchImpl });
  await manager.load();
  await manager.startLogin();
  const first = await manager.pollLogin();
  assert.equal(first.status, 'success');
  assert.equal(first.account.name, 'FirstMS');
  await manager.startLogin();
  const second = await manager.pollLogin();
  assert.equal(second.status, 'success');
  assert.equal(second.account.name, 'SecondMS');
  assert.equal(manager.microsoftAccounts.length, 2);
  const view = manager.getAccountsView();
  assert.equal(view.accounts.filter((entry) => entry.kind === 'online').length, 2);
  assert.equal(view.activeKey, 'microsoft:22222222-2222-2222-2222-222222222222');
  const firstId = '11111111-1111-1111-1111-111111111111';
  manager.activateAccount(`microsoft:${firstId}`);
  assert.equal(manager.getAccount().name, 'FirstMS');
  assert.equal(manager.mode, 'online');
  const reloaded = new MinecraftAuthManager({ dataDir, safeStorage, fetchImpl });
  await reloaded.load();
  assert.equal(reloaded.microsoftAccounts.length, 2);
  assert.equal(reloaded.getAccount().name, 'FirstMS');
  assert.equal(reloaded.getAccountsView().accounts.filter((entry) => entry.kind === 'online').length, 2);
  reloaded.logout();
  assert.equal(reloaded.getAccount().name, 'SecondMS');
  assert.equal(reloaded.microsoftAccounts.length, 1);
  reloaded.logout();
  assert.equal(reloaded.getAccount(), null);
  assert.equal(reloaded.microsoftAccounts.length, 0);
});

test('MOD dependency ranges use Maven/semver comparisons and Modrinth lookup selects a satisfied version', async () => {
  assert.equal(versionSatisfies('2.1.0', '>=2.0.0'), true);
  assert.equal(versionSatisfies('1.9.9', '>=2.0.0'), false);
  assert.equal(versionSatisfies('1.20.4', '[1.20.1,1.21)'), true);
  assert.equal(versionSatisfies('1.21', '[1.20.1,1.21)'), false);
  assert.equal(versionSatisfies('0.16.5', '0.16.x'), true);
  assert.equal(versionSatisfies('47.2.0', '[47,)'), true);
  assert.equal(versionSatisfies('2.1.0', '>=1.0.0 <2.0.0'), false);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('https://api.modrinth.com/v2/project/required-lib/version')) {
      assert.match(decodeURIComponent(String(url)), /game_versions=\["1\.20\.1"\]/);
      assert.match(decodeURIComponent(String(url)), /loaders=\["fabric"\]/);
      return new Response(JSON.stringify([
        { version_number: '1.0.0', files: [{ primary: true, url: 'https://cdn.modrinth.com/data/x/old.jar' }] },
        { version_number: '2.2.0', name: 'Lib', project_id: 'p', files: [{ primary: true, url: 'https://cdn.modrinth.com/data/x/lib.jar', filename: 'lib.jar' }] },
      ]), { status: 200 });
    }
    if (url === 'https://cdn.modrinth.com/data/x/lib.jar') return new Response(Buffer.from('jar bytes'), { status: 200 });
    throw new Error('unexpected Modrinth URL ' + url);
  };
  const found = await downloadModrinthDependency({
    modId: 'required-lib',
    range: '>=2.0.0',
    loader: 'fabric',
    gameVersion: '1.20.1',
    fetchImpl,
  });
  assert.equal(found.versionNumber, '2.2.0');
  assert.equal(found.bytes.toString(), 'jar bytes');
  assert.ok(calls.some((url) => url.endsWith('/lib.jar')));
  assert.equal(await downloadModrinthDependency({
    modId: 'required-lib',
    range: '>=9.0.0',
    loader: 'fabric',
    gameVersion: '1.20.1',
    fetchImpl,
  }), null);
});

test('Modrinth .mrpack export and import round-trip a profile library', async (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const gameDir = path.join(dataDir, 'mc', '.minecraft');
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.7' });
  const profile = service.addProfile({ name: 'Pack Test', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: '1.20.1' });
  const jarPath = path.join(dataDir, 'sample-pack-mod.jar');
  fs.writeFileSync(jarPath, zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'pack-test', name: 'Pack Test Mod', version: '1.0.0' })) }));
  service.importMinecraftMods(profile.id, [jarPath], 'mod');
  const destination = path.join(dataDir, 'exported.mrpack');
  const exported = service.exportMinecraftModpack(profile.id, destination);
  assert.equal(exported.files, 1);
  assert.equal(fs.existsSync(destination), true);
  const archive = unzipSync(new Uint8Array(fs.readFileSync(destination)));
  const index = JSON.parse(Buffer.from(archive['modrinth.index.json']).toString('utf8'));
  assert.equal(index.formatVersion, 1);
  assert.equal(index.dependencies.minecraft, '1.20.1');
  assert.ok(archive['overrides/mods/sample-pack-mod.jar']);
  const imported = await service.importMinecraftModpack(profile.id, destination);
  assert.equal(imported.added.length, 1);
  assert.equal(imported.added[0].enabled, true);
  assert.equal(imported.added[0].name, 'Pack Test Mod');
  assert.equal(store.state.mods.filter((mod) => mod.profileId === profile.id).length, 2);
});

test('anime game loader auto-detection finds XXMI Launcher and local 3DMigoto folders', (t) => {
  const dir = tempDir(t);
  const xxmiRoot = path.join(dir, 'XXMI Launcher');
  fs.mkdirSync(path.join(xxmiRoot, 'Resources', 'Bin'), { recursive: true });
  const xxmiExe = path.join(xxmiRoot, 'Resources', 'Bin', 'XXMI Launcher.exe');
  fs.writeFileSync(xxmiExe, 'fixture');
  const xxmi = detectAnimeLoader({ presetId: 'genshin', env: { APPDATA: dir } });
  assert.equal(xxmi.mode, 'custom');
  assert.equal(xxmi.loaderPath, xxmiExe);
  assert.equal(xxmi.loaderArgs, '--nogui --xxmi GIMI');
  assert.equal(xxmi.modsDir, path.join(xxmiRoot, 'GIMI', 'Mods'));

  const gameDir = path.join(dir, 'Genshin Impact Game');
  const loaderDir = path.join(gameDir, 'GIMI');
  fs.mkdirSync(loaderDir, { recursive: true });
  fs.writeFileSync(path.join(loaderDir, 'd3dx.ini'), '[Loader]\n');
  fs.writeFileSync(path.join(loaderDir, '3DMigoto Loader.exe'), 'fixture');
  const exe = path.join(gameDir, 'GenshinImpact.exe');
  fs.writeFileSync(exe, 'fixture');
  const local = detectAnimeLoader({ presetId: 'genshin', exePath: exe, env: {} });
  assert.equal(local.mode, '3dmigoto');
  assert.equal(local.loaderDir, loaderDir);
  assert.equal(local.modsDir, path.join(loaderDir, 'Mods'));
  assert.equal(detectAnimeLoader({ presetId: 'custom', exePath: exe, env: {} }), null);
});

test('activity entries are attributed to and filtered by the current profile', (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.9' });
  assert.ok(store.state.activity.every((entry) => entry.profileId === 'demo-profile'));
  const demoExe = path.join(dataDir, 'demo-game', 'Starlit Echo Demo.exe');
  const second = service.addProfile({ name: 'Second Game', presetId: 'custom', loaderType: 'none', exePath: demoExe });
  service.updateProfile(second.id, { ...second, name: 'Second Game' });
  const sampleMod = store.state.mods.find((mod) => mod.profileId === 'demo-profile');
  service.toggleMod(sampleMod.id, !sampleMod.enabled);
  const secondActivity = store.state.activity.filter((entry) => entry.profileId === second.id);
  const sampleActivity = store.state.activity.filter((entry) => entry.profileId === 'demo-profile');
  assert.ok(secondActivity.some((entry) => entry.title === 'Profile created'));
  assert.ok(secondActivity.some((entry) => entry.title === 'Profile updated'));
  assert.ok(secondActivity.every((entry) => !String(entry.detail).includes('Starlit Echo')));
  assert.ok(sampleActivity.some((entry) => entry.title === 'Mod armed' || entry.title === 'Mod disarmed'));
  assert.equal(store.state.activity.length, secondActivity.length + sampleActivity.length);
  const migrated = normalizeWorkspace({ ...store.state, activity: [{ id: 'legacy', kind: 'launch', title: 'Legacy', detail: 'Starlit Echo · 1s', at: new Date().toISOString() }] });
  assert.equal(migrated.activity[0].profileId, 'demo-profile');
});

test('a mismatched MOD version is replaced by a Modrinth version satisfying the required range', async (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const gameDir = path.join(dataDir, '.minecraft');
  const loaderId = 'fabric-loader-0.16.0-1.20.1';
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', loaderId), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  fs.writeFileSync(path.join(gameDir, 'versions', loaderId, `${loaderId}.json`), JSON.stringify({ id: loaderId, inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.0' }] }));
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.9' });
  const profile = service.addProfile({ name: 'Dependency Test', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: loaderId });
  const base = { profileId: profile.id, category: 'Minecraft', source: 'local', sizeBytes: 1, fileCount: 1, installedAt: new Date().toISOString(), enabled: true, minecraftKind: 'mod', modLoaders: ['fabric'] };
  store.state.mods.push({ ...base, id: 'mod-a', name: 'A', version: '1.0.0', fileName: 'a.jar', modId: 'a', requiredMods: ['b'], modRequirements: [{ id: 'b', range: '>=2.0.0' }] });
  store.state.mods.push({ ...base, id: 'mod-b-old', name: 'Old B', version: '1.0.0', fileName: 'b.jar', modId: 'b', requiredMods: [], modRequirements: [] });
  const jar = Buffer.from(zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'b', name: 'New B', version: '2.1.0' })) }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/project/b/version')) {
      return new Response(JSON.stringify([
        { version_number: '1.0.0', files: [{ primary: true, url: 'https://cdn.modrinth.com/data/b/old.jar' }] },
        { version_number: '2.1.0', name: 'B', project_id: 'b', files: [{ primary: true, url: 'https://cdn.modrinth.com/data/b/new.jar', filename: 'new-b.jar' }] },
      ]), { status: 200 });
    }
    if (url === 'https://cdn.modrinth.com/data/b/new.jar') return new Response(jar, { status: 200 });
    throw new Error('unexpected dependency URL ' + url);
  };
  try {
    const report = await service.resolveMinecraftMissingMods(profile);
    assert.equal(report.mismatched.length, 0);
    const old = store.state.mods.find((mod) => mod.id === 'mod-b-old');
    const replacement = store.state.mods.find((mod) => mod.name === 'New B');
    assert.equal(old.enabled, false);
    assert.equal(replacement.enabled, true);
    assert.equal(replacement.version, '2.1.0');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('profile icon precedence is custom, then bundled game icon, then executable icon', (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.15' });
  const iconsDir = path.join(dataDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  const exePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x65, 0x78, 0x65]);
  const customPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x63, 0x75, 0x73]);
  fs.writeFileSync(path.join(iconsDir, 'demo-profile.png'), exePng);
  let sample = service.workspaceForRenderer().profiles.find((profile) => profile.id === 'demo-profile');
  assert.equal(sample.iconSource, 'exe');
  assert.equal(sample.imageDataUrl, `data:image/png;base64,${exePng.toString('base64')}`);
  const game = service.addProfile({ name: 'Genshin Test', presetId: 'genshin', loaderType: 'none', exePath: path.join(dataDir, 'demo-game', 'Starlit Echo Demo.exe') });
  fs.writeFileSync(path.join(iconsDir, `${game.id}.png`), exePng);
  fs.writeFileSync(path.join(iconsDir, `${game.id}-custom.png`), customPng);
  let snapshot = service.workspaceForRenderer().profiles.find((profile) => profile.id === game.id);
  assert.equal(snapshot.iconSource, 'custom');
  assert.equal(snapshot.imageDataUrl, `data:image/png;base64,${customPng.toString('base64')}`);
  fs.rmSync(path.join(iconsDir, `${game.id}-custom.png`));
  snapshot = service.workspaceForRenderer().profiles.find((profile) => profile.id === game.id);
  const bundled = fs.readFileSync(path.join(resourcesDir, 'preset-icons', 'genshin.png'));
  assert.equal(snapshot.iconSource, 'preset');
  assert.equal(snapshot.imageDataUrl, `data:image/png;base64,${bundled.toString('base64')}`);
});

test('Modrinth online search and installation filter by loader and Minecraft version', async (t) => {
  let searchUrl = '';
  const searchFetch = async (url) => {
    searchUrl = decodeURIComponent(String(url));
    return new Response(JSON.stringify({ total_hits: 1, hits: [{ project_id: 'sodium', slug: 'sodium', title: 'Sodium', description: 'Fast rendering', author: 'jellysquid3', downloads: 12345, icon_url: 'https://cdn.modrinth.com/data/sodium/icon.png', categories: ['fabric'], versions: ['1.20.1'] }] }), { status: 200 });
  };
  const searched = await searchModrinth({ query: 'sodium', loader: 'fabric', gameVersion: '1.20.1', fetchImpl: searchFetch });
  assert.equal(searched.hits.length, 1);
  assert.equal(searched.hits[0].title, 'Sodium');
  assert.equal(searched.hits[0].downloads, 12345);
  assert.match(searchUrl, /categories:fabric/);
  assert.match(searchUrl, /versions:1\.20\.1/);
  assert.equal((await searchModrinth({ loader: 'vanilla', gameVersion: '1.20.1', fetchImpl: searchFetch })).hits.length, 0);
  const resourceSearch = await searchModrinth({ query: 'pack', loader: 'vanilla', gameVersion: '1.20.1', projectType: 'resourcepack', fetchImpl: searchFetch });
  assert.equal(resourceSearch.hits.length, 1);
  assert.match(searchUrl, /project_type:resourcepack/);
  assert.doesNotMatch(searchUrl, /categories:/);

  const dataDir = path.join(tempDir(t), 'data');
  const gameDir = path.join(dataDir, '.minecraft');
  const loaderId = 'fabric-loader-0.16.0-1.20.1';
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', loaderId), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  fs.writeFileSync(path.join(gameDir, 'versions', loaderId, `${loaderId}.json`), JSON.stringify({ id: loaderId, inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.0' }] }));
  const jar = Buffer.from(zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'demo-online-mod', name: 'Online Demo Mod', version: '1.2.0' })) }));
  const resourceZip = Buffer.from(zipSync({ 'pack.mcmeta': strToU8(JSON.stringify({ pack: { pack_format: 15, description: 'Online demo pack' } })) }));
  const modpackZip = Buffer.from(zipSync({
    'modrinth.index.json': strToU8(JSON.stringify({ formatVersion: 1, game: 'minecraft', name: 'Online Modpack', files: [], dependencies: { minecraft: '1.20.1' } })),
    'overrides/mods/pack-demo-mod.jar': new Uint8Array(Buffer.from(zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'pack-demo-mod', name: 'Pack Demo Mod', version: '1.0.0' })) }))),
  }));
  let onlineVersion = '1.2.0';
  const fetchImpl = async (url) => {
    if (String(url).includes('/project/demo-online/version')) {
      return new Response(JSON.stringify([{ version_number: onlineVersion, name: 'Demo', project_id: 'demo-online', files: [{ primary: true, filename: 'demo-online.jar', url: 'https://cdn.modrinth.com/data/demo-online/demo-online.jar' }] }]), { status: 200 });
    }
    if (url === 'https://cdn.modrinth.com/data/demo-online/demo-online.jar') return new Response(jar, { status: 200 });
    if (String(url).includes('/project/demo-rp/version')) {
      return new Response(JSON.stringify([{ version_number: '1.0.0', name: 'Demo Resource Pack', project_id: 'demo-rp', files: [{ primary: true, filename: 'demo-rp.zip', url: 'https://cdn.modrinth.com/data/demo-rp/demo-rp.zip' }] }]), { status: 200 });
    }
    if (url === 'https://cdn.modrinth.com/data/demo-rp/demo-rp.zip') return new Response(resourceZip, { status: 200 });
    if (String(url).includes('/project/demo-pack/version')) {
      return new Response(JSON.stringify([{ version_number: '2.0.0', name: 'Demo Modpack', project_id: 'demo-pack', files: [{ primary: true, filename: 'demo-pack.mrpack', url: 'https://cdn.modrinth.com/data/demo-pack/demo-pack.mrpack' }] }]), { status: 200 });
    }
    if (url === 'https://cdn.modrinth.com/data/demo-pack/demo-pack.mrpack') return new Response(modpackZip, { status: 200 });
    throw new Error('unexpected Modrinth download URL ' + url);
  };
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.15' });
  const profile = service.addProfile({ name: 'Online Mod Test', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: loaderId });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const installed = await service.installModrinthProject(profile.id, 'demo-online');
    assert.equal(installed.added.length, 1);
    const mod = store.state.mods.find((entry) => entry.profileId === profile.id && entry.name === 'Online Demo Mod');
    assert.ok(mod);
    assert.equal(mod.enabled, true);
    assert.equal(mod.modrinthProjectId, 'demo-online');
    assert.equal(mod.modrinthVersionNumber, '1.2.0');
    assert.ok(store.state.activity.some((entry) => entry.profileId === profile.id && entry.title === 'MOD installed from Modrinth'));
    const resourceInstalled = await service.installModrinthProject(profile.id, 'demo-rp', 'resourcepack');
    assert.equal(resourceInstalled.added.length, 1);
    assert.equal(resourceInstalled.added[0].minecraftKind, 'resourcepack');
    assert.equal(resourceInstalled.added[0].enabled, true);
    const modpackInstalled = await service.installModrinthProject(profile.id, 'demo-pack', 'modpack');
    assert.equal(modpackInstalled.added.length, 1);
    assert.equal(modpackInstalled.added[0].name, 'Pack Demo Mod');
    assert.equal(modpackInstalled.added[0].enabled, true);
    let checked = await service.checkMinecraftContentUpdates(profile.id);
    assert.equal(checked.updates.length, 0, 'freshly installed online content is up to date');
    onlineVersion = '1.3.0';
    checked = await service.checkMinecraftContentUpdates(profile.id);
    const foundUpdate = checked.updates.find((entry) => entry.projectId === 'demo-online');
    assert.ok(foundUpdate, 'newer Modrinth version should be reported');
    assert.equal(foundUpdate.currentVersion, '1.2.0');
    assert.equal(foundUpdate.latestVersion, '1.3.0');
    const updated = await service.installModrinthProject(profile.id, 'demo-online', 'mod');
    assert.equal(updated.added[0].modrinthVersionNumber, '1.3.0');
    const oldOnline = store.state.mods.find((entry) => entry.profileId === profile.id && entry.name === 'Online Demo Mod' && entry.modrinthVersionNumber === '1.2.0');
    assert.equal(oldOnline.enabled, false, 'outdated online MOD is disabled after update');
    checked = await service.checkMinecraftContentUpdates(profile.id);
    assert.equal(checked.updates.some((entry) => entry.projectId === 'demo-online'), false, 'updated project is no longer reported');
  } finally {
    globalThis.fetch = originalFetch;
  }
  const badFile = await fetchModrinthProjectFile({ projectId: 'demo-online', loader: 'forge', gameVersion: '1.20.1', fetchImpl: async () => new Response(JSON.stringify([]), { status: 200 }) });
  assert.equal(badFile, null);
});

test('HMCL .zip modpacks import their mods when the Minecraft version and loader match', async (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const gameDir = path.join(dataDir, '.minecraft');
  const loaderId = 'fabric-loader-0.16.0-1.20.1';
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', loaderId), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  fs.writeFileSync(path.join(gameDir, 'versions', loaderId, `${loaderId}.json`), JSON.stringify({ id: loaderId, inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.0' }] }));
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.15' });
  const profile = service.addProfile({ name: 'HMCL Test', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: loaderId });
  const jar = Buffer.from(zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'hmcl-demo', name: 'HMCL Demo Mod', version: '1.0.0' })) }));
  const packPath = path.join(dataDir, 'hmcl-pack.zip');
  fs.writeFileSync(packPath, zipSync({
    'modpack.json': strToU8(JSON.stringify({ name: 'HMCL Pack', gameVersion: '1.20.1' })),
    'minecraft/pack.json': strToU8(JSON.stringify({ id: 'HMCL Pack', patches: [{ id: 'game', version: '1.20.1' }, { id: 'fabric', version: '0.16.0' }] })),
    'minecraft/mods/hmcl-demo.jar': new Uint8Array(jar),
    'minecraft/config/a.toml': strToU8('a = 1'),
  }));
  const imported = await service.importMinecraftModpack(profile.id, packPath);
  assert.equal(imported.added.length, 1);
  assert.equal(imported.added[0].enabled, true);
  assert.equal(imported.added[0].name, 'HMCL Demo Mod');
  assert.equal(fs.existsSync(path.join(gameDir, 'config', 'a.toml')), false);
  const mismatch = path.join(dataDir, 'hmcl-mismatch.zip');
  fs.writeFileSync(mismatch, zipSync({
    'modpack.json': strToU8(JSON.stringify({ name: 'Wrong Version', gameVersion: '1.19.2' })),
    'minecraft/mods/x.jar': new Uint8Array(jar),
  }));
  await assert.rejects(() => service.importMinecraftModpack(profile.id, mismatch), /targets Minecraft 1\.19\.2/);
  const exportedPath = path.join(dataDir, 'exported-hmcl.zip');
  const exported = service.exportHmclModpack(profile.id, exportedPath);
  assert.equal(exported.files, 1);
  const hmclArchive = unzipSync(new Uint8Array(fs.readFileSync(exportedPath)));
  const hmclManifest = JSON.parse(Buffer.from(hmclArchive['modpack.json']).toString('utf8'));
  const hmclPack = JSON.parse(Buffer.from(hmclArchive['minecraft/pack.json']).toString('utf8'));
  assert.equal(hmclManifest.gameVersion, '1.20.1');
  assert.ok(hmclPack.patches.some((patch) => patch.id === 'game' && patch.version === '1.20.1'));
  assert.ok(hmclPack.patches.some((patch) => patch.id === 'fabric' && patch.version === '0.16.0'));
  assert.ok(hmclArchive['minecraft/mods/hmcl-demo.jar']);
  const reimported = await service.importMinecraftModpack(profile.id, exportedPath);
  assert.equal(reimported.added.length, 1);
  assert.equal(reimported.added[0].name, 'HMCL Demo Mod');
});

test('latest Minecraft crash report is detected for a profile and filtered by timestamp', (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const gameDir = path.join(dataDir, '.minecraft');
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.15' });
  const profile = service.addProfile({ name: 'Crash Test', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: '1.20.1' });
  assert.equal(service.latestMinecraftCrashReport(profile.id), null);
  const crashDir = path.join(service.profile(profile.id).minecraftGameDir || gameDir, 'crash-reports');
  fs.mkdirSync(crashDir, { recursive: true });
  const reportPath = path.join(crashDir, 'crash-2026-12-25_test-client.txt');
  fs.writeFileSync(reportPath, '---- Minecraft Crash Report ----\nDescription: Initializing game\njava.lang.Exception: fixture\n');
  const report = service.latestMinecraftCrashReport(profile.id);
  assert.ok(report);
  assert.equal(report.fileName, 'crash-2026-12-25_test-client.txt');
  assert.equal(report.description, 'Initializing game');
  assert.match(report.excerpt, /java\.lang\.Exception: fixture/);
  assert.equal(service.latestMinecraftCrashReport(profile.id, Date.now() + 60_000), null);
});

test('CurseForge and MCBBS modpack exports contain valid manifests and can be imported back', async (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const gameDir = path.join(dataDir, '.minecraft');
  const loaderId = 'fabric-loader-0.16.0-1.20.1';
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', loaderId), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  fs.writeFileSync(path.join(gameDir, 'versions', loaderId, `${loaderId}.json`), JSON.stringify({ id: loaderId, inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.0' }] }));
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.15' });
  const profile = service.addProfile({ name: 'Export Test', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: loaderId });
  const jarPath = path.join(dataDir, 'export-demo.jar');
  fs.writeFileSync(jarPath, zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'export-demo', name: 'Export Demo', version: '1.0.0' })) }));
  service.importMinecraftMods(profile.id, [jarPath], 'mod');

  const cfPath = path.join(dataDir, 'curseforge-export.zip');
  const cf = service.exportCurseForgeModpack(profile.id, cfPath);
  assert.equal(cf.files, 1);
  const cfArchive = unzipSync(new Uint8Array(fs.readFileSync(cfPath)));
  const cfManifest = JSON.parse(Buffer.from(cfArchive['manifest.json']).toString('utf8'));
  assert.equal(cfManifest.manifestType, 'minecraftModpack');
  assert.equal(cfManifest.minecraft.version, '1.20.1');
  assert.equal(cfManifest.minecraft.modLoaders[0].id, 'fabric-0.16.0');
  assert.ok(cfArchive['overrides/mods/export-demo.jar']);
  const cfImported = await service.importMinecraftModpack(profile.id, cfPath);
  assert.equal(cfImported.added.length, 1);
  assert.equal(cfImported.added[0].name, 'Export Demo');

  const mcbbsPath = path.join(dataDir, 'mcbbs-export.zip');
  const mcbbs = service.exportMcbbsModpack(profile.id, mcbbsPath);
  assert.equal(mcbbs.files, 2, 'both the original and the re-imported copy are exported');
  const mcbbsArchive = unzipSync(new Uint8Array(fs.readFileSync(mcbbsPath)));
  const mcbbsManifest = JSON.parse(Buffer.from(mcbbsArchive['mcbbs.packmeta']).toString('utf8'));
  assert.ok(mcbbsManifest.addons.some((addon) => addon.id === 'game' && addon.version === '1.20.1'));
  assert.ok(mcbbsManifest.addons.some((addon) => addon.id === 'fabric' && addon.version === '0.16.0'));
  const mcbbsImported = await service.importMinecraftModpack(profile.id, mcbbsPath);
  assert.equal(mcbbsImported.added.length, 2);
});

test('CurseForge modpack manifests resolve required files through the MCIM mirror and verify hashes', async (t) => {
  const dataDir = path.join(tempDir(t), 'data');
  const gameDir = path.join(dataDir, '.minecraft');
  const loaderId = 'fabric-loader-0.16.0-1.20.1';
  fs.mkdirSync(path.join(gameDir, 'versions', '1.20.1'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'versions', loaderId), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1', libraries: [] }));
  fs.writeFileSync(path.join(gameDir, 'versions', loaderId, `${loaderId}.json`), JSON.stringify({ id: loaderId, inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.0' }] }));
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.6.15' });
  const profile = service.addProfile({ name: 'CurseForge Test', presetId: 'minecraft', minecraftDir: gameDir, minecraftVersion: loaderId });
  const jar = Buffer.from(zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'cf-demo', name: 'CF Demo Mod', version: '3.0.0' })) }));
  const sha1 = createHash('sha1').update(jar).digest('hex');
  const packPath = path.join(dataDir, 'curseforge-pack.zip');
  fs.writeFileSync(packPath, zipSync({
    'manifest.json': strToU8(JSON.stringify({
      manifestType: 'minecraftModpack',
      minecraft: { version: '1.20.1', modLoaders: [{ id: 'fabric-0.16.0', primary: true }] },
      files: [{ projectID: 123, fileID: 456, required: true }, { projectID: 789, fileID: 999, required: false }],
      overrides: 'overrides',
    })),
    'overrides/config/ignored.toml': strToU8('ignored = true'),
  }));
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (url === 'https://mod.mcimirror.top/curseforge/v1/mods/123/files/456') {
      return new Response(JSON.stringify({ data: { fileName: 'cf-demo.jar', fileLength: jar.length, hashes: [{ algo: 1, value: sha1 }], downloadUrl: 'https://edge.forgecdn.net/files/123/456/cf-demo.jar' } }), { status: 200 });
    }
    if (url === 'https://mod.mcimirror.top/curseforge/v1/mods/123') {
      return new Response(JSON.stringify({ data: { classId: 6 } }), { status: 200 });
    }
    if (url === 'https://edge.forgecdn.net/files/123/456/cf-demo.jar') return new Response(jar, { status: 200 });
    throw new Error('unexpected CurseForge URL ' + url);
  };
  try {
    const imported = await service.importMinecraftModpack(profile.id, packPath);
    assert.equal(imported.added.length, 1);
    assert.equal(imported.optionalSkipped, 1);
    assert.equal(imported.added[0].enabled, true);
    assert.equal(imported.added[0].name, 'CF Demo Mod');
    assert.equal(requests.some((url) => url.includes('/789/files/999')), false);
    assert.equal(fs.existsSync(path.join(gameDir, 'config', 'ignored.toml')), false);
    const localMod = Buffer.from(zipSync({ 'fabric.mod.json': strToU8(JSON.stringify({ id: 'mcbbs-local', name: 'MCBBS Local Mod', version: '1.0.0' })) }));
    const mcbbsPath = path.join(dataDir, 'mcbbs-pack.zip');
    fs.writeFileSync(mcbbsPath, zipSync({
      'mcbbs.packmeta': strToU8(JSON.stringify({
        name: 'MCBBS Test Pack',
        addons: [{ id: 'game', version: '1.20.1' }, { id: 'fabric', version: '0.16.0' }],
        files: [{ type: 'curse', projectID: 123, fileID: 456 }],
      })),
      'overrides/mods/mcbbs-local.jar': new Uint8Array(localMod),
    }));
    const mcbbsImported = await service.importMinecraftModpack(profile.id, mcbbsPath);
    assert.equal(mcbbsImported.added.length, 2);
    assert.ok(mcbbsImported.added.some((entry) => entry.name === 'MCBBS Local Mod'));
    assert.ok(mcbbsImported.added.some((entry) => entry.name === 'CF Demo Mod'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
