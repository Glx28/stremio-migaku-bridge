import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseMigakuAudioFormat, migakuAudioExtension, migakuAudioMimeType } from '../extension/migaku-audio-format.js';

test('prefers Chromium WebM/Opus when its actual encoder is available', () => {
  const supported = new Set(['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/ogg;codecs=opus']);
  assert.deepEqual(chooseMigakuAudioFormat((type) => supported.has(type)), {
    mimeType: 'audio/webm;codecs=opus', extension: 'webm',
  });
});

test('falls back to AAC when WebM is unavailable', () => {
  assert.deepEqual(chooseMigakuAudioFormat((type) => type === 'audio/mp4;codecs=mp4a.40.2'), {
    mimeType: 'audio/mp4;codecs=mp4a.40.2', extension: 'm4a',
  });
});

test('uses Ogg/Opus when Chromium reports only Ogg support', () => {
  assert.deepEqual(chooseMigakuAudioFormat((type) => type === 'audio/ogg;codecs=opus'), {
    mimeType: 'audio/ogg;codecs=opus', extension: 'ogg',
  });
});

test('refuses audio formats unsupported by Migaku', () => {
  assert.equal(chooseMigakuAudioFormat((type) => type.startsWith('audio/amr')), null);
  assert.equal(migakuAudioExtension('audio/amr'), '');
});

test('maps Migaku audio extensions to their audio MIME types', () => {
  assert.equal(migakuAudioExtension('audio/webm;codecs=opus'), 'webm');
  assert.equal(migakuAudioExtension('audio/mp4;codecs=mp4a.40.2'), 'm4a');
  assert.equal(migakuAudioExtension('audio/ogg;codecs=opus'), 'ogg');
  assert.equal(migakuAudioMimeType('m4a'), 'audio/mp4');
  assert.equal(migakuAudioMimeType('ogg'), 'audio/ogg');
  assert.equal(migakuAudioMimeType('webm'), 'audio/webm');
});
