import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

import { WorkspaceStore, normalizeWorkspace } from '../electron/core/store.js';
import { RunnerService } from '../electron/core/services.js';
import { parseModIni, readZipEntries, splitModUnits } from '../electron/core/archive.js';
import { patchD3dxIni, findD3dxLoader } from '../electron/core/deploy.js';
import { buildProfileRecord } from '../electron/core/profiles.js';
import { splitArgs } from '../electron/core/util.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resourcesDir = path.join(root, 'resources');
const tempParent = path.join(root, 'tests', '.tmp');
fs.mkdirSync(tempParent, { recursive: true });

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(tempParent, 'case-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeServices(t) {
  const dataDir = path.join(makeTempDir(t), 'data');
  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  const service = new RunnerService({ store, dataDir, resourcesDir, version: '0.2.0' });
  return { dataDir, store, service };
}

test('argument splitting keeps quoted values together', () => {
  assert.deepEqual(splitArgs('--nogui --xxmi GIMI --name "My game"'), ['--nogui', '--xxmi', 'GIMI', '--name', 'My game']);
  assert.deepEqual(splitArgs(''), []);
});

test('zip reader rejects traversal paths and recognises mod folders', () => {
  const evil = Buffer.from(zipSync({ '../escape.txt': strToU8('no') }));
  assert.throws(() => readZipEntries(evil), /unsafe file path/i);

  const archive = Buffer.from(
    zipSync({
      'Pack/One/mod.ini': strToU8('; Name: One\n[Constants]\n'),
      'Pack/One/a.txt': strToU8('a'),
      'Pack/Two/mod.ini': strToU8('; Name: Two\n'),
    }),
  );
  const units = splitModUnits(readZipEntries(archive));
  assert.deepEqual(units.map((unit) => unit.name).sort(), ['One', 'Two']);
  assert.ok(units.every((unit) => unit.files.has('mod.ini')));
  assert.throws(() => splitModUnits(new Map([['readme.txt', Buffer.from('no')]])), /No mod\.ini/i);
});

test('MOD metadata reads header comments and INI info sections, without inventing fields', () => {
  const commentStyle = parseModIni(
    Buffer.from('\uFEFF; Name: Sunset Coat\r\n; Author: Comment Author\r\n; Version: 2.4.0\r\n[Constants]\r\n'),
  );
  assert.deepEqual(commentStyle, { name: 'Sunset Coat', author: 'Comment Author', version: '2.4.0' });

  const infoStyle = parseModIni(
    Buffer.from('[Info]\nName = "INI Mod"\nAuthor = INI Author\nVersion = 3.1.0\nDescription = Section metadata\n[Constants]\nName = Not metadata\n'),
  );
  assert.deepEqual(infoStyle, {
    name: 'INI Mod',
    author: 'INI Author',
    version: '3.1.0',
    description: 'Section metadata',
  });

  // Header comments win over duplicates in an [Info] section.
  const both = parseModIni(Buffer.from('; Author: First\n[Info]\nAuthor = Second\nName = Only Name\n'));
  assert.equal(both.author, 'First');
  assert.equal(both.name, 'Only Name');
  assert.deepEqual(parseModIni(Buffer.from('; Name: Bare Mod\n[Constants]\n')), { name: 'Bare Mod' });
});

test('new workspaces are local-only and clearly labelled as samples', (t) => {
  const { dataDir, service } = makeServices(t);
  const snapshot = service.snapshot();
  assert.deepEqual(Object.keys(snapshot).sort(), ['presets', 'runtime', 'workspace']);
  assert.equal('catalog' in snapshot, false);
  assert.equal('activeDownloads' in snapshot.runtime, false);
  assert.equal('downloads' in snapshot.workspace, false);
  assert.equal('sources' in snapshot.workspace, false);
  assert.equal(JSON.stringify(snapshot).includes('"catalog"'), false);
  assert.equal(JSON.stringify(snapshot).includes('activeDownloads'), false);

  assert.equal(snapshot.workspace.version, 5);
  assert.equal(snapshot.workspace.activeProfileId, 'demo-profile');
  assert.equal(snapshot.workspace.profiles.length, 1);
  assert.equal(snapshot.workspace.profiles[0].isSample, true);
  assert.equal(snapshot.workspace.profiles[0].edition, null);
  assert.equal(snapshot.workspace.mods.length, 6);
  assert.equal(snapshot.workspace.mods.filter((mod) => mod.enabled).length, 4);
  assert.ok(snapshot.workspace.mods.every((mod) => mod.source === 'sample' && !('resourceKey' in mod)));
  assert.ok(snapshot.workspace.activity.every((entry) => !['download', 'catalog'].includes(entry.kind)));
  assert.equal(snapshot.workspace.settings.closeBehavior, 'ask');
  assert.equal(snapshot.workspace.settings.language, 'system');
  assert.equal(snapshot.runtime.systemLanguage, 'en');
  assert.ok(snapshot.presets.find((preset) => preset.id === 'genshin').iconDataUrl.startsWith('data:image/png;base64,'));
  assert.ok(fs.existsSync(snapshot.workspace.profiles[0].exePath));
  assert.equal(fs.existsSync(path.join(dataDir, 'downloads')), false);
});

test('legacy workspaces keep profiles and local mods but drop download and feed data', (t) => {
  const rootDir = makeTempDir(t);
  const dataDir = path.join(rootDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const legacy = {
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    activeProfileId: 'deleted-profile',
    profiles: [
      { id: 'old-profile', name: 'Old Profile', exePath: 'C:\\Old\\Game.exe' },
      { id: 'other-profile', name: 'Other Profile', exePath: 'C:\\Old\\Other.exe' },
    ],
    mods: [
      { id: 'workshop-mod', profileId: 'old-profile', name: 'Installed From Feed', source: 'workshop', resourceKey: 'feed:pack' },
      { id: 'sample-mod', profileId: 'old-profile', name: 'Sample', source: 'sample', resourceKey: null },
      {
        id: 'local-mod',
        profileId: 'old-profile',
        name: 'Local',
        source: 'local',
        author: 'Unknown author',
        version: '1.0.0',
      },
    ],
    downloads: [{ id: 'dl1', resourceKey: 'feed:pack', title: 'Old pack' }],
    sources: [{ id: 'feed', name: 'Old feed', url: 'https://example.test/feed.json', cachedResources: [] }],
    activity: [
      { id: 'a1', kind: 'download', title: 'Download complete' },
      { id: 'a2', kind: 'launch', title: 'Session closed' },
      { id: 'a3', kind: 'catalog', title: 'Feed added' },
      { id: 'a4', kind: 'mod', title: 'Mod imported' },
    ],
    settings: { autoConfigureD3dx: false },
  };
  fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify(legacy));

  const store = new WorkspaceStore({ dataDir, resourcesDir }).init();
  assert.equal(store.state.version, 5);
  assert.equal(store.state.profiles.length, 2);
  assert.equal(store.state.activeProfileId, 'old-profile');
  assert.deepEqual(store.state.mods.map((mod) => mod.id), ['workshop-mod', 'sample-mod', 'local-mod']);
  assert.equal(store.state.mods[0].source, 'local');
  assert.equal('resourceKey' in store.state.mods[0], false);
  assert.equal(store.state.mods[1].source, 'sample');
  assert.equal(store.state.mods[2].author, '', 'legacy placeholder authors are cleared');
  assert.equal(store.state.mods[2].version, '', 'legacy placeholder versions are cleared');
  assert.equal(store.state.profiles.every((profile) => profile.edition === 'unspecified'), true);
  assert.deepEqual(store.state.activity.map((entry) => entry.id), ['a2', 'a4']);
  assert.equal('downloads' in store.state, false);
  assert.equal('sources' in store.state, false);
  assert.equal(store.state.settings.autoConfigureD3dx, false);
  assert.equal(store.state.settings.closeBehavior, 'ask');
  assert.equal(store.state.settings.language, 'system');
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8'));
  assert.equal(saved.version, 5);
  assert.equal('downloads' in saved, false);
  assert.equal('sources' in saved, false);

  // Normalizing again is idempotent.
  assert.deepEqual(normalizeWorkspace(saved), saved);
});

test('close behavior and language accept only supported values and persist', (t) => {
  const { service, store, dataDir } = makeServices(t);
  assert.equal(service.snapshot().workspace.settings.closeBehavior, 'ask');
  assert.equal(service.snapshot().workspace.settings.language, 'system');
  service.updateSettings({ closeBehavior: 'exit' });
  assert.equal(service.snapshot().workspace.settings.closeBehavior, 'exit');
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')).settings.closeBehavior,
    'exit',
  );
  service.updateSettings({ closeBehavior: 'invalid-value' });
  assert.equal(store.state.settings.closeBehavior, 'exit');
  service.updateSettings({ closeBehavior: 'tray' });
  assert.equal(service.snapshot().workspace.settings.closeBehavior, 'tray');
  service.updateSettings({ closeBehavior: 'ask' });
  assert.equal(service.snapshot().workspace.settings.closeBehavior, 'ask');

  service.updateSettings({ language: 'ja' });
  assert.equal(service.snapshot().workspace.settings.language, 'ja');
  service.updateSettings({ language: 'system' });
  assert.equal(service.snapshot().workspace.settings.language, 'system');
  service.updateSettings({ language: 'xx-unsupported' });
  assert.equal(store.state.settings.language, 'system');
});

test('known games prefer their bundled game image; custom games have no bundled image', (t) => {
  const { service } = makeServices(t);
  const dir = makeTempDir(t);
  const game = path.join(dir, 'GenshinImpact.exe');
  fs.writeFileSync(game, 'stub');
  const loaderDir = path.join(dir, 'GIMI');
  fs.mkdirSync(loaderDir);
  fs.copyFileSync(path.join(resourcesDir, 'demo-game', 'Starlit Echo Demo.exe'), path.join(loaderDir, '3DMigoto Loader.exe'));
  fs.writeFileSync(path.join(loaderDir, 'd3dx.ini'), '[Loader]\nlaunch = old.exe\n');
  const profile = service.addProfile({
    name: 'Genshin Test',
    presetId: 'genshin',
    exePath: game,
    loaderType: '3dmigoto',
    loaderDir,
  });
  const snapshot = service.snapshot();
  const preset = snapshot.presets.find((item) => item.id === 'genshin');
  const saved = snapshot.workspace.profiles.find((item) => item.id === profile.id);
  assert.equal(saved.edition, 'unspecified', 'new profiles default to not edition-specific');
  assert.ok(preset.iconDataUrl.startsWith('data:image/png;base64,'));
  assert.equal(saved.imageDataUrl, preset.iconDataUrl);
  assert.equal(saved.iconDataUrl, undefined, 'main process owns executable icon extraction');

  const custom = service.addProfile({
    name: 'Unlisted Game',
    presetId: 'custom',
    exePath: game,
    loaderType: 'custom',
    loaderPath: game,
    modsDir: path.join(dir, 'mods'),
  });
  const customSaved = service.snapshot().workspace.profiles.find((item) => item.id === custom.id);
  assert.equal(customSaved.imageDataUrl, null);
  assert.equal(customSaved.edition, 'unspecified');
});

test('game editions persist for China, international, and not edition-specific profiles', (t) => {
  const { service } = makeServices(t);
  const dir = makeTempDir(t);
  const globalExe = path.join(dir, 'GenshinImpact.exe');
  const cnExe = path.join(dir, 'YuanShen.exe');
  fs.writeFileSync(globalExe, 'stub');
  fs.writeFileSync(cnExe, 'stub');
  const starRailExe = path.join(dir, 'StarRail.exe');
  fs.writeFileSync(starRailExe, 'stub');
  const loaderDir = path.join(dir, 'GIMI');
  fs.mkdirSync(loaderDir);
  fs.copyFileSync(path.join(resourcesDir, 'demo-game', 'Starlit Echo Demo.exe'), path.join(loaderDir, '3DMigoto Loader.exe'));
  fs.writeFileSync(path.join(loaderDir, 'd3dx.ini'), '[Loader]\nlaunch = old.exe\n');

  const cn = service.addProfile({
    name: 'Genshin CN',
    presetId: 'genshin',
    edition: 'cn',
    exePath: cnExe,
    loaderType: '3dmigoto',
    loaderDir,
  });
  assert.equal(cn.edition, 'cn');
  const plain = service.addProfile({
    name: 'Plain Game',
    presetId: 'genshin',
    exePath: globalExe,
    loaderType: '3dmigoto',
    loaderDir,
  });
  assert.equal(plain.edition, 'unspecified', 'the default edition is not edition-specific');
  const global = service.addProfile({
    name: 'Star Rail Global',
    presetId: 'starrail',
    edition: 'global',
    exePath: starRailExe,
    loaderType: '3dmigoto',
    loaderDir,
  });
  assert.equal(global.edition, 'global');
  const globalRecord = service.updateProfile(global.id, {
    name: 'Star Rail Global',
    presetId: 'starrail',
    edition: 'global',
    exePath: starRailExe,
    loaderType: '3dmigoto',
    loaderDir,
  });
  assert.equal(globalRecord.edition, 'global');
  const cnRecord = service.updateProfile(global.id, {
    name: 'Star Rail Global',
    presetId: 'starrail',
    edition: 'cn',
    exePath: starRailExe,
    loaderType: '3dmigoto',
    loaderDir,
  });
  assert.equal(cnRecord.edition, 'cn');
  assert.equal(service.snapshot().workspace.profiles.find((profile) => profile.id === global.id).edition, 'cn');
});

test('folder and zip imports validate and keep entries unarmed', (t) => {
  const { dataDir, service, store } = makeServices(t);
  const fixtureRoot = makeTempDir(t);
  const folder = path.join(fixtureRoot, 'My Local Mod');
  fs.mkdirSync(path.join(folder, 'textures'), { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'mod.ini'),
    '; Name: Sunrise Cape\n; Author: Test Author\n; Version: 2.1.0\n; Description: Imported from a local folder.\n\n[Constants]\n',
  );
  fs.writeFileSync(path.join(folder, 'textures', 'note.txt'), 'sample');

  const first = service.importMods('demo-profile', 'folder', folder);
  assert.equal(first.added.length, 1);
  assert.equal('skipped' in first, false);
  assert.equal(first.added[0].name, 'Sunrise Cape');
  assert.equal(first.added[0].author, 'Test Author');
  assert.equal(first.added[0].version, '2.1.0');
  assert.equal(first.added[0].category, 'Uncategorised');
  assert.equal(first.added[0].source, 'local');
  assert.equal('resourceKey' in first.added[0], false);
  assert.equal(first.added[0].enabled, false);
  assert.equal(first.added[0].fileCount, 2);
  assert.ok(fs.existsSync(path.join(dataDir, 'library', 'demo-profile', first.added[0].id, 'textures', 'note.txt')));

  const zipPath = path.join(fixtureRoot, 'pack.zip');
  fs.writeFileSync(
    zipPath,
    zipSync({
      'Pack/Alpha/mod.ini': strToU8('; Author: Pack Author\n; Version: 1.0.0\n'),
      'Pack/Beta/mod.ini': strToU8('; Name: Beta\n'),
    }),
  );
  const second = service.importMods('demo-profile', 'zip', zipPath);
  assert.equal(second.added.length, 2);
  assert.deepEqual(second.added.map((mod) => mod.name).sort(), ['Alpha', 'Beta']);
  const alpha = second.added.find((mod) => mod.name === 'Alpha');
  const beta = second.added.find((mod) => mod.name === 'Beta');
  assert.equal(alpha.author, 'Pack Author');
  assert.equal(alpha.version, '1.0.0');
  assert.equal(beta.author, '', 'a MOD without an author stores no placeholder');
  assert.equal(beta.version, '', 'a MOD without a version stores no placeholder');
  assert.equal(second.added.every((mod) => mod.enabled === false && mod.source === 'local'), true);
  assert.equal(store.state.mods.filter((mod) => mod.profileId === 'demo-profile').length, 9);
  assert.throws(() => service.importMods('demo-profile', 'zip', folder), /not a \.zip|Choose a \.zip/i);
  assert.throws(() => service.importMods('demo-profile', 'folder', path.join(fixtureRoot, 'missing')), /no longer exists/i);
});

test('d3dx.ini is patched with a backup and left idempotent', (t) => {
  const dir = makeTempDir(t);
  const exePath = path.join(dir, 'Game With Spaces.exe');
  fs.writeFileSync(exePath, 'stub');
  const iniPath = path.join(dir, 'd3dx.ini');
  fs.writeFileSync(
    iniPath,
    [
      '[Include]',
      ';include_recursive = Mods',
      'exclude_recursive = DISABLED*',
      '',
      '[Loader]',
      ';target = Old.exe',
      ';launch = Old.exe',
      '',
      '[Logging]',
      'calls=1',
      '',
    ].join('\r\n'),
  );
  const first = patchD3dxIni(iniPath, { exePath });
  assert.equal(first.changed, true);
  assert.ok(fs.existsSync(`${iniPath}.sytronic-orig`));
  const text = fs.readFileSync(iniPath, 'utf8');
  assert.match(text, /^include_recursive = Mods$/m);
  assert.match(text, /^target = .*Game With Spaces\.exe$/m);
  assert.match(text, /^launch = .*Game With Spaces\.exe$/m);
  assert.equal(text.match(/include_recursive = Mods/g).length, 1);
  const second = patchD3dxIni(iniPath, { exePath });
  assert.equal(second.changed, false);
  assert.equal(fs.readFileSync(iniPath, 'utf8'), text);
});

test('profile validation finds a 3DMigoto loader and rejects bad input', (t) => {
  const dir = makeTempDir(t);
  const game = path.join(dir, 'SampleGame.exe');
  fs.writeFileSync(game, 'stub');
  const loaderDir = path.join(dir, 'loader');
  fs.mkdirSync(loaderDir);
  fs.copyFileSync(path.join(resourcesDir, 'demo-game', 'Starlit Echo Demo.exe'), path.join(loaderDir, '3DMigoto Loader.exe'));
  fs.writeFileSync(path.join(loaderDir, 'd3dx.ini'), '[Loader]\n[Include]\n');
  assert.equal(path.basename(findD3dxLoader(loaderDir)), '3DMigoto Loader.exe');
  const record = buildProfileRecord({
    name: 'Test Game',
    exePath: game,
    loaderType: '3dmigoto',
    loaderDir,
    presetId: 'genshin',
  });
  assert.equal(record.loaderPath, path.join(loaderDir, '3DMigoto Loader.exe'));
  assert.equal(record.modsDir, path.join(loaderDir, 'Mods'));
  assert.equal(record.loaderFamily, 'GIMI');
  assert.equal(record.edition, 'unspecified', 'new profiles default to not edition-specific');
  assert.throws(() => buildProfileRecord({ name: 'Bad', exePath: path.join(dir, 'missing.exe'), loaderType: 'custom' }), /not found/i);
  assert.throws(() => buildProfileRecord({ name: '', exePath: game, loaderType: 'custom' }), /name/i);
});

test('launching stages armed mods, starts the demo, and records the exit', async (t) => {
  const { service, store } = makeServices(t);
  const profile = service.profile('demo-profile');
  const exited = once(service, 'launch-exit');
  const result = await service.launchProfile(profile.id);
  assert.equal(result.staged, 4);
  assert.equal(service.running.has(profile.id), true);
  assert.equal(store.state.mods.filter((mod) => mod.profileId === profile.id && mod.enabled).length, 4);

  const modsDir = profile.modsDir;
  const staged = fs.readdirSync(modsDir).filter((name) => name.startsWith('syt_'));
  assert.equal(staged.length, 4);
  assert.ok(staged.every((name) => fs.existsSync(path.join(modsDir, name, 'mod.ini'))));

  const [exit] = await exited;
  assert.equal(exit.profileId, profile.id);
  assert.equal(exit.code, 0);
  assert.equal(service.running.has(profile.id), false);
  const demoDir = path.dirname(profile.exePath);
  const report = fs.readFileSync(path.join(demoDir, 'sytronic-demo-last-launch.txt'), 'utf8');
  assert.match(report, /Staged folders: 4/);
  assert.match(store.state.activity[0].title, /Session closed/);
});

test('batch profile management duplicates libraries and validates all targets before removal', (t) => {
  const { dataDir, service } = makeServices(t);
  const original = service.profile('demo-profile');
  const originalMods = service.store.state.mods.filter((mod) => mod.profileId === original.id);
  assert.ok(originalMods.length >= 4);

  const copies = service.duplicateProfiles([original.id]);
  assert.equal(copies.length, 1);
  const copy = copies[0];
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.name, 'Starlit Echo (2)');
  assert.equal(copy.isSample, false);
  assert.equal(copy.lastPlayedAt, null);
  const copiedMods = service.store.state.mods.filter((mod) => mod.profileId === copy.id);
  assert.equal(copiedMods.length, originalMods.length);
  assert.equal(copiedMods.some((mod) => originalMods.some((source) => source.id === mod.id)), false);
  assert.ok(copiedMods.every((mod) => fs.existsSync(path.join(dataDir, 'library', copy.id, mod.id))));

  const second = service.duplicateProfiles([original.id])[0];
  assert.equal(second.name, 'Starlit Echo (3)');
  assert.equal(service.duplicateProfiles([original.id])[0].name, 'Starlit Echo (4)');

  // A running member blocks the whole removal before the first file is touched.
  service.running.set(second.id, {});
  assert.throws(() => service.removeProfiles([copy.id, second.id]), /Close the game/);
  assert.equal(service.store.state.profiles.some((profile) => profile.id === copy.id), true);
  service.running.delete(second.id);

  assert.deepEqual(service.removeProfiles([copy.id, second.id]).sort(), [copy.id, second.id].sort());
  assert.equal(service.store.state.profiles.some((profile) => profile.id === copy.id || profile.id === second.id), false);
  assert.equal(service.store.state.mods.some((mod) => mod.profileId === copy.id || mod.profileId === second.id), false);
  assert.equal(fs.existsSync(path.join(dataDir, 'library', copy.id)), false);
  assert.equal(service.store.state.profiles.some((profile) => profile.id === original.id), true);
  assert.equal(service.store.state.mods.filter((mod) => mod.profileId === original.id).length, originalMods.length);
});
