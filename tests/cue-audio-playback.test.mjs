import test from 'node:test';
import assert from 'node:assert/strict';
import { mountCuePanel } from '../extension/cue-panel.js';
import { CUE_AUDIO_POST_ROLL_MS, CUE_AUDIO_PRE_ROLL_MS } from '../extension/cue-audio-window.js';
import { readFile } from 'node:fs/promises';

test('tab audio capture keeps originally paused playback running through postroll and extends for real stalls', async () => {
  const source = mountCuePanel.toString();
  const worker = await readFile(new URL('../extension/service-worker.js', import.meta.url), 'utf8');
  const offscreen = await readFile(new URL('../extension/offscreen.js', import.meta.url), 'utf8');
  assert.match(worker, /postRollMs: audioWindow\.endMs - message\.endMs/);
  assert.match(worker, /playbackRate: seek\.playbackRate/);
  assert.match(worker, /cueAudioCaptureWallBudget\(audioWindow\.startMs, audioWindow\.endMs, seek\.playbackRate\)/);
  assert.doesNotMatch(worker, /waitForCueAudioPostRoll|setTimeout\([^\n]*postRoll/i);
  assert.ok(CUE_AUDIO_POST_ROLL_MS > 0);
  assert.ok(CUE_AUDIO_PRE_ROLL_MS > 0);
  assert.match(source, /const postRollMs = Number\.isFinite\(started\.postRollMs\) \? Math\.max\(0, started\.postRollMs\) : 0;/);
  assert.match(source, /const recordingEndMs = endMs \+ postRollMs;/);
  assert.match(source, /const playbackRate = Number\(started\.playbackRate\) > 0 \? Number\(started\.playbackRate\) : fallbackPlaybackRate;/);
  assert.match(source, /const expectedWallMs = \(recordingEndMs - captureStartMs\) \/ playbackRate;/);
  assert.match(source, /video\.addEventListener\('waiting', markBuffering\)/);
  assert.match(source, /deadline = Math\.min\(hardDeadline, deadline \+ Math\.max\(0, now - lastDeadlineCheckAt\)\)/);
  assert.match(source, /while \(video\.currentTime \* 1000 < recordingEndMs\)/);
  const endCapture = source.indexOf("type: 'end-cue-capture', requestId");
  const pauseAfterPlayback = source.indexOf('if (wasPaused) video.pause();', source.indexOf('const recordingEndMs'));
  assert.ok(pauseAfterPlayback > source.indexOf('while (video.currentTime * 1000 < recordingEndMs)'));
  assert.ok(endCapture > pauseAfterPlayback);
  const screenshot = worker.indexOf("chrome.tabs.captureVisibleTab(sender.tab.windowId");
  const seekBack = worker.indexOf('seekVideoForCuePreRoll(sender.tab.id');
  const beginAudio = worker.indexOf("type: 'offscreen-start-cue-audio', requestId", seekBack);
  assert.ok(screenshot >= 0 && seekBack > screenshot && beginAudio > seekBack);
  assert.match(worker, /hasCompleteCueAudio\(\{/);
  assert.match(offscreen, /durationMs: decoded\.duration \* 1000/);
  assert.match(offscreen, /const cueDurationMs = endMs - startMs;\s+const durationToleranceMs = Math\.min\(50, cueDurationMs \* 0\.02\);\s+if \(outputTimestamp \* 1000 \+ durationToleranceMs < cueDurationMs\)/);
  assert.match(offscreen, /audio source ended before the full subtitle sentence/);
});

test('cue playback is sought before capture begins and only then resumed', () => {
  const source = mountCuePanel.toString();
  const seek = source.indexOf('video.currentTime = targetTime;');
  const pause = source.indexOf('if (!usesMediaSource && !video.paused) {');
  const beginCapture = source.indexOf("type: 'begin-cue-capture', requestId");
  const resume = source.indexOf('await video.play();', beginCapture);
  assert.ok(seek >= 0 && pause > seek && beginCapture > pause && resume > beginCapture);
  assert.match(source, /else if \(resumePlaybackAfterFailure\) await video\.play\(\)\.catch\(\(\) => \{\}\);/);
});
