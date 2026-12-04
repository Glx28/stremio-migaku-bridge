import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMigakuCueBatch } from '../extension/migaku-parser-queue.js';

test('batches adjacent cues by language in order and maps results to original requests', async () => {
  const requests = [
    { id: 'a', language: 'zh', sentence: '你好。' },
    { id: 'b', language: 'zh', sentence: '再见。' },
    { id: 'c', language: 'fr', sentence: 'Bonjour.' },
    { id: 'd', language: 'zh', sentence: '谢谢。' },
  ];
  const calls = [];
  const results = await parseMigakuCueBatch(requests, async (payload) => {
    calls.push(payload);
    return payload.texts.map((text) => [{ tokenData: { surface: text } }]);
  }, { batchSize: 3 });

  assert.deepEqual(calls.map(({ lang, texts }) => [lang, texts]), [
    ['zh', ['你好。', '再见。']],
    ['fr', ['Bonjour.']],
    ['zh', ['谢谢。']],
  ]);
  assert.deepEqual(results.map((result) => result.request.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(results.map((result) => result.tokens[0].tokenData.surface), ['你好。', '再见。', 'Bonjour.', '谢谢。']);
});

test('splits large same-language queues into bounded batches', async () => {
  const requests = Array.from({ length: 5 }, (_, index) => ({ language: 'ja', sentence: `cue-${index}` }));
  const sizes = [];
  const results = await parseMigakuCueBatch(requests, async ({ texts }) => {
    sizes.push(texts.length);
    return texts.map((text) => [{ text }]);
  }, { batchSize: 2 });

  assert.deepEqual(sizes, [2, 2, 1]);
  assert.equal(results.length, 5);
  assert.ok(results.every((result) => !result.error));
});

test('isolates failures by retrying a failed or misaligned batch cue by cue', async () => {
  const requests = ['good-a', 'bad', 'good-b'].map((sentence) => ({ language: 'zh', sentence }));
  const calls = [];
  const results = await parseMigakuCueBatch(requests, async ({ texts }) => {
    calls.push([...texts]);
    if (texts.length > 1) throw new Error('batch transport failed');
    if (texts[0] === 'bad') throw new Error('one cue failed');
    return [[{ tokenData: { surface: texts[0] } }]];
  }, { batchSize: 3 });

  assert.deepEqual(calls, [['good-a', 'bad', 'good-b'], ['good-a'], ['bad'], ['good-b']]);
  assert.equal(results[0].tokens[0].tokenData.surface, 'good-a');
  assert.match(results[1].error.message, /one cue failed/);
  assert.equal(results[2].tokens[0].tokenData.surface, 'good-b');
});

test('isolates invalid aligned entries without discarding valid neighbors', async () => {
  const requests = ['a', 'b', 'c'].map((sentence) => ({ language: 'fr', sentence }));
  const results = await parseMigakuCueBatch(requests, async ({ texts }) => [
    [{ tokenData: { surface: texts[0] } }],
    null,
    [{ tokenData: { surface: texts[2] } }],
  ]);
  assert.ok(results[0].tokens);
  assert.match(results[1].error.message, /invalid subtitle parse/);
  assert.ok(results[2].tokens);
});

test('returns per-cue errors for missing language or sentence and validates call arguments', async () => {
  const bad = [{ sentence: 'hi' }, { language: 'ja', sentence: '   ' }];
  const results = await parseMigakuCueBatch(bad, async () => assert.fail('invalid cues must not call Migaku'));
  assert.equal(results.length, 2);
  assert.ok(results.every(({ error }) => /requires a Migaku language and sentence/.test(error.message)));
  await assert.rejects(parseMigakuCueBatch({}, async () => []), /must be an array/);
  await assert.rejects(parseMigakuCueBatch([], null), /request function is required/);
});
