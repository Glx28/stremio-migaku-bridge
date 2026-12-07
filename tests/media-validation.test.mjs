import test from 'node:test';
import assert from 'node:assert/strict';
import { audioCodecLabel, hasAudibleAudioSignal, measureAudioSignal, readAndDecodeAudioBlob, withTimeout } from '../extension/media-validation.js';

function audioBuffer(channels) {
  return {
    numberOfChannels: channels.length,
    getChannelData: (channel) => channels[channel],
  };
}

test('rejects a silent Stremio capture', () => {
  const signal = measureAudioSignal(audioBuffer([new Float32Array(128), new Float32Array(128)]));
  assert.deepEqual(signal, { rms: 0, peak: 0 });
  assert.equal(hasAudibleAudioSignal(signal), false);
});

test('accepts captured dialogue with a measurable waveform', () => {
  const signal = measureAudioSignal(audioBuffer([
    new Float32Array([0.01, -0.02, 0.03]),
    new Float32Array([0.02, -0.01, 0.04]),
  ]));
  assert.ok(signal.rms > 0.01);
  assert.ok(Math.abs(signal.peak - 0.04) < 1e-6);
  assert.equal(hasAudibleAudioSignal(signal), true);
});

test('reads captured audio Blob once and preserves the bytes while decoding a copy', async () => {
  const source = Uint8Array.from([1, 2, 3, 4]);
  let reads = 0;
  let decodeInput;
  const result = await readAndDecodeAudioBlob({
    async arrayBuffer() {
      reads += 1;
      return source.buffer.slice(0);
    },
  }, async (buffer) => {
    decodeInput = buffer;
    return audioBuffer([new Float32Array([0.1, -0.1])]);
  });
  assert.equal(reads, 1);
  assert.notEqual(decodeInput, result.bytes.buffer);
  assert.deepEqual([...result.bytes], [1, 2, 3, 4]);
  assert.equal(hasAudibleAudioSignal(measureAudioSignal(result.decoded)), true);
});

test('labels unsupported audio codecs in capture errors', () => {
  assert.equal(audioCodecLabel('ac3'), 'AC-3');
  assert.equal(audioCodecLabel('ec-3'), 'E-AC-3');
  assert.equal(audioCodecLabel('mp4a.40.2'), 'MP4A402');
  assert.equal(audioCodecLabel(''), 'unknown-codec');
});

test('bounds a stalled capture operation and preserves its specific error', async () => {
  await assert.rejects(
    withTimeout(new Promise(() => {}), 5, () => Object.assign(new Error('capture timed out'), { code: 'TAB_AUDIO_STOP_TIMEOUT' })),
    (error) => error.code === 'TAB_AUDIO_STOP_TIMEOUT' && error.message === 'capture timed out',
  );
});

test('clears the capture timeout after a successful operation', async () => {
  assert.equal(await withTimeout(Promise.resolve('captured'), 100, () => new Error('late timeout')), 'captured');
});
