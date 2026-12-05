import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', 'extension/content-bridge.js',
), 'utf8');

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
    dispatchEvent(event) {
      if (event.type === 'stremio-addon-bridge:capture-result') results.push(JSON.parse(event.detail));
      for (const listener of listeners.get(event.type) || []) listener(event);
    },
  };
  class CustomEvent {
    constructor(type, options) { this.type = type; this.detail = options?.detail; }
  }
  const context = {
    document,
    location: { hostname: 'example.test', pathname: '/' },
    setInterval: () => 1,
    clearInterval: () => {},
    CustomEvent,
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

test('removes all stale Crunchyroll panels after an SPA episode change', () => {
  const panels = [];
  const timers = new Map();
  let nextTimer = 0;
  const document = {
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll(selector) { return selector === '#stremio-migaku-cue-browser' ? panels : []; },
  };
  const makePanel = (path) => {
    const panel = {
      dataset: { smbSourcePagePath: path },
      removed: false,
      cleanupCalls: 0,
      __stremioCleanup() { this.cleanupCalls += 1; },
      closest() { return null; },
      remove() { this.removed = true; panels.splice(panels.indexOf(this), 1); },
    };
    panels.push(panel);
    return panel;
  };
  const staleA = makePanel('/watch/old');
  const staleB = makePanel('/watch/old');
  const location = { hostname: 'www.crunchyroll.com', pathname: '/watch/old' };
  const context = {
    document, location,
    setInterval(callback) { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearInterval(id) { timers.delete(id); },
    CustomEvent: class CustomEvent {},
  };

  vm.runInNewContext(source, context);
  location.pathname = '/watch/new';
  const current = makePanel('/watch/new');
  [...timers.values()][0]();

  assert.deepEqual(panels, [current]);
  assert.equal(staleA.cleanupCalls, 1);
  assert.equal(staleB.cleanupCalls, 1);
  assert.equal(current.removed, false);
});
