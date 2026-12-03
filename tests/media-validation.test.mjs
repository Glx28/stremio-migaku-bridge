import test from 'node:test';
import assert from 'node:assert/strict';
import { audioCodecLabel, hasAudibleAudioSignal, measureAudioSignal } from '../extension/media-validation.js';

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

test('labels unsupported audio codecs in capture errors', () => {
  assert.equal(audioCodecLabel('ac3'), 'AC-3');
  assert.equal(audioCodecLabel('ec-3'), 'E-AC-3');
  assert.equal(audioCodecLabel('mp4a.40.2'), 'MP4A402');
  assert.equal(audioCodecLabel(''), 'unknown-codec');
});
