import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, readJson } from './util.js';

function hoursAgo(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function activity(id, kind, title, detail, at) {
  return { id, kind, title, detail, at, profileId: 'demo-profile' };
}

/**
 * Build a first-run workspace that demonstrates profiles and local mod imports
 * with clearly labelled sample content. The demo game is a tiny local
 * executable which sleeps for a few seconds so launching can be tested safely.
 * No bundled downloads, feeds, or network resources are included.
 */
export function createSeedWorkspace({ dataDir, resourcesDir }) {
  const seed = readJson(path.join(resourcesDir, 'seed', 'seed.json'), null);
  if (!seed) throw new Error('The bundled starter workspace is missing.');

  const demoDir = ensureDir(path.join(dataDir, 'demo-game'));
  const demoSource = path.join(resourcesDir, 'demo-game', 'Starlit Echo Demo.exe');
  const demoExe = path.join(demoDir, 'Starlit Echo Demo.exe');
  if (!fs.existsSync(demoSource)) {
    throw new Error('The bundled demo executable is missing. Run "npm run build:demo".');
  }
  fs.copyFileSync(demoSource, demoExe);

  const profile = {
    ...seed.profile,
    edition: null,
    exePath: demoExe,
    gameDir: demoDir,
    loaderPath: demoExe,
    modsDir: path.join(demoDir, 'Mods'),
    createdAt: hoursAgo(24 * 7),
    lastPlayedAt: hoursAgo(3),
  };

  const mods = [];
  const libraryRoot = ensureDir(path.join(dataDir, 'library', profile.id));
  for (const source of seed.mods) {
    const dest = ensureDir(path.join(libraryRoot, source.id));
    let sizeBytes = 0;
    for (const [relative, content] of Object.entries(source.files)) {
      const target = path.resolve(dest, relative);
      if (!target.startsWith(path.resolve(dest) + path.sep)) throw new Error('Invalid seed mod path.');
      ensureDir(path.dirname(target));
      const data = Buffer.from(content, 'utf8');
      fs.writeFileSync(target, data);
      sizeBytes += data.byteLength;
    }
    mods.push({
      id: source.id,
      profileId: profile.id,
      name: source.name,
      author: source.author,
      version: source.version,
      category: source.category,
      description: source.description,
      enabled: Boolean(source.enabled),
      sizeBytes,
      fileCount: Object.keys(source.files).length,
      installedAt: hoursAgo(24 * 6),
      source: 'sample',
    });
  }

  return {
    version: 5,
    createdAt: hoursAgo(24 * 7),
    activeProfileId: profile.id,
    profiles: [profile],
    mods,
    settings: { language: 'system', autoConfigureD3dx: true, closeBehavior: 'ask', gameLaunchBehavior: 'hide' },
    activity: [
      activity('act_seed_launch', 'launch', 'Session closed', 'Starlit Echo · sample run · 5s', hoursAgo(3)),
      activity('act_seed_armed', 'mod', 'Mods armed', '4 of 6 mods ready for Starlit Echo', hoursAgo(3.01)),
      activity('act_seed_profile', 'profile', 'Sample profile created', 'Starlit Echo · bundled demo workspace', hoursAgo(24 * 7)),
    ],
  };
}
