import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', 'extension/content-bridge.js',
), 'utf8');

test('suppresses Migaku wrappers applied to app UI while preserving bridge subtitle targets', () => {
  assert.match(source, /const migakuGroupSelector = '\.migaku-sentence-group,\.migaku-sentence'/);
  assert.match(source, /const bridgeSubtitleSelector = '\.smb-target,\.smb-overlay-target,#MigakuShadowDom'/);
});

test('reinjecting the capture bridge replaces its listener without redeclaration or stale sends', async () => {
  const listeners = new Map();
  const sent = [];
  const results = [];
  const document = {
    addEventListener(type, listener) {
      const current = listeners.get(type) || new Set();
      current.add(listener);
      listeners.set(type, current);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    querySelectorAll() { return []; },
    dispatchEvent(event) {
      if (event.type === 'stremio-addon-bridge:capture-result') results.push(JSON.parse(event.detail));
      for (const listener of listeners.get(event.type) || []) listener(event);
    },
  };
  class CustomEvent {
    constructor(type, options) { this.type = type; this.detail = options?.detail; }
  }
  class MutationObserver { observe() {} }
  const context = {
    document,
    CustomEvent,
    MutationObserver,
    chrome: { runtime: { id: 'test', sendMessage: async (message) => {
      sent.push(message);
      return { requestId: message.requestId, ok: true };
    } } },
  };

  vm.runInNewContext(source, context);
  const staleSendMessage = context.chrome.runtime.sendMessage;
  context.chrome = { runtime: { id: 'test', sendMessage: async (message) => {
    sent.push({ ...message, freshContext: true });
    return { requestId: message.requestId, ok: true };
  } } };
  vm.runInNewContext(source, context);

  assert.equal(listeners.get('stremio-addon-bridge:capture')?.size, 1);
  assert.notEqual(context.chrome.runtime.sendMessage, staleSendMessage);
  const requestId = '6d4ab111-1d3f-4c61-93bf-9f85c658738a';
  document.dispatchEvent(new CustomEvent('stremio-addon-bridge:capture', {
    detail: JSON.stringify({ requestId, startMs: 1, endMs: 2, cueText: 'Bonjour.' }),
  }));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].freshContext, true);
  assert.deepEqual(results, [{ requestId, ok: true }]);
});
