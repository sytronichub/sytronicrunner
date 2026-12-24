import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { once } from 'node:events';
import { createHash } from 'node:crypto';

import {
  buildMinecraftLaunch,
  clearMinecraftDeployment,
  listMinecraftVersions,
  parseMinecraftModMetadata,
  parseMinecraftResourcePackMetadata,
  readMinecraftDeployment,
  stageMinecraftMods,
} from '../electron/core/minecraft.js';
import { downloadMinecraftVersion, fetchMinecraftManifest } from '../electron/core/minecraft-downloader.js';
import {
  completeMicrosoftAuth,
  exchangeDeviceCode,
  requestDeviceCode,
} from '../electron/core/minecraft-auth.js';
import { RunnerService } from '../electron/core/services.js';
import { WorkspaceStore } from '../electron/core/store.js';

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
    libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.0' }],
  };
  fs.writeFileSync(path.join(versions, loaderId, `${loaderId}.json`), JSON.stringify(loader));
  for (const relative of [
    'com/example/lib/1.0.0/lib-1.0.0.jar',
    'org/example/native/2.0.0/native-2.0.0.jar',
    'net/fabricmc/fabric-loader/0.16.0/fabric-loader-0.16.0.jar',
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
  assert.equal(clean.args[clean.args.indexOf('--version') + 1], baseId);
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
  assert.equal(deviceRequest.url, 'https://login.live.com/oauth20_connect.srf');
  assert.match(deviceRequest.body, /client_id=00000000402b5328/);
  assert.match(deviceRequest.body, /response_type=device_code/);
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
  clearMinecraftDeployment(dataDir, profile);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'mods')), ['user-mod.jar']);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'resourcepacks')), ['user-pack.zip']);
  assert.deepEqual(fs.readdirSync(path.join(gameDir, 'shaderpacks')), ['user-shader.zip']);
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
  assert.ok(progress.some((entry) => entry.phase === 'libraries' && entry.total === 3));
  assert.ok(progress.some((entry) => entry.phase === 'assets' && entry.current === 2 && entry.total === 2));
  assert.ok(progress.some((entry) => entry.phase === 'done'));
  assert.equal(listMinecraftVersions(gameDir).some((entry) => entry.id === '1.20.1' && entry.loader === 'vanilla'), true);
  assert.ok(requestedUrls.some((url) => url.startsWith('https://resources.download.minecraft.net/')));
});
