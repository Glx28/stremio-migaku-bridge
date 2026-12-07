import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isReusableTabAudioCapture, isSupportedVideoOrigin, isSupportedVideoPage, selectCaptureMode, shouldUseSourceAudioFallback,
  restorePlaybackAfterCapture,
} from '../extension/capture-state.js';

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

test('restores the pre-capture time and playing or paused state after capture', async () => {
  let playCalls = 0;
  let pauseCalls = 0;
  const video = {
    paused: true,
    currentTime: 10,
    play() { playCalls += 1; this.paused = false; return Promise.resolve(); },
    pause() { pauseCalls += 1; this.paused = true; },
  };

  video.currentTime = 20;
  await restorePlaybackAfterCapture(video, false, video, 10);
  assert.equal(playCalls, 1, 'resume a video that was playing before capture');
  assert.equal(video.paused, false);
  assert.equal(video.currentTime, 10, 'return the player to its pre-capture time');

  video.paused = false;
  video.currentTime = 30;
  await restorePlaybackAfterCapture(video, true, video, 10);
  assert.equal(pauseCalls, 1, 'keep a previously paused video paused');
  assert.equal(video.paused, true);
  assert.equal(video.currentTime, 10);

  const replacementVideo = { paused: false, currentTime: 50, pauseCalls: 0, pause() { this.pauseCalls += 1; this.paused = true; } };
  await restorePlaybackAfterCapture(video, true, replacementVideo, 10);
  assert.equal(replacementVideo.pauseCalls, 1, 'restore paused state on Stremio’s replacement video element');
  assert.equal(replacementVideo.paused, true);
  assert.equal(replacementVideo.currentTime, 10);
});

test('prefers Chrome tab capture whenever available and selects source capture only when the API is absent', () => {
  assert.equal(selectCaptureMode({ tabCaptureAvailable: true, nativeBuild: true }), 'tab');
  assert.equal(selectCaptureMode({ tabCaptureAvailable: false, nativeBuild: true }), 'media-source');
  assert.equal(selectCaptureMode({ tabCaptureAvailable: false, nativeBuild: false }), null);
});

test('permits capture only from Stremio Web and Crunchyroll video origins', () => {
  assert.equal(isSupportedVideoOrigin('https://web.stremio.com/#/player'), true);
  assert.equal(isSupportedVideoOrigin('https://www.crunchyroll.com/watch/abc/title'), true);
  assert.equal(isSupportedVideoOrigin('https://crunchyroll.com/watch/abc/title'), true);
  assert.equal(isSupportedVideoOrigin('https://evilcrunchyroll.com/watch/abc'), false);
  assert.equal(isSupportedVideoOrigin('https://crunchyroll.com.evil.example/watch/abc'), false);
  assert.equal(isSupportedVideoOrigin('chrome-extension://abc/page.html'), false);
});

test('recognizes supported Stremio player and localized Crunchyroll watch routes only', () => {
  assert.equal(isSupportedVideoPage('https://web.stremio.com/#/player/abc'), true);
  assert.equal(isSupportedVideoPage('https://www.crunchyroll.com/watch/abc/title'), true);
  assert.equal(isSupportedVideoPage('https://www.crunchyroll.com/fr/watch/abc/title'), true);
  assert.equal(isSupportedVideoPage('https://www.crunchyroll.com/fr/series/abc/title'), false);
  assert.equal(isSupportedVideoPage('https://www.crunchyroll.com/fr/home'), false);
  assert.equal(isSupportedVideoPage('https://evilcrunchyroll.com/watch/abc/title'), false);
});
