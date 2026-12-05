import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMigakuEnhancedTokens } from '../extension/migaku-token-renderer.js';

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.attributes = new Map();
    this.classes = new Set();
    this.children = [];
    this.classList = { add: (...values) => values.forEach((value) => this.classes.add(value)) };
    this._textContent = '';
  }

  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  append(...nodes) { this.children.push(...nodes); }
  set textContent(value) { this._textContent = value; }
  get textContent() { return this._textContent + this.children.map((child) => child.textContent).join(''); }
}

const fakeDocument = { createElement: (tagName) => new FakeElement(tagName) };

test('maps Migaku Japanese pitch metadata without deriving pitch', () => {
  const result = renderMigakuEnhancedTokens([{
    tokenData: { surface: '猫猫', terms: [{ term: '猫猫', reading: 'mao1 mao1', surfaceReading: 'マオマオ', pitches: ['n3'] }] },
    wordInfo: { knownStatus: 'UNKNOWN', hasCard: false },
  }], { document: fakeDocument, lang: 'ja' });
  assert.equal(result.children[0].getAttribute('data-mgk-pitch'), 'n');
  assert.equal(result.textContent, '(マオマオ)猫猫\u200b');
});

test('keeps Migaku Japanese pitch metadata for regional language tags', () => {
  const result = renderMigakuEnhancedTokens([{
    tokenData: { surface: '猫', terms: [{ term: '猫', pitches: ['a2'] }] },
    wordInfo: { knownStatus: 'UNKNOWN' },
  }], { document: fakeDocument, lang: 'ja-JP' });
  assert.equal(result.children[0].getAttribute('data-mgk-pitch'), 'a');
});

test('maps Migaku Mandarin numbered readings to tone attrs only when character counts align', () => {
  const result = renderMigakuEnhancedTokens([{
    tokenData: { surface: '你可能会', terms: [{ term: '你可能会', reading: 'ni3 ke3 neng2 hui4', surfaceReading: 'nǐ kě néng huì' }] },
    wordInfo: { knownStatus: 'UNKNOWN' },
  }], { document: fakeDocument, lang: 'zh' });
  const surface = result.children[0].children[0].children.at(-1).children[0];
  assert.ok(result.children[0].children[0].classes.has('migaku-ruby'));
  assert.ok(result.children[0].children[0].children.at(-1).classes.has('-mgk-content'));
  assert.ok(!result.children[0].children[0].classes.has('-mgk-content'), 'one Migaku content wrapper prevents duplicate underlines');
  assert.deepEqual(surface.children.map((char) => char.getAttribute('data-mgk-mandarin-tone')), ['3', '3', '2', '4']);
  assert.equal(result.textContent, '(nǐ kě néng huì)你可能会\u200b');

  const ambiguous = renderMigakuEnhancedTokens([{
    tokenData: { surface: '重庆', terms: [{ term: '重庆', reading: 'chong2 qing4 bei3' }] },
    wordInfo: { knownStatus: 'UNKNOWN' },
  }], { document: fakeDocument, lang: 'zh' });
  assert.equal(ambiguous.children[0].children[0].children.at(-1).children[0].children.length, 0);
  assert.equal(ambiguous.textContent, '(chong2 qing4 bei3)重庆\u200b');
});

test('maps Migaku Mandarin tones for region-tagged Chinese without deriving readings', () => {
  const result = renderMigakuEnhancedTokens([{
    tokenData: { surface: '你好', terms: [{ term: '你好', reading: 'ni3 hao3' }] },
    wordInfo: { knownStatus: 'UNKNOWN' },
  }], { document: fakeDocument, lang: 'zh-CN' });
  const surface = result.children[0].children[0].children.at(-1).children[0];
  assert.deepEqual(surface.children.map((char) => char.getAttribute('data-mgk-mandarin-tone')), ['3', '3']);
});

test('does not invent tokenization, status, frequency, or recommendation metadata', () => {
  const result = renderMigakuEnhancedTokens([
    { tokenData: { surface: '你好', terms: [] } },
    { tokenData: { surface: '。', terms: [] } },
  ], { document: fakeDocument, lang: 'fr' });

  assert.equal(result.children.length, 2);
  for (const token of result.children) {
    assert.equal(token.getAttribute('data-mgk-known-status'), null);
    assert.equal(token.getAttribute('data-mgk-freq'), null);
    assert.ok(!token.classes.has('-mgk-recommended'));
    assert.equal(token.children[0].children.length, 1);
    assert.equal(token.children[0].children[0].textContent, token.textContent);
  }
});

test('preserves Migaku recommendation for one high-frequency unknown token', () => {
  const result = renderMigakuEnhancedTokens([{
    tokenData: { surface: '崇拜', terms: [{ term: '崇拜', reading: 'chóng bài' }] },
    wordInfo: { knownStatus: 'UNKNOWN', hasCard: false },
    frequency: 12,
    force: { recommended: true },
  }], { document: fakeDocument, lang: 'fr' });

  assert.equal(result.children.length, 1);
  assert.equal(result.children[0].getAttribute('data-mgk-known-status'), 'UNKNOWN');
  assert.equal(result.children[0].getAttribute('data-mgk-freq'), '12');
  assert.ok(result.children[0].classes.has('-mgk-recommended'));
});

test('ignores invalid/empty token records and requires a DOM document', () => {
  const result = renderMigakuEnhancedTokens([null, {}, { tokenData: { surface: '' } }], { document: fakeDocument });
  assert.equal(result.children.length, 0);
  assert.throws(() => renderMigakuEnhancedTokens([]), /DOM document is required/);
});

