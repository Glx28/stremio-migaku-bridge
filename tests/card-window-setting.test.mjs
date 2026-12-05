import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../extension/popup.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../extension/popup.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/popup.css', import.meta.url), 'utf8');

test('card creation window preference is visible, accessible, and off by default', () => {
  assert.match(html, /<details class="advanced" id="card-creation-settings">/);
  assert.match(html, /<label class="setting-toggle" for="focus-migaku-after-card-creation">/);
  assert.match(html, /id="focus-migaku-after-card-creation" type="checkbox"(?![^>]*\bchecked\b)/);
  assert.match(html, /Focus Migaku after card creation/);
});

test('focus-after-card preference uses stable chrome.storage.local key and defaults false', () => {
  assert.match(js, /FOCUS_MIGAKU_AFTER_CARD_CREATION_KEY = 'focusMigakuAfterCardCreation'/);
  assert.match(js, /chrome\.storage\.local\.get\(\{\s*\[FOCUS_MIGAKU_AFTER_CARD_CREATION_KEY\]: false\s*\}\)/);
  assert.match(js, /chrome\.storage\.local\.set\(\{\s*\[FOCUS_MIGAKU_AFTER_CARD_CREATION_KEY\]:\s*\$\('focus-migaku-after-card-creation'\)\.checked,?\s*\}\)/);
});

test('window preference has a thumb-friendly hit area and visible checkbox affordance', () => {
  assert.match(css, /\.setting-toggle\{display:flex;min-height:44px/);
  assert.match(css, /\.setting-toggle input\{[^}]*accent-color/);
});
