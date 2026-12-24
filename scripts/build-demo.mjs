import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'resources', 'demo-game', 'Program.cs');
const output = path.join(root, 'resources', 'demo-game', 'Starlit Echo Demo.exe');
const candidates = [
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
];
const csc = candidates.find((candidate) => fs.existsSync(candidate));
if (!csc) {
  console.error('Could not find the .NET Framework C# compiler (csc.exe).');
  process.exit(1);
}
const icon = path.join(root, 'resources', 'icon.ico');
const args = ['/nologo', '/optimize+', '/target:exe', `/out:${output}`];
if (fs.existsSync(icon)) args.push(`/win32icon:${icon}`);
args.push(source);
execFileSync(csc, args, { stdio: 'inherit' });
console.log(`Built ${path.relative(root, output)} (${fs.statSync(output).size} bytes)`);
