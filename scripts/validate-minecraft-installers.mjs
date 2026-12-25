#!/usr/bin/env node
/**
 * Live validation harness for real, complete Minecraft game files and official
 * Forge / NeoForge / OptiFine installers. This downloads hundreds of megabytes
 * into tests/.tmp/live-full (gitignored) and is intentionally NOT part of the
 * normal fast test suite. Run a stage explicitly:
 *
 *   node scripts/validate-minecraft-installers.mjs vanilla-forge
 *   node scripts/validate-minecraft-installers.mjs vanilla-neoforge
 *   node scripts/validate-minecraft-installers.mjs vanilla-optifine
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  downloadJavaRuntime,
  downloadMinecraftVersion,
  installMinecraftLoader,
} from '../electron/core/minecraft-downloader.js';
import {
  listMinecraftVersions,
  requiredJavaMajorForVersion,
  minecraftLoaderInfo,
  buildMinecraftLaunch,
} from '../electron/core/minecraft.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const liveRoot = path.join(root, 'tests', '.tmp', 'live-full');
const dataDir = path.join(liveRoot, 'data');
const gameDir = path.join(liveRoot, '.minecraft');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(gameDir, { recursive: true });

const what = process.argv[2] || 'vanilla-forge';
const tick = (label, state, progress) => {
  if (progress.current !== progress.total && progress.current % 100 !== 0 && progress.phase === state.phase) return;
  state.phase = progress.phase;
  console.log(`[${label}] ${progress.phase} ${progress.current}/${progress.total}${progress.label ? ` · ${progress.label}` : ''}`);
};

async function vanilla(versionId) {
  const started = Date.now();
  const bytes = fs.existsSync(path.join(gameDir, 'versions', versionId, `${versionId}.json`)) ? 'cached' : 'download';
  console.log(`[vanilla ${versionId}] ${bytes}`);
  const state = { phase: '' };
  const result = await downloadMinecraftVersion({
    versionId,
    gameDir,
    concurrency: 12,
    onProgress: (progress) => tick(`vanilla ${versionId}`, state, progress),
  });
  console.log(`[vanilla ${versionId}] done in ${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify(result));
  return result;
}

async function java(major) {
  console.log(`[java ${major}] resolving runtime…`);
  const result = await downloadJavaRuntime({ major, dataDir });
  console.log(`[java ${major}] ${result.javaPath} cached=${result.cached}`);
  return result.javaPath.replace(/javaw(\.exe)?$/i, 'java$1');
}

function expectVersion(loader, baseVersion, versionId) {
  const versions = listMinecraftVersions(gameDir).filter((version) => version.loader === loader && version.inheritsFrom === baseVersion);
  const found = versions.find((version) => version.id === versionId);
  if (!found) throw new Error(`Installed ${loader} version ${versionId} was not listed. Found: ${versions.map((entry) => entry.id).join(', ') || '(none)'}`);
  const major = requiredJavaMajorForVersion(gameDir, versionId);
  console.log(`[verify ${loader}]`, JSON.stringify({ versionId: found.id, base: found.inheritsFrom, requiredJava: major }));
  return found;
}

async function install(loader, baseVersion, javaPath) {
  const started = Date.now();
  const state = { phase: '' };
  const result = await installMinecraftLoader({
    loader,
    gameVersion: baseVersion,
    gameDir,
    javaPath,
    dataDir,
    onProgress: (progress) => tick(`install ${loader} ${baseVersion}`, state, progress),
  });
  console.log(`[install ${loader}] done in ${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify(result));
  const found = expectVersion(loader === 'forge-optifine' ? 'forge' : loader, baseVersion, result.versionId);
  if (loader === 'forge-optifine') {
    if (!result.optifineMod || !fs.existsSync(result.optifineMod)) throw new Error('Forge + OptiFine did not place the OptiFine mod jar into the Forge profile mods folder.');
    console.log('[verify forge-optifine]', JSON.stringify({ optifineMod: result.optifineMod, bytes: fs.statSync(result.optifineMod).size }));
  }
  const profile = {
    id: `live-${loader}`,
    name: `Live ${loader}`,
    presetId: 'minecraft',
    minecraftDir: gameDir,
    minecraftVersion: result.versionId,
    minecraftIsolation: false,
  };
  const launch = buildMinecraftLaunch({
    profile,
    dataDir,
    session: { id: '00000000-0000-0000-0000-000000000001', name: 'SytronicTester', accessToken: '0', userType: 'legacy' },
    appVersion: 'live-validation',
    mods: [],
  });
  console.log(`[launch-dry-run ${loader}]`, JSON.stringify({ command: path.basename(launch.command || ''), argCount: (launch.args || []).length, versionId: found.id, cwd: launch.cwd }));
  return result;
}

async function launchGame(versionId, label, seconds = 45) {
  const javaPath = path.join(dataDir, 'runtimes', 'temurin-17', 'bin', 'java.exe');
  const profile = {
    id: `live-launch-${label}`,
    name: 'SytronicTester',
    presetId: 'minecraft',
    minecraftDir: gameDir,
    minecraftVersion: versionId,
    minecraftIsolation: false,
    javaPath,
  };
  const built = buildMinecraftLaunch({
    profile,
    dataDir,
    session: { id: '00000000-0000-0000-0000-000000000001', name: 'SytronicTester', accessToken: '0', userType: 'legacy' },
    appVersion: 'live-validation',
    mods: [],
  });
  const latestLog = path.join(built.cwd || gameDir, 'logs', 'latest.log');
  fs.rmSync(latestLog, { force: true });
  console.log(`[launch ${label}] starting ${versionId} …`);
  const child = spawn(built.command, built.args, { cwd: built.cwd || gameDir, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let exited = false;
  let exitCode = null;
  const append = (chunk) => {
    output = (output + String(chunk)).slice(-30000);
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  child.once('exit', (code) => {
    exited = true;
    exitCode = code;
    console.log(`[launch ${label}] process exited code=${code}`);
  });
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  const log = fs.existsSync(latestLog) ? fs.readFileSync(latestLog, 'utf8') : '';
  const lines = log.split(/\r?\n/).filter(Boolean);
  console.log(`[launch ${label}] log lines=${lines.length} exited=${exited} code=${exitCode}`);
  console.log(lines.slice(-18).join('\n'));
  if (output.trim()) console.log(`[launch ${label}] stderr/stdout tail:\n${output.trim().split(/\r?\n/).slice(-12).join('\n')}`);
  if (output.trim()) {
    const outputLog = path.join(liveRoot, `launch-${label}-output.log`);
    fs.writeFileSync(outputLog, output, 'utf8');
    const diagnosticLines = output.split(/\r?\n/).filter((line) => /exception|caused by|error occurred|failed to|unable to|resolve/i.test(line)).slice(0, 18);
    console.log(`[launch ${label}] diagnostic lines:\n${diagnosticLines.join('\n')}`);
  }
  if (!exited) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  const evidence = {
    logCreated: lines.length > 0,
    forge: /Forge/i.test(log),
    neoforge: /NeoForge/i.test(log),
    optifine: /OptiFine/i.test(log),
    crash: /crash report|fatal error|exception in thread/i.test(log) || /Exception in thread/i.test(output),
  };
  console.log(`[launch ${label}] evidence`, JSON.stringify(evidence));
  if (!evidence.logCreated && !exited) throw new Error(`Minecraft ${label} did not create logs/latest.log after ${seconds}s.`);
  return { evidence, exited, exitCode, log };
}

let javaPath = null;
if (what === 'vanilla-forge') {
  javaPath = await java(17);
  await vanilla('1.20.1');
  await install('forge', '1.20.1', javaPath);
} else if (what === 'vanilla-neoforge') {
  javaPath = await java(17);
  await vanilla('1.20.4');
  await install('neoforge', '1.20.4', javaPath);
} else if (what === 'vanilla-optifine') {
  javaPath = await java(17);
  await vanilla('1.20.1');
  await install('optifine', '1.20.1', javaPath);
} else if (what === 'forge-optifine') {
  javaPath = await java(17);
  await vanilla('1.20.1');
  await install('forge-optifine', '1.20.1', javaPath);
} else if (what === 'launch-neoforge') {
  const optifineJar = path.join(gameDir, 'mods', 'OptiFine-1.20.1_HD_U_I6.jar');
  const stashed = `${optifineJar}.launch-stash`;
  if (fs.existsSync(optifineJar)) fs.renameSync(optifineJar, stashed);
  try {
    await launchGame('neoforge-20.4.253', 'neoforge', 50);
  } finally {
    if (fs.existsSync(stashed)) fs.renameSync(stashed, optifineJar);
  }
} else if (what === 'launch-forge-optifine') {
  const forgeVersion = listMinecraftVersions(gameDir)
    .filter((version) => version.loader === 'forge' && version.inheritsFrom === '1.20.1')
    .map((version) => ({ id: version.id, mtime: fs.statSync(path.join(gameDir, 'versions', version.id, `${version.id}.json`)).mtimeMs }))
    .sort((left, right) => right.mtime - left.mtime)[0];
  if (!forgeVersion) throw new Error('No Forge 1.20.1 version found for launch validation.');
  console.log(`[launch forge-optifine] selected newest installed Forge ${forgeVersion.id}`);
  await launchGame(forgeVersion.id, 'forge-optifine', 50);
} else {
  throw new Error(`Unknown validation stage: ${what}`);
}
console.log(`[done] ${what}`);
