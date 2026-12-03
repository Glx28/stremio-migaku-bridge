import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [popupSource, popupMarkup] = await Promise.all([
  readFile(new URL('../extension/popup.js', import.meta.url), 'utf8'),
  readFile(new URL('../extension/popup.html', import.meta.url), 'utf8'),
]);

test('offers one-click restoration of the saved subtitle session', () => {
  assert.match(popupMarkup, /id="quick-restore"[^>]*>Quick restore last session/);
  assert.match(popupSource, /selectedTargetSubtitle: trackPreference/);
  assert.match(popupSource, /selectedSecondarySubtitle: indices\[1\] === undefined \? '' : trackPreference/);
  assert.match(popupSource, /const restore = await restoreSelectedTracks\(\);/);
  assert.match(popupSource, /restore\.ambiguous/);
  assert.match(popupSource, /resolveTrackPreference\(subtitles, stored\.selectedTargetSubtitle\)/);
  assert.match(popupSource, /await loadSelectedTracks\(\{ requestAccess: true \}\);/);
  assert.match(popupSource, /const restore = await restoreSelectedTracks\(\);\s*show\(restore\.ambiguous[\s\S]*?\$\{subtitles\.length\} subtitle tracks available\./);
  assert.match(popupSource, /autoOpen: true/);
  assert.match(popupSource, /openCurrentPanelAndRetryIfNeeded/);
  assert.match(popupSource, /const existingPanel = await currentPanelStatus\(\);\s*if \(existingPanel\?\.sameSession && existingPanel\.cueCount > 0\) \{\s*void startDirectTabCapture\(\)\.catch/);
});

test('starts capture and begins restoring subtitles without waiting for capture setup', () => {
  assert.match(popupSource, /void startDirectTabCapture\(\)\.catch/);
  assert.match(popupSource, /await loadSelectedTracks\(\{ requestAccess: false \}\);/);
  assert.match(popupSource, /existingPanel\?\.sameSession && existingPanel\.cueCount > 0/);
  assert.match(popupSource, /Subtitle browser is already open/);
});
