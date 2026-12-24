import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BASE_LANGUAGE,
  SUPPORTED_LANGUAGES,
  effectiveLanguage,
  messages,
  normalizeLanguage,
  resolveLanguage,
  translate,
} from '../shared/i18n.js';

test('system languages map to the supported UI languages with English fallback', () => {
  assert.equal(BASE_LANGUAGE, 'en');
  assert.deepEqual(SUPPORTED_LANGUAGES, ['en', 'zh-CN', 'zh-TW', 'ja', 'ko']);
  assert.equal(resolveLanguage('zh-CN'), 'zh-CN');
  assert.equal(resolveLanguage('zh_CN'), 'zh-CN');
  assert.equal(resolveLanguage('zh-Hans-CN'), 'zh-CN');
  assert.equal(resolveLanguage('zh-SG'), 'zh-CN');
  assert.equal(resolveLanguage('zh-TW'), 'zh-TW');
  assert.equal(resolveLanguage('zh-HK'), 'zh-TW');
  assert.equal(resolveLanguage('zh-Hant'), 'zh-TW');
  assert.equal(resolveLanguage('ja-JP'), 'ja');
  assert.equal(resolveLanguage('ko-KR'), 'ko');
  assert.equal(resolveLanguage('fr-FR'), 'en');
  assert.equal(resolveLanguage('de'), 'en');
  assert.equal(resolveLanguage(''), 'en');
  assert.equal(normalizeLanguage('EN-us'), 'en');
});

test('language setting follows the system for system, otherwise uses the manual override', () => {
  assert.equal(effectiveLanguage('system', 'zh-CN'), 'zh-CN');
  assert.equal(effectiveLanguage('system', 'zh-TW'), 'zh-TW');
  assert.equal(effectiveLanguage('system', 'ja'), 'ja');
  assert.equal(effectiveLanguage('system', 'ko'), 'ko');
  assert.equal(effectiveLanguage('system', 'xx'), 'en');
  assert.equal(effectiveLanguage('en', 'zh-CN'), 'en');
  assert.equal(effectiveLanguage('ja', 'zh-CN'), 'ja');
  assert.equal(effectiveLanguage('unsupported', 'ko-KR'), 'ko');
});

test('all five dictionaries cover the complete English key set', () => {
  const baseKeys = Object.keys(messages.en).sort();
  assert.ok(baseKeys.length > 200);
  for (const language of SUPPORTED_LANGUAGES) {
    const keys = Object.keys(messages[language]).sort();
    assert.deepEqual(keys, baseKeys, `${language} should have exactly the English key set`);
    for (const key of baseKeys) {
      assert.equal(typeof messages[language][key], 'string');
      assert.ok(messages[language][key].length > 0, `${language} ${key} should not be empty`);
    }
  }
});

test('translations interpolate named values and fall back safely', () => {
  assert.equal(translate('en', 'library.countOther', { count: 4 }), '4 entries');
  assert.equal(translate('zh-CN', 'library.countOther', { count: 4 }), '4 个条目');
  assert.equal(translate('zh-TW', 'settings.closeTray'), '縮小至系統匣');
  assert.equal(translate('ja', 'closePrompt.remember'), 'この選択を記憶する');
  assert.equal(translate('ko', 'tray.exit'), '종료');
  assert.equal(translate('fr', 'nav.overview'), 'Overview');
  assert.equal(translate('zh-CN', 'missing.key'), 'missing.key');
  assert.equal(translate('ja', 'toast.launchPreparedLinkedOne', { count: 2, name: 'Game' }), '2 個の MOD をリンクしました。Game を起動しています。');
});
