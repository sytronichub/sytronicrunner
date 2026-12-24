import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');

const server = await createServer({ root, logLevel: 'info' });
await server.listen();
const url = server.resolvedUrls?.local?.[0] || 'http://127.0.0.1:5173/';
console.log(`\nSytronic Runner dev renderer: ${url}`);

const env = { ...process.env, SYTRONIC_DEV_URL: url };
delete env.ELECTRON_RUN_AS_NODE;

const args = [];
if (process.env.SYTRONIC_NO_SANDBOX === '1') args.push('--no-sandbox');
if (process.env.SYTRONIC_DISABLE_GPU === '1') args.push('--disable-gpu');
args.push('.');

const child = spawn(electronPath, args, { cwd: root, env, stdio: 'inherit' });
let closing = false;

async function close(code = 0) {
  if (closing) return;
  closing = true;
  try {
    await server.close();
  } catch {
    /* ignore */
  }
  if (child.exitCode === null) child.kill();
  process.exitCode = code;
}

child.on('exit', (code) => void close(code ?? 0));
child.on('error', (error) => {
  console.error(`Could not start Electron: ${error.message}`);
  void close(1);
});
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
