import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  readExposedTextTracks,
  serializeTextTrackCuesToVtt,
} from '../extension/crunchyroll-captions.js';

test('reports when the player does not expose browser text tracks', () => {
  const result = readExposedTextTracks({});
  assert.equal(result.available, false);
  assert.equal(typeof result.title, 'string');
  assert.match(result.reason, /does not expose subtitle tracks/);
  assert.deepEqual(result.tracks, []);
});

test('uses the Crunchyroll series title and episode metadata for provider search', () => {
  const originalDocument = globalThis.document;
  globalThis.document = {
    title: 'Season 1 Example Episode - Watch on Crunchyroll',
    querySelectorAll: (selector) => selector === 'a[href*="/series/"]'
      ? [{ textContent: 'Example Series', getAttribute: () => '/series/example-series' }] : [],
    querySelector: (selector) => selector === 'h1'
      ? { textContent: 'E3 - Example Episode' }
      : selector === 'meta[property="og:title"]'
        ? { content: 'Season 1 | E3 - Example Episode' } : null,
  };
  try {
    const result = readExposedTextTracks({ textTracks: [] });
    assert.equal(result.title, 'Season 1 Example Episode - Watch on Crunchyroll');
    assert.equal(result.searchTitle, 'Example Series');
    assert.deepEqual(result.searchAliases, []);
    assert.equal(result.searchSeason, 1);
    assert.equal(result.searchEpisode, 3);
  } finally { globalThis.document = originalDocument; }
});

test('popup keeps provider and upload routes available when Crunchyroll exposes no cues', () => {
  const popup = readFileSync(fileURLToPath(new URL('../extension/popup.js', import.meta.url)), 'utf8');
  assert.match(popup, /Crunchyroll is playing, but this browser exposes no subtitle cues\. Search a provider or upload subtitles\./);
  assert.match(popup, /\$\('subtitle-sources'\)\.open = true/);
  assert.match(popup, /activeSource === 'crunchyroll'[\s\S]*?Search a provider or upload a subtitle file/);
});

test('Crunchyroll subtitles use the shared Migaku-parsed on-video cue renderer', () => {
  const popup = readFileSync(fileURLToPath(new URL('../extension/popup.js', import.meta.url)), 'utf8');
  const cuePanel = readFileSync(fileURLToPath(new URL('../extension/cue-panel.js', import.meta.url)), 'utf8');
  assert.match(popup, /captureEnabled: true/);
  assert.doesNotMatch(popup, /hideOnScreenOverlay/);
  assert.match(cuePanel, /visibleTarget = cue\.target\.cloneNode\(true\)/);
  assert.match(cuePanel, /visibleTarget\.textContent = cueText\(cue\.row\.target\)/);
  assert.match(cuePanel, /panel\.dataset\.smbSourcePagePath/);
  assert.match(popup, /url\.hostname === 'www\.crunchyroll\.com' && url\.pathname\.startsWith\('\/watch\/'\)/);
  assert.match(popup, /Crunchyroll capture starts when this popup opens/);
  assert.doesNotMatch(popup, /Subtitle browsing only\. Crunchyroll audio and screenshot capture are not enabled/);
});

test('rechecks the live Crunchyroll route before loading cues from a popup snapshot', () => {
  const popup = readFileSync(fileURLToPath(new URL('../extension/popup.js', import.meta.url)), 'utf8');
  assert.match(popup, /async function refreshActiveTabContext\(\)[\s\S]*?chrome\.tabs\.query\(\{ active: true, currentWindow: true \}\)[\s\S]*?activeTab = currentTab;\s*await initialize\(\);/);
  assert.match(popup, /async function loadSelectedTracks\(\{ requestAccess \}\) \{\s*if \(await refreshActiveTabContext\(\)\) return;[\s\S]*?chrome\.tabs\.get\(activeTab\.id\)[\s\S]*?if \(livePath && livePath !== initializedPath\) \{\s*activeTab = liveTab;\s*await initializeCrunchyroll\(\);/);
});

test('normalizes multiple exposed languages and preserves native track modes', () => {
  const result = readExposedTextTracks({
    textTracks: [
      { id: 'en', language: 'en', label: 'English', mode: 'showing', cues: [
        { startTime: 2, endTime: 3.25, text: 'Hello there.' },
      ] },
      { id: 'fr', language: 'fr', label: 'Français', mode: 'hidden', cues: [
        { startTime: 2, endTime: 3.25, text: 'Bonjour.' },
      ] },
    ],
  });

  assert.equal(result.available, true);
  assert.deepEqual(result.tracks.map(({ language, label, mode, active }) => ({
    language, label, mode, active,
  })), [
    { language: 'en', label: 'English', mode: 'showing', active: true },
    { language: 'fr', label: 'Français', mode: 'hidden', active: false },
  ]);
  assert.deepEqual(result.tracks[1].cues, [{ start: 2, end: 3.25, text: 'Bonjour.' }]);
});

test('does not invent Japanese tracks when no Japanese TextTrack exists', () => {
  const result = readExposedTextTracks({ textTracks: [
    { id: 'en', language: 'en', label: 'English', mode: 'showing', cues: [
      { startTime: 0, endTime: 1, text: 'English captions' },
    ] },
  ] });

  assert.deepEqual(result.tracks.map((track) => track.language), ['en']);
  assert.equal(result.tracks.some((track) => track.language === 'ja'), false);
});

test('keeps cue timestamps in seconds and normalizes rendered WebVTT text', () => {
  const result = readExposedTextTracks({ textTracks: [
    { language: 'ja', label: '日本語', mode: 'showing', cues: [
      { startTime: 61.125, endTime: 63.5, text: '<v Maomao><c.dialogue>你好<br>世界 &amp; friends</c></v>' },
    ] },
  ] });

  assert.deepEqual(result.tracks[0].cues, [{
    start: 61.125,
    end: 63.5,
    text: '你好 世界 & friends',
  }]);
});

test('skips malformed, reversed, non-finite, and empty cues', () => {
  const result = readExposedTextTracks({ textTracks: [
    { language: 'en', mode: 'showing', cues: [
      { startTime: Number.NaN, endTime: 2, text: 'bad start' },
      { startTime: 2, endTime: 1, text: 'reversed' },
      { startTime: 1, endTime: Infinity, text: 'bad end' },
      { startTime: 1, endTime: 2, text: '   <c.red></c>  ' },
      { startTime: 1, endTime: 2, text: 'valid' },
    ] },
  ] });

  assert.deepEqual(result.tracks[0].cues, [{ start: 1, end: 2, text: 'valid' }]);
});

test('sorts cues and removes exact duplicates without merging distinct overlaps', () => {
  const result = readExposedTextTracks({ textTracks: [
    { language: 'fr', mode: 'showing', cues: [
      { startTime: 3, endTime: 4, text: 'second' },
      { startTime: 1, endTime: 2, text: 'first' },
      { startTime: 1, endTime: 2, text: 'first' },
      { startTime: 1.5, endTime: 2.5, text: 'overlap' },
    ] },
  ] });

  assert.deepEqual(result.tracks[0].cues, [
    { start: 1, end: 2, text: 'first' },
    { start: 1.5, end: 2.5, text: 'overlap' },
    { start: 3, end: 4, text: 'second' },
  ]);
});

test('handles a TextTrackList-like object without relying on Array identity', () => {
  const result = readExposedTextTracks({ textTracks: {
    0: { id: '', language: '', label: '', mode: 'disabled', cues: [] },
    length: 1,
  } });

  assert.equal(result.tracks[0].id, 'crunchyroll-track-1');
  assert.equal(result.tracks[0].label, 'Track 1');
  assert.equal(result.tracks[0].mode, 'disabled');
});

test('can be serialized as an executeScript function and selects the largest visible video', () => {
  const makeVideo = (area, text) => ({
    textTracks: [{ language: 'ja', label: 'Japanese', mode: 'showing', cues: [
      { startTime: 0, endTime: 1, text },
    ] }],
    getBoundingClientRect: () => ({ width: area, height: 1 }),
  });
  const small = makeVideo(100, 'small');
  const large = makeVideo(600, 'large');
  const hidden = { ...makeVideo(1000, 'hidden'), getBoundingClientRect: () => ({ width: 0, height: 1000 }) };
  const document = {
    title: 'Episode title',
    querySelectorAll: () => [small, hidden, large],
    defaultView: { getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) },
  };
  const serializedFunction = vm.runInNewContext(`(${readExposedTextTracks.toString()})`, { document });
  const result = serializedFunction();

  assert.equal(result.title, 'Episode title');
  assert.equal(result.tracks[0].cues[0].text, 'large');
});

test('serializes cues to WebVTT with safe millisecond rounding and formatting', () => {
  assert.equal(serializeTextTrackCuesToVtt([
    { start: 1.2345, end: 61.9996, text: '<v speaker>Hi &amp; bye</v>' },
  ]), 'WEBVTT\n\n00:00:01.235 --> 00:01:02.000\nHi & bye\n');
});

test('WebVTT serialization skips invalid cues and unsafe timestamp magnitudes', () => {
  assert.equal(serializeTextTrackCuesToVtt([
    { start: -1, end: 1, text: 'negative' },
    { start: 1, end: 1, text: 'zero duration' },
    { start: 0, end: 2, text: '   ' },
    { start: Number.MAX_SAFE_INTEGER, end: Number.MAX_SAFE_INTEGER + 1, text: 'unsafe' },
  ]), 'WEBVTT\n');
  assert.equal(serializeTextTrackCuesToVtt(null), 'WEBVTT\n');
});
