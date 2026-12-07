import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMigakuEnhancedTokens } from '../extension/migaku-token-renderer.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.attributes = new Map();
    this.classes = new Set();
    this.children = [];
    this.classList = { add: (...names) => names.filter(Boolean).forEach((name) => this.classes.add(name)) };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  append(...children) { this.children.push(...children); }
  set textContent(value) { this.text = String(value); }
  get textContent() { return this.text || this.children.map((child) => child.textContent).join(''); }
}

const document = { createElement: (tagName) => new Element(tagName) };
const enhanced = [{
  tokenData: { surface: 'bonjour', terms: [{ term: 'bonjour', reading: '/bɔ̃ʒuʁ/', surfaceReading: '/bɔ̃ʒuʁ/' }] },
  wordInfo: { knownStatus: 'UNKNOWN' },
}];

function descendants(root) {
  return root.children.flatMap((child) => [child, ...descendants(child)]);
}

test('renders Migaku readings only for Chinese and Japanese', () => {
  for (const lang of ['zh', 'zh-CN', 'cmn', 'yue', 'ja', 'ja-JP']) {
    const tree = renderMigakuEnhancedTokens(enhanced, { document, lang });
    assert.ok(descendants(tree).some((node) => node.classes.has('migaku-reading')), `${lang} should show its Migaku reading`);
  }
});

test('suppresses readings and reading metadata for French and other languages', () => {
  for (const lang of ['fr', 'en', 'de', 'und', '']) {
    const tree = renderMigakuEnhancedTokens(enhanced, { document, lang });
    const nodes = descendants(tree);
    const token = nodes.find((node) => node.classes.has('migaku-token'));
    assert.ok(token, `${lang || 'empty'} retains the parsed token`);
    assert.ok(!nodes.some((node) => node.classes.has('migaku-reading')), `${lang || 'empty'} must not show IPA/readings`);
    assert.ok(!token.attributes.has('data-mgk-term-reading'));
    assert.ok(!token.attributes.has('data-mgk-surface-reading'));
    assert.equal(token.attributes.get('data-mgk-known-status'), 'UNKNOWN');
  }
});

test('keeps Migaku’s unknown-status pseudo-element anchor in the rendered token', () => {
  const tree = renderMigakuEnhancedTokens(enhanced, { document, lang: 'fr' });
  const nodes = descendants(tree);
  const token = nodes.find((node) => node.classes.has('migaku-token'));
  const content = nodes.find((node) => node.classes.has('-mgk-content'));
  assert.equal(token.attributes.get('data-mgk-known-status'), 'UNKNOWN');
  assert.ok(content, 'Migaku styles the unknown underline on .-mgk-content::after');
});

test('preserves Migaku term gender metadata used by its native gender colors', () => {
  const tree = renderMigakuEnhancedTokens([{
    tokenData: { surface: 'Lupin', terms: [{ term: 'lupin', gender: 'm' }] },
    wordInfo: { knownStatus: 'UNKNOWN' },
  }], { document, lang: 'fr' });
  const token = descendants(tree).find((node) => node.classes.has('migaku-token'));
  assert.equal(token.attributes.get('data-mgk-gender'), 'm');
});

test('preserves Migaku Japanese pitch and Mandarin/Cantonese tone metadata', () => {
  const japanese = renderMigakuEnhancedTokens([{
    tokenData: { surface: '橋', terms: [{ term: '橋', reading: 'はし', surfaceReading: 'はし', pitches: ['2h'] }] },
    wordInfo: { knownStatus: 'UNKNOWN' },
  }], { document, lang: 'ja' });
  const jaToken = descendants(japanese).find((node) => node.classes.has('migaku-token'));
  assert.equal(jaToken.attributes.get('data-mgk-pitch'), 'h');

  for (const [lang, toneAttribute, reading] of [
    ['cmn', 'data-mgk-mandarin-tone', 'ni3 hao3'],
    ['yue', 'data-mgk-cantonese-tone', 'nei5 hou2'],
  ]) {
    const tree = renderMigakuEnhancedTokens([{
      tokenData: { surface: '你好', terms: [{ term: '你好', reading, surfaceReading: reading }] },
      wordInfo: { knownStatus: 'UNKNOWN' },
    }], { document, lang });
    const toneNodes = descendants(tree).filter((node) => node.attributes.has(toneAttribute));
    assert.equal(toneNodes.length, 2, `${lang} tone tags should come from Migaku readings`);
  }
});
