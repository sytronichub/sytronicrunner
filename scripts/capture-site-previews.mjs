import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = path.join(root, 'site');
const outputDir = path.join(root, 'docs', 'site-previews');
const edgePath = [
  process.env.SYTRONIC_BROWSER_EXE,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean).find((candidate) => fs.existsSync(candidate));
if (!edgePath) throw new Error('Microsoft Edge was not found. Set SYTRONIC_BROWSER_EXE.');
if (!fs.existsSync(path.join(siteDir, 'index.html'))) throw new Error('Run npm run site:build first.');
fs.mkdirSync(outputDir, { recursive: true });

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const server = http.createServer((request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const relative = pathname.replace(/^\/+/, '');
    const candidate = path.resolve(siteDir, relative || 'index.html');
    if (!candidate.startsWith(siteDir)) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    let file = candidate;
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  } catch {
    response.writeHead(500).end('Server error');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const origin = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({ executablePath: edgePath, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const locales = [
  { code: 'en', prefix: '/' },
  { code: 'zh-CN', prefix: '/zh-CN/' },
  { code: 'zh-TW', prefix: '/zh-TW/' },
  { code: 'ja', prefix: '/ja/' },
  { code: 'ko', prefix: '/ko/' },
];
const settle = async (page) => {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    document.querySelectorAll('.reveal').forEach((element) => element.classList.add('is-visible'));
    // Lazy images below the fold would otherwise prevent a full-page capture.
    document.querySelectorAll('img[loading="lazy"]').forEach((image) => {
      image.loading = 'eager';
    });
  });
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete && image.naturalWidth > 0));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
};

try {
  for (const locale of locales) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(`${origin}${locale.prefix}`, { waitUntil: 'domcontentloaded' });
    await settle(page);
    await page.screenshot({ path: path.join(outputDir, `home-${locale.code}-hero.png`) });
    await page.screenshot({ path: path.join(outputDir, `home-${locale.code}-full.png`), fullPage: true });

    await page.goto(`${origin}${locale.prefix}privacy/`, { waitUntil: 'domcontentloaded' });
    await settle(page);
    await page.screenshot({ path: path.join(outputDir, `privacy-${locale.code}.png`) });

    await page.goto(`${origin}${locale.prefix}terms/`, { waitUntil: 'domcontentloaded' });
    await settle(page);
    await page.screenshot({ path: path.join(outputDir, `terms-${locale.code}.png`) });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}${locale.prefix}`, { waitUntil: 'domcontentloaded' });
    await settle(page);
    await page.screenshot({ path: path.join(outputDir, `home-${locale.code}-mobile.png`) });
    await context.close();
    console.log(`Captured website previews for ${locale.code}`);
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
console.log(`Website previews saved under ${outputDir}`);
