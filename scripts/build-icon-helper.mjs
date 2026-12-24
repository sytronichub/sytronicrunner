import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'resources', 'tools', 'IconExtractor.cs');
const output = path.join(root, 'resources', 'tools', 'SytronicIconExtractor.exe');
const candidates = [
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
];
const csc = candidates.find((candidate) => fs.existsSync(candidate));
if (!csc) {
  console.error('Could not find the .NET Framework C# compiler (csc.exe).');
  process.exit(1);
}
execFileSync(
  csc,
  ['/nologo', '/optimize+', '/target:winexe', '/r:System.Drawing.dll', `/out:${output}`, source],
  { stdio: 'inherit' },
);
console.log(`Built ${path.relative(root, output)} (${fs.statSync(output).size} bytes)`);
