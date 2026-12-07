import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCuePanel, mainFrameInjectionResult, mountAndVerifyCuePanel } from '../extension/page-panel-mount.js';

test('reads the top-level page result when Chrome also reports child frames', () => {
  assert.deepEqual(mainFrameInjectionResult([
    { frameId: 2 },
    { frameId: 0, result: { ok: true, cueCount: 37 } },
  ]), { ok: true, cueCount: 37 });
  assert.equal(mainFrameInjectionResult([]), undefined);
});

test('does not treat a child-frame result as top-level panel status', () => {
  assert.equal(mainFrameInjectionResult([
    { frameId: 2, result: { ok: true, cueCount: 37 } },
  ]), undefined);
});

test('inspects mounted cue browser rows and identifies a missing panel', () => {
  const previousDocument = globalThis.document;
  try {
    globalThis.document = {
      getElementById: () => ({ querySelectorAll: () => ({ length: 3 }) }),
    };
    assert.deepEqual(inspectCuePanel('crunchyroll'), { ok: true, cueCount: 3 });
    globalThis.document = { getElementById: () => null };
    assert.deepEqual(inspectCuePanel('stremio'), {
      ok: false,
      reason: 'The subtitle browser was not inserted into Stremio.',
    });
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('rechecks a transient empty page-injection result before remounting', async () => {
  const mount = () => {};
  const calls = [];
  const inspections = [undefined, { ok: true, cueCount: 37 }];
  const result = await mountAndVerifyCuePanel({
    evaluate: async (fn) => {
      calls.push(fn);
      return fn === mount ? { ok: true } : inspections.shift();
    },
    mount,
    config: { platform: 'stremio' },
    wait: async () => {},
  });
  assert.deepEqual(result, { ok: true, cueCount: 37 });
  assert.equal(calls.filter((fn) => fn === mount).length, 1);
});

test('remounts once when Stremio returns no status from both page inspections', async () => {
  const mount = () => {};
  let mountCount = 0;
  const inspections = [undefined, undefined, { ok: true, cueCount: 37 }];
  const result = await mountAndVerifyCuePanel({
    evaluate: async (fn) => {
      if (fn === mount) { mountCount++; return undefined; }
      return inspections.shift();
    },
    mount,
    config: { platform: 'stremio' },
    wait: async () => {},
  });
  assert.deepEqual(result, { ok: true, cueCount: 37 });
  assert.equal(mountCount, 2);
});

test('checks once more after remount settles', async () => {
  const mount = () => {};
  let mountCount = 0;
  let inspections = 0;
  let waits = 0;
  const result = await mountAndVerifyCuePanel({
    evaluate: async (fn) => {
      if (fn === mount) { mountCount++; return { ok: true }; }
      inspections++;
      return inspections === 4 ? { ok: true, cueCount: 550 } : { ok: false };
    },
    mount,
    config: { platform: 'stremio' },
    wait: async () => { waits++; },
  });
  assert.deepEqual(result, { ok: true, cueCount: 550 });
  assert.equal(mountCount, 2);
  assert.equal(waits, 2);
});

test('returns an actionable status after the bounded retry is exhausted', async () => {
  const mount = () => {};
  const result = await mountAndVerifyCuePanel({
    evaluate: async () => undefined,
    mount,
    config: { platform: 'stremio' },
    wait: async () => {},
  });
  assert.deepEqual(result, {
    ok: false,
    reason: 'Stremio returned no page-injection status after a retry. Keep the Stremio video open, then load the selected subtitles again.',
  });
});

test('uses the active video platform in its exhausted-retry message', async () => {
  const result = await mountAndVerifyCuePanel({
    evaluate: async () => undefined,
    mount: () => {},
    config: { platform: 'crunchyroll' },
    wait: async () => {},
  });
  assert.match(result.reason, /^Crunchyroll returned no page-injection status/);
  assert.match(result.reason, /Keep the Crunchyroll video open/);
});

test('preserves a concrete mount failure after all retries', async () => {
  const mount = () => {};
  const result = await mountAndVerifyCuePanel({
    evaluate: async (fn) => fn === mount
      ? { ok: false, reason: 'No Stremio video is ready.' }
      : { ok: false, reason: 'The subtitle browser was not inserted into Stremio.' },
    mount,
    config: { platform: 'stremio' },
    wait: async () => {},
  });
  assert.deepEqual(result, { ok: false, reason: 'No Stremio video is ready.' });
});
