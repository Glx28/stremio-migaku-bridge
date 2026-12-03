import test from 'node:test';
import assert from 'node:assert/strict';
import { isReusableTabAudioCapture, selectCaptureMode, shouldUseSourceAudioFallback } from '../extension/capture-state.js';

test('reuses only a live tab capture bound to the requested tab and running audio context', () => {
  const healthy = {
    requestedTabId: 12,
    capturedTabId: 12,
    audioTrackReadyState: 'live',
    audioContextState: 'running',
  };
  assert.equal(isReusableTabAudioCapture(healthy), true);
  assert.equal(isReusableTabAudioCapture({ ...healthy, capturedTabId: 13 }), false);
  assert.equal(isReusableTabAudioCapture({ ...healthy, audioTrackReadyState: 'ended' }), false);
  assert.equal(isReusableTabAudioCapture({ ...healthy, audioContextState: 'suspended' }), false);
});

test('uses the source fallback only for typed tab-audio failures when a source cue is available', () => {
  assert.equal(shouldUseSourceAudioFallback({ code: 'AUDIO_NO_AUDIBLE_SIGNAL' }, true), true);
  assert.equal(shouldUseSourceAudioFallback({ code: 'TAB_AUDIO_TRACK_MISSING' }, true), true);
  assert.equal(shouldUseSourceAudioFallback({ code: 'MIGAKU_HANDOFF_REJECTED' }, true), false);
  assert.equal(shouldUseSourceAudioFallback({ code: 'AUDIO_DECODE_FAILED' }, false), false);
  assert.equal(shouldUseSourceAudioFallback(new Error('This Stremio stream has no audible audio.'), true), false);
});

test('prefers Chrome tab capture whenever available and selects source capture only when the API is absent', () => {
  assert.equal(selectCaptureMode({ tabCaptureAvailable: true, nativeBuild: true }), 'tab');
  assert.equal(selectCaptureMode({ tabCaptureAvailable: false, nativeBuild: true }), 'media-source');
  assert.equal(selectCaptureMode({ tabCaptureAvailable: false, nativeBuild: false }), null);
});
