import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCondensedAudioPlan } from './plan.mjs';
import { renderCondensedAudioWav } from './render-wav.mjs';

test('plans only cues explicitly marked eligible by Migaku and merges adjacent intervals', () => {
  const plan = buildCondensedAudioPlan([
    { id: 'b', text: 'second', startMs: 1_200, endMs: 2_000, eligible: true },
    { id: 'ignored', text: 'unclassified', startMs: 2_500, endMs: 2_800 },
    { id: 'a', text: 'first', startMs: 0, endMs: 1_000, eligible: true },
    { id: 'c', text: 'distant', startMs: 6_000, endMs: 7_000, eligible: true },
  ]);
  assert.deepEqual(plan, [
    { startMs: 0, endMs: 2_200, cueIds: ['a', 'b'] },
    { startMs: 5_800, endMs: 7_200, cueIds: ['c'] },
  ]);
});

test('clamps intervals to source bounds and ignores invalid/unselected cues', () => {
  const plan = buildCondensedAudioPlan([
    { id: 'a', text: 'edge', startMs: 100, endMs: 400, eligible: true },
    { id: 'bad', text: 'bad', startMs: -1, endMs: 100, eligible: true },
    { id: 'b', text: 'end', startMs: 9_800, endMs: 10_000, eligible: true },
  ], { durationMs: 10_000, paddingBeforeMs: 500, paddingAfterMs: 500 });
  assert.deepEqual(plan, [
    { startMs: 0, endMs: 900, cueIds: ['a'] },
    { startMs: 9_300, endMs: 10_000, cueIds: ['b'] },
  ]);
});

test('renders chosen source frames as an in-memory stereo PCM WAV', async () => {
  const source = {
    sampleRate: 1_000,
    numberOfChannels: 2,
    length: 4_000,
    getChannelData: (channel) => Float32Array.from({ length: 4_000 }, (_, index) => (channel + 1) * index / 4_000),
  };
  const blob = renderCondensedAudioWav(source, [{ startMs: 1_000, endMs: 1_500 }, { startMs: 2_000, endMs: 2_500 }]);
  assert.equal(blob.type, 'audio/wav');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'RIFF');
  assert.equal(new TextDecoder().decode(bytes.slice(8, 12)), 'WAVE');
  assert.equal(new DataView(bytes.buffer).getUint32(40, true), 4_000);
  assert.equal(bytes.length, 44 + 4_000);
});

test('rejects empty, malformed, or out-of-range audio intervals', () => {
  assert.throws(() => buildCondensedAudioPlan(null), /must be an array/);
  const audio = { sampleRate: 1_000, numberOfChannels: 1, length: 1_000, getChannelData: () => new Float32Array(1_000) };
  assert.throws(() => renderCondensedAudioWav(audio, []), /At least one/);
  assert.throws(() => renderCondensedAudioWav(audio, [{ startMs: 1_500, endMs: 2_000 }]), /outside/);
});
