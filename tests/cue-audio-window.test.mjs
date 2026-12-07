import test from 'node:test';
import assert from 'node:assert/strict';
import { cueAudioCaptureWallBudget, cueAudioWindow, hasCompleteCueAudio } from '../extension/cue-audio-window.js';

test('captures audio lead-in and tail around the exact subtitle cue', () => {
  assert.deepEqual(cueAudioWindow(12_000, 14_000), { startMs: 8_000, endMs: 22_000 });
});

test('keeps cue start at media zero and trims padding before shortening the cue', () => {
  assert.deepEqual(cueAudioWindow(1_000, 3_000), { startMs: 0, endMs: 11_000 });
  const long = cueAudioWindow(100_000, 185_000);
  assert.deepEqual(long, { startMs: 96_000, endMs: 186_000 });
  assert.ok(long.startMs <= 100_000 && long.endMs >= 185_000);
});

test('trims tail at known media duration without clipping the cue', () => {
  assert.deepEqual(cueAudioWindow(12_000, 14_000, 16_000), { startMs: 8_000, endMs: 16_000 });
});

test('accepts audio only when the entire subtitle cue is present', () => {
  assert.equal(hasCompleteCueAudio({ durationMs: 6_000, captureStartMs: 8_000, cueEndMs: 14_000 }), true);
  assert.equal(hasCompleteCueAudio({ durationMs: 5_700, captureStartMs: 8_000, cueEndMs: 14_000 }), false);
});

test('budgets full-cue recording for playback speed and temporary stalls', () => {
  assert.deepEqual(cueAudioCaptureWallBudget(8_000, 22_000, 1), {
    initialMs: 24_000,
    hardLimitMs: 134_000,
  });
  assert.deepEqual(cueAudioCaptureWallBudget(8_000, 22_000, 0.5), {
    initialMs: 38_000,
    hardLimitMs: 148_000,
  });
  assert.deepEqual(cueAudioCaptureWallBudget(0, 90_000, 0.25), {
    initialMs: 370_000,
    hardLimitMs: 480_000,
  });
  assert.deepEqual(cueAudioCaptureWallBudget(0, 90_000, 0.05), {
    initialMs: 1_200_000,
    hardLimitMs: 1_200_000,
  });
});
