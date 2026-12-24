import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { packager } from '@electron/packager';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const releaseDir = path.join(root, 'release');
const electronVersion = String(pkg.devDependencies.electron).replace(/^[^\d]*/, '');

for (const required of [
  path.join(root, 'dist', 'index.html'),
  path.join(root, 'resources', 'demo-game', 'Starlit Echo Demo.exe'),
  path.join(root, 'resources', 'tools', 'SytronicIconExtractor.exe'),
  path.join(root, 'resources', 'icon.ico'),
]) {
  if (!fs.existsSync(required)) {
    console.error(`Missing build input: ${path.relative(root, required)}`);
    console.error('Run "npm run build && npm run build:artifacts" first.');
    process.exit(1);
  }
}

function findZip(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === `electron-v${electronVersion}-win32-x64.zip`) return full;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const depthSafe = path.relative(dir, path.resolve(dir, entry.name));
    if (depthSafe.split(path.sep).length > 2) continue;
    const found = findZip(path.join(dir, entry.name));
    if (found) return found;
  }
  return null;
}

const cacheRoots = [
  process.env.electron_config_cache,
  path.join(root, '..', '.electron-cache'),
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'electron', 'Cache') : null,
  process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'AppData', 'Local', 'electron', 'Cache') : null,
].filter(Boolean);

let electronZip = null;
for (const cacheRoot of cacheRoots) {
  electronZip = findZip(cacheRoot);
  if (electronZip) break;
}

const ignore = [
  /^\/\.git/,
  /^\/\.npm-cache/,
  /^\/artifacts/,
  /^\/release/,
  /^\/tests/,
  /^\/scripts/,
  /^\/src/,
  /^\/public/,
  /^\/docs/,
  /^\/README\.md$/,
  /^\/LICENSE$/,
  /^\/\.gitignore$/,
  /^\/resources\/demo-game\/Program\.cs$/,
  /^\/vite\.config\.ts$/,
  /^\/tsconfig\.json$/,
  /^\/index\.html$/,
  /^\/package-lock\.json$/,
  /^\/.*\.log$/,
];

const options = {
  dir: root,
  out: releaseDir,
  name: 'Sytronic Runner',
  executableName: 'Sytronic Runner',
  platform: 'win32',
  arch: 'x64',
  electronVersion,
  asar: true,
  prune: true,
  overwrite: true,
  icon: path.join(root, 'resources', 'icon.ico'),
  appVersion: pkg.version,
  buildVersion: pkg.version,
  appCopyright: 'Copyright 2026 Sytronic Runner contributors',
  win32metadata: {
    CompanyName: 'Sytronic Runner contributors',
    FileDescription: 'Sytronic Runner',
    OriginalFilename: 'Sytronic Runner.exe',
    ProductName: 'Sytronic Runner',
    InternalName: 'SytronicRunner',
  },
  ignore,
  ...(electronZip
    ? { electronZipDir: path.dirname(electronZip) }
    : cacheRoots[0]
      ? { download: { cacheRoot: cacheRoots[0] } }
      : {}),
};

console.log(`Packaging Sytronic Runner ${pkg.version} with Electron ${electronVersion}…`);
if (electronZip) console.log(`Using cached runtime: ${electronZip}`);
const appPaths = await packager(options);
const appPath = appPaths[0];
if (!appPath) throw new Error('Electron Packager did not return an application path.');
const exePath = path.join(appPath, 'Sytronic Runner.exe');
console.log(`Packaged app: ${appPath}`);
console.log(`Executable: ${exePath}`);

const tar = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe');
if (fs.existsSync(tar) && fs.existsSync(exePath)) {
  const zipPath = path.join(releaseDir, `Sytronic-Runner-${pkg.version}-win-x64.zip`);
  fs.rmSync(zipPath, { force: true });
  try {
    execFileSync(tar, ['-a', '-c', '-f', zipPath, '-C', appPath, '.'], { stdio: 'inherit' });
    console.log(`Portable archive: ${zipPath} (${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB)`);
  } catch (error) {
    console.warn(`The app folder is ready, but the portable zip could not be built: ${error.message}`);
  }
}
