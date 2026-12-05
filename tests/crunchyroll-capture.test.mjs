import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../extension/service-worker.js', import.meta.url), 'utf8');
const popup = await readFile(new URL('../extension/popup.js', import.meta.url), 'utf8');

function readValidator(name) {
  const expression = new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`);
  const match = worker.match(expression);
  assert.ok(match, `${name} should exist in the service worker`);
  return match[0];
}

const validators = vm.runInNewContext(`
  ${readValidator('isCrunchyrollWatchUrl')}
  ${readValidator('isSupportedMediaUrl')}
  ${readValidator('isSupportedMediaSender')}
  ${readValidator('isSupportedCaptureTabUrl')}
  ({ isCrunchyrollWatchUrl, isSupportedMediaUrl, isSupportedMediaSender, isSupportedCaptureTabUrl })
`, { URL });

test('keeps Stremio senders and accepts only HTTPS Crunchyroll watch pages', () => {
  assert.equal(validators.isSupportedMediaUrl('https://web.stremio.com/#/player/example'), true);
  assert.equal(validators.isSupportedMediaSender({ tab: { id: 7, url: 'https://web.stremio.com/#/player/example' } }), true);
  assert.equal(validators.isCrunchyrollWatchUrl('https://www.crunchyroll.com/watch/GN7UD2E4M/the-threat'), true);
  assert.equal(validators.isSupportedMediaSender({ tab: { id: 9, url: 'https://www.crunchyroll.com/watch/GN7UD2E4M/the-threat' } }), true);
  assert.equal(validators.isSupportedCaptureTabUrl('https://www.crunchyroll.com/watch/GN7UD2E4M/the-threat'), true);
});

test('rejects non-watch and lookalike Crunchyroll URLs', () => {
  const rejected = [
    'http://www.crunchyroll.com/watch/GN7UD2E4M/the-threat',
    'https://crunchyroll.com/watch/GN7UD2E4M/the-threat',
    'https://www.crunchyroll.com/series/G3KHEVDJ7/the-apothecary-diaries',
    'https://www.crunchyroll.com/watch/',
    'https://www.crunchyroll.com.evil.example/watch/GN7UD2E4M/the-threat',
    'https://user:pass@www.crunchyroll.com/watch/GN7UD2E4M/the-threat',
  ];
  for (const url of rejected) {
    assert.equal(validators.isSupportedMediaUrl(url), false, url);
    assert.equal(validators.isSupportedMediaSender({ tab: { id: 10, url } }), false, url);
  }
  assert.equal(validators.isSupportedMediaSender({ url: 'https://www.crunchyroll.com/watch/GN7UD2E4M/the-threat' }), false);
});

test('permits capture, media retrieval, and Migaku card creation only from supported player tabs', () => {
  assert.equal((worker.match(/!isSupportedMediaSender\(sender\)/g) || []).length, 4);
  assert.match(worker, /if \(!isSupportedCaptureTabUrl\(tab\.url\)\)/);
  assert.match(worker, /if \(isCrunchyrollWatchUrl\(tab\.url\) && mode !== 'tab'\)/);
  assert.match(worker, /if \(isStremioSender\(sender\) && typeof message\.mediaSourceUrl === 'string'/);
  assert.match(worker, /type: 'offscreen-start-tab-capture'/);
  assert.match(worker, /chrome\.tabs\.captureVisibleTab\(sender\.tab\.windowId/);
  assert.match(worker, /type: 'offscreen-start-cue-audio'/);
  assert.match(worker, /chrome\.storage\.local\.get\(\{ focusMigakuAfterCardCreation: false \}\)/);
  assert.match(worker, /createMigakuCard\(message\.card, chrome, \{/);
});

test('Crunchyroll uses the same browser capture primitives without DRM-specific hooks', () => {
  assert.match(worker, /chrome\.tabCapture\?\.getMediaStreamId/);
  assert.match(worker, /chrome\.offscreen\.createDocument/);
  assert.doesNotMatch(worker, /chrome\.debugger|MediaKeySession|requestMediaKeySystemAccess/);
});

test('starts tab capture from the popup gesture before waiting on service-worker status', () => {
  const capture = popup.slice(popup.indexOf('async function startDirectTabCapture'), popup.indexOf('\nfunction filteredIndexes'));
  const grant = capture.indexOf('chrome.tabCapture.getMediaStreamId({ targetTabId: activeTab.id })');
  const status = capture.indexOf("chrome.runtime.sendMessage({ type: 'tab-audio-capture-status'");
  assert.ok(grant >= 0);
  assert.ok(status > grant);
});

test('waits briefly for delayed Crunchyroll and Stremio video insertion before mounting subtitles', () => {
  const readiness = popup.slice(popup.indexOf('async function waitForPlayerVideo'), popup.indexOf('\nasync function removeLegacyBridgeRouteWatchers'));
  assert.match(readiness, /rect\.width >= 32 && rect\.height >= 32/);
  assert.match(readiness, /setInterval\(check, 200\)/);
  assert.match(readiness, /observer\.observe\(document\.documentElement, \{ childList: true, subtree: true \}\)/);
  assert.match(readiness, /Wait for playback to start, then click Start learning again/);
  assert.ok(popup.indexOf('await waitForPlayerVideo()') < popup.indexOf('evaluateInStremio(mountCuePanel'));
});
