import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { messages, SUPPORTED_LANGUAGES } from '../shared/i18n.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const namespaces = ['app', 'titlebar', 'nav', 'topbar', 'toast', 'overview', 'onboarding', 'library', 'addMods', 'detail', 'category', 'activity', 'game', 'settings', 'closePrompt', 'tray', 'common', 'edition', 'minecraft'];
const keyPattern = new RegExp(`['"]((?:${namespaces.join('|')})\\.[a-zA-Z0-9_.]+)['"]`, 'g');

function walk(dir, result = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, result);
    else if (/\.(tsx?|jsx?)$/.test(entry.name)) result.push(file);
  }
  return result;
}

const used = new Set();
for (const file of [...walk(path.join(root, 'src')), path.join(root, 'electron', 'main.js')]) {
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(keyPattern)) used.add(match[1]);
}

const missingInEnglish = [...used].filter((key) => messages.en[key] === undefined).sort();
console.log(`Used keys: ${used.size}; missing in English: ${missingInEnglish.length}`);
if (missingInEnglish.length) console.log(`  ${missingInEnglish.join(', ')}`);

let failed = missingInEnglish.length > 0;
for (const language of SUPPORTED_LANGUAGES) {
  if (language === 'en') continue;
  const missing = Object.keys(messages.en).filter((key) => messages[language][key] === undefined);
  console.log(`${language}: ${Object.keys(messages[language]).length} entries; missing translations: ${missing.length}`);
  if (missing.length) {
    console.log(`  ${missing.join(', ')}`);
    failed = true;
  }
}
const unused = Object.keys(messages.en).filter((key) => !used.has(key));
if (unused.length) console.log(`English keys not referenced directly: ${unused.join(', ')}`);
process.exitCode = failed ? 1 : 0;
