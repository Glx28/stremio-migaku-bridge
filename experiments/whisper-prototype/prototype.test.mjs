import test from 'node:test';
import assert from 'node:assert/strict';
import { requestMigakuChineseSrt } from './adapter.js';
import { createMockMigakuSender } from './mock-sender.js';
import { parseSubtitleCues } from '../../extension/stremio-subtitles.js';

const fixtureSrt = '1\n00:00:00,000 --> 00:00:01,250\n你好，世界。\n';

test('hands a Chinese audio Blob to an injected Migaku sender and releases its Blob URL', async () => {
  const audioBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mp4' });
  let activeUrl = '';
  let revoked = '';
  const { send, requests } = createMockMigakuSender({
    readBlobUrl: async (url) => {
      assert.equal(url, activeUrl);
      return audioBlob;
    },
    responseSrt: fixtureSrt,
  });
  const output = await requestMigakuChineseSrt({
    audioBlob,
    sender: send,
    createObjectURL: (blob) => {
      assert.equal(blob, audioBlob);
      activeUrl = 'blob:stremio-test/temporary-audio';
      return activeUrl;
    },
    revokeObjectURL: (url) => { revoked = url; activeUrl = ''; },
  });

  assert.deepEqual(requests.map(({ operation, language }) => ({ operation, language })), [
    { operation: 'generate-subtitles', language: 'zh' },
  ]);
  assert.equal(revoked, 'blob:stremio-test/temporary-audio');
  assert.equal(activeUrl, '');
  assert.deepEqual(parseSubtitleCues({ text: output, extension: 'srt' }), [
    { start: 0, end: 1250, text: '你好，世界。' },
  ]);
});

test('releases the temporary Blob URL when Migaku rejects the generation request', async () => {
  let revoked = false;
  await assert.rejects(requestMigakuChineseSrt({
    audioBlob: new Blob([new Uint8Array([1])]),
    sender: async () => { throw new Error('mock generation failed'); },
    createObjectURL: () => 'blob:stremio-test/failure',
    revokeObjectURL: () => { revoked = true; },
  }), /mock generation failed/);
  assert.equal(revoked, true);
});

test('rejects empty audio and missing Migaku sender before creating a Blob URL', async () => {
  let created = false;
  const options = {
    sender: async () => fixtureSrt,
    createObjectURL: () => { created = true; return 'blob:test'; },
    revokeObjectURL: () => {},
  };
  await assert.rejects(requestMigakuChineseSrt({ audioBlob: new Blob([]), ...options }), /non-empty captured audio Blob/);
  await assert.rejects(requestMigakuChineseSrt({ audioBlob: new Blob(['audio']), ...options, sender: null }), /authorized Migaku sender/);
  assert.equal(created, false);
});
