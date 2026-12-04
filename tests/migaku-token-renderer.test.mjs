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

test('renders Migaku token data as sentence, token and ruby/readings DOM', () => {
  const result = renderMigakuEnhancedTokens([{
    tokenData: {
      surface: '崇拜',
      terms: [{ term: '崇拜', reading: 'chong2 bai4', surfaceReading: 'chóng bài', pos: 'v.' }],
    },
    wordInfo: { knownStatus: 'UNKNOWN', secondary: 'example', tracked: true, hasCard: true },
    frequency: 1200,
    force: { recommended: true },
  }], { document: fakeDocument, lang: 'zh' });

  assert.deepEqual([...result.classes], ['migaku-sentence-group', 'migaku-sentence', 'notranslate']);
  const token = result.children[0];
  assert.equal(token.tagName, 'span');
  assert.ok(token.classes.has('migaku-token'));
  assert.ok(token.classes.has('-mgk-has-card'));
  assert.ok(token.classes.has('-mgk-recommended'));
  assert.equal(token.getAttribute('data-mgk-known-status'), 'UNKNOWN');
  assert.equal(token.getAttribute('data-mgk-term'), '崇拜');
  assert.equal(token.getAttribute('data-mgk-term-reading'), 'chong2 bai4');
  assert.equal(token.getAttribute('data-mgk-surface-reading'), 'chóng bài');
  assert.equal(token.getAttribute('data-mgk-freq'), '1200');
  const ruby = token.children[0];
  assert.ok(ruby.classes.has('migaku-ruby'));
  assert.ok(ruby.classes.has('-mgk-cn-ruby'));
  assert.equal(ruby.children[0].children[1].textContent, 'chóng bài');
  assert.equal(ruby.children[1].textContent, '崇拜');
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
  }], { document: fakeDocument, lang: 'zh' });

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

