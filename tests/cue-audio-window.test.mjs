import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUE_AUDIO_POST_ROLL_MS,
  CUE_AUDIO_PRE_ROLL_MS,
  CUE_AUDIO_DURATION_TOLERANCE_MS,
  CUE_CAPTURE_INITIAL_GRACE_MS,
  CUE_CAPTURE_STALL_ALLOWANCE_MS,
  MAX_CUE_AUDIO_MS,
  MAX_CUE_CAPTURE_WALL_MS,
  cueAudioCaptureWallBudget,
  cueAudioWindow,
  hasCompleteCueAudio,
} from '../extension/cue-audio-window.js';

test('generously pads cue audio on both sides while retaining the exact cue interval', () => {
  const window = cueAudioWindow(10_000, 12_000);
  assert.deepEqual(window, {
    startMs: 10_000 - CUE_AUDIO_PRE_ROLL_MS,
    endMs: 12_000 + CUE_AUDIO_POST_ROLL_MS,
  });
  assert.ok(window.startMs <= 10_000);
  assert.ok(window.endMs >= 12_000);
});

test('keeps the selected cue fully inside the recorded audio duration', () => {
  assert.equal(CUE_AUDIO_PRE_ROLL_MS, 4_000);
  assert.equal(CUE_AUDIO_POST_ROLL_MS, 8_000);
  assert.equal(MAX_CUE_AUDIO_MS, 90_000);
  assert.equal(hasCompleteCueAudio({
    durationMs: 3_000 - CUE_AUDIO_DURATION_TOLERANCE_MS,
    captureStartMs: 9_000,
    cueEndMs: 12_000,
  }), true);
  assert.equal(hasCompleteCueAudio({
    durationMs: 2_000,
    captureStartMs: 9_000,
    cueEndMs: 12_000,
  }), false);
  assert.equal(hasCompleteCueAudio({
    durationMs: 1_600,
    captureStartMs: 9_000,
    cueEndMs: 12_000,
    playbackRate: 2,
  }), true);
});

test('clamps padding at known media boundaries and ignores metadata shorter than the cue', () => {
  assert.deepEqual(cueAudioWindow(120, 900, 1_000), { startMs: 0, endMs: 1_000 });
  assert.deepEqual(cueAudioWindow(1_100, 1_200, 1_000), { startMs: 0, endMs: 9_200 });
});

test('keeps the expanded padding when available and gives the exact cue priority at the size cap', () => {
  assert.deepEqual(cueAudioWindow(20_000, 22_000), {
    startMs: 16_000,
    endMs: 30_000,
  });
  const atCap = cueAudioWindow(1_000, 89_000);
  assert.equal(atCap.endMs - atCap.startMs, MAX_CUE_AUDIO_MS);
  assert.ok(atCap.startMs <= 1_000);
  assert.ok(atCap.endMs >= 89_000);
});

test('keeps padded windows within the maximum while retaining the complete cue', () => {
  const startMs = 1_000;
  const endMs = startMs + MAX_CUE_AUDIO_MS;
  const window = cueAudioWindow(startMs, endMs);
  assert.equal(window.endMs - window.startMs, MAX_CUE_AUDIO_MS);
  assert.ok(window.startMs <= startMs);
  assert.ok(window.endMs >= endMs);
  assert.throws(() => cueAudioWindow(startMs, endMs + 1), /invalid timing/);
});

test('sets a playback-rate-aware timeout with bounded buffering allowance', () => {
  const normalRate = cueAudioCaptureWallBudget(0, 42_500, 1);
  assert.deepEqual(normalRate, {
    initialMs: 42_500 + CUE_CAPTURE_INITIAL_GRACE_MS,
    hardLimitMs: 42_500 + CUE_CAPTURE_STALL_ALLOWANCE_MS,
  });
  const halfRate = cueAudioCaptureWallBudget(10_000, 52_500, 0.5);
  assert.equal(halfRate.initialMs, 85_000 + CUE_CAPTURE_INITIAL_GRACE_MS);
  assert.equal(halfRate.hardLimitMs, 85_000 + CUE_CAPTURE_STALL_ALLOWANCE_MS);
  const verySlow = cueAudioCaptureWallBudget(0, MAX_CUE_AUDIO_MS, 0.01);
  assert.equal(verySlow.initialMs, MAX_CUE_CAPTURE_WALL_MS);
  assert.equal(verySlow.hardLimitMs, MAX_CUE_CAPTURE_WALL_MS);
  assert.throws(() => cueAudioCaptureWallBudget(100, 100, 1), /invalid capture timing/);
});

