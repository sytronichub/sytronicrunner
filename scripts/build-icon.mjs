import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'resources');

const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">',
  '  <rect width="512" height="512" rx="112" fill="#EF5B25"/>',
  '  <path d="M154 154L256 256L154 358" fill="none" stroke="#171B1E" stroke-width="50" stroke-linecap="square" stroke-linejoin="miter"/>',
  '  <path d="M266 154L368 256L266 358" fill="none" stroke="#171B1E" stroke-width="50" stroke-linecap="square" stroke-linejoin="miter"/>',
  '  <rect x="374" y="362" width="24" height="24" fill="#F7EEE3"/>',
  '</svg>',
].join('\n');

const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const pngs = [];
for (const size of sizes) {
  const png = await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer();
  pngs.push({ size, png });
}

await sharp(Buffer.from(svg)).resize(512, 512).png().toFile(path.join(outDir, 'icon.png'));
await sharp(Buffer.from(svg)).resize(256, 256).png().toFile(path.join(root, 'public-icon.png'));

// ICO container with PNG-compressed images. This is supported by Windows Vista
// and later and keeps the file compact.
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngs.length, 4);
const entries = [];
let offset = 6 + pngs.length * 16;
for (const { size, png } of pngs) {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(offset, 12);
  entries.push(entry);
  offset += png.length;
}
const ico = Buffer.concat([header, ...entries, ...pngs.map((item) => item.png)]);
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
fs.mkdirSync(path.join(root, 'public'), { recursive: true });
fs.copyFileSync(path.join(outDir, 'icon.png'), path.join(root, 'public', 'icon.png'));
fs.rmSync(path.join(root, 'public-icon.png'), { force: true });

console.log(`Wrote resources/icon.png and resources/icon.ico (${ico.length} bytes)`);
