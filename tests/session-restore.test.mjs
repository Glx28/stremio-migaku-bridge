import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [popupSource, popupMarkup, cuePanelSource] = await Promise.all([
  readFile(new URL('../extension/popup.js', import.meta.url), 'utf8'),
  readFile(new URL('../extension/popup.html', import.meta.url), 'utf8'),
  readFile(new URL('../extension/cue-panel.js', import.meta.url), 'utf8'),
]);

function extractFunction(source, signature, nextSignature) {
  const start = source.indexOf(signature);
  const end = source.indexOf(nextSignature, start + signature.length);
  assert.notEqual(start, -1, `Missing function ${signature}`);
  assert.notEqual(end, -1, `Missing boundary ${nextSignature}`);
  return source.slice(start, end).trim();
}

test('offers one-click restoration of the saved subtitle session', () => {
  assert.match(popupMarkup, /id="quick-restore"[^>]*>Quick restore last session/);
  assert.match(popupSource, /selectedTargetSubtitle: trackPreference/);
  assert.match(popupSource, /selectedSecondarySubtitle: indices\[1\] === undefined \? '' : trackPreference/);
  assert.match(popupSource, /const restore = await restoreSelectedTracks\(\);/);
  assert.match(popupSource, /restore\.ambiguous/);
  assert.match(popupSource, /resolveTrackPreference\(subtitles, stored\.selectedTargetSubtitle\)/);
  assert.match(popupSource, /await loadSelectedTracks\(\{ requestAccess: true \}\);/);
  assert.match(popupSource, /const restore = await restoreSelectedTracks\(\);\s*if \(pinnedLanguages\.length\) \{\s*\/\/ Favorites define selector priority; saved choices from before pinning must not undo it\.\s*applyPinnedTracks\(\);\s*await rememberSelectedTracks\(\);\s*\}\s*show\(restore\.ambiguous[\s\S]*?\$\{subtitles\.length\} subtitle tracks available\./);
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

test('refreshes old cue-panel mounts and restores cached Crunchyroll provider cues', () => {
  assert.match(popupSource, /panelStatus\.sameSession = panelStatus\.sameSession\s+&& panelStatus\.sourceMatches && panelStatus\.rendererRevision === '13'/);
  assert.match(cuePanelSource, /panel\.dataset\.smbRendererRevision = '13'/);
  assert.match(cuePanelSource, /panel\.dataset\.smbSourcePagePath = String\(config\.sourcePagePath \|\| ''\)/);
  assert.match(popupSource, /async function initializeCrunchyroll\(\) \{[\s\S]*?const currentPagePath = new URL\(activeTab\.url\)\.pathname;[\s\S]*?const stalePanel = await evaluateInStremio/);
  assert.match(popupSource, /if \(stalePanel\) \{[\s\S]*?evaluateInStremio\(cleanupCuePanel, \[\], 'MAIN'\)[\s\S]*?evaluateInStremio\(cleanupCuePanel, \[\], 'ISOLATED'\)/);
  assert.match(popupSource, /chrome\.storage\.local\.get\('crunchyrollSubtitleSession'\)/);
  assert.match(popupSource, /chrome\.storage\.local\.set\(\{ crunchyrollSubtitleSession:/);
  assert.match(popupSource, /cacheSize <= 4_000_000/);
  assert.match(popupSource, /pagePath: new URL\(activeTab\.url\)\.pathname/);
  assert.match(popupSource, /virtualText: tracks\[index\]\?\.text/);
  assert.match(popupSource, /restoredCrunchyrollSession\?\.targetId/);
  assert.match(popupSource, /restoredCrunchyrollSession\?\.secondaryId/);
});

test('clears a stale overlay before remounting the active Migaku-parsed cue layer', () => {
  assert.match(popupSource, /document\.querySelectorAll\('#stremio-migaku-subtitle-overlay'\)\.forEach\(\(overlay\) => overlay\.remove\(\)\)/);
  assert.match(cuePanelSource, /subtitleOverlay\.id = 'stremio-migaku-subtitle-overlay'/);
  assert.match(cuePanelSource, /visibleTarget\.textContent = cueText\(cue\.row\.target\)/);
  assert.match(cuePanelSource, /cue\.target\.cloneNode\(true\)/);
});

test('removes legacy route watchers in both page worlds before installing the isolated bridge', () => {
  assert.match(popupSource, /async function removeLegacyBridgeRouteWatchers\(\)[\s\S]*?\['MAIN', 'ISOLATED'\][\s\S]*?__stremioAddonBridgeCaptureListener[\s\S]*?__stremio\.\*\(\?:bridge\|route\)\.\*timer/);
  assert.equal((popupSource.match(/await removeLegacyBridgeRouteWatchers\(\);/g) || []).length, 2);
});

test('does not treat a previous Crunchyroll episode panel as the current session', () => {
  assert.match(popupSource, /sourcePagePath:[\s\S]*?hostname === 'www\.crunchyroll\.com'[\s\S]*?pathname/);
  assert.match(popupSource, /sourceMatches: !session\.sourcePagePath \|\| panel\.dataset\.smbSourcePagePath === session\.sourcePagePath/);
  assert.match(popupSource, /panelStatus\.sourceMatches/);
  assert.match(cuePanelSource, /mountedSourcePath !== location\.pathname/);
});

test('refreshes the popup context when the active tab changes before loading subtitles', () => {
  assert.match(popupSource, /async function refreshActiveTabContext\(\)[\s\S]*?chrome\.tabs\.query\(\{ active: true, currentWindow: true \}\)[\s\S]*?currentTab\.id === activeTab\?\.id && currentTab\.url === activeTab\?\.url[\s\S]*?activeTab = currentTab;\s*await initialize\(\);/);
  assert.match(popupSource, /async function loadSelectedTracks\(\{ requestAccess \}\) \{\s*if \(await refreshActiveTabContext\(\)\) return;/);
  assert.match(popupSource, /\$\('quick-restore'\)\.addEventListener\('click', async \(\) => \{\s*try \{\s*if \(await refreshActiveTabContext\(\)\) return;/);
});

test('clears stale cue counts and provider results when switching Crunchyroll episodes', () => {
  const initializeCrunchyroll = extractFunction(
    popupSource,
    'async function initializeCrunchyroll() {',
    'async function refreshActiveTabContext() {',
  );
  assert.match(initializeCrunchyroll, /\$\('cues'\)\.textContent = '';/);
  assert.match(initializeCrunchyroll, /\$\('provider-results'\)\.replaceChildren\(\);/);
  assert.match(initializeCrunchyroll, /\$\('source-status'\)\.textContent = '';/);
});

test('serializes subtitle loads and queues a user permissioned load after startup restore', () => {
  const loadSelectedTracks = extractFunction(
    popupSource,
    'async function loadSelectedTracks({ requestAccess }) {',
    'async function initialize() {',
  );
  assert.match(loadSelectedTracks, /if \(selectedTracksLoadInProgress\) \{[\s\S]*?if \(requestAccess && !selectedTracksLoadIncludesAccess\) selectedTracksLoadNeedsAccess = true;\s*return;/);
  assert.match(loadSelectedTracks, /selectedTracksLoadInProgress = true;\s*selectedTracksLoadIncludesAccess = requestAccess;/);
  assert.match(loadSelectedTracks, /const needsAccess = selectedTracksLoadNeedsAccess;[\s\S]*?selectedTracksLoadInProgress = false;\s*if \(needsAccess\) void loadSelectedTracks\(\{ requestAccess: true \}\);/);
});

test('tears down cue panel only in the isolated world that owns its observers', () => {
  const loadSelectedTracks = extractFunction(
    popupSource,
    'async function loadSelectedTracks({ requestAccess }) {',
    'async function initialize() {',
  );
  assert.match(loadSelectedTracks, /evaluateInStremio\(cleanupCuePanel, \[\], 'ISOLATED'\)/);
  assert.doesNotMatch(loadSelectedTracks, /evaluateInStremio\(cleanupCuePanel\);/);
});

test('subtitle loading continues when user-triggered audio capture fails or times out', () => {
  const loadSelectedTracks = extractFunction(
    popupSource,
    'async function loadSelectedTracks({ requestAccess }) {',
    'async function initialize() {',
  );
  assert.match(loadSelectedTracks, /permissionApi = await requestSelectedAccess\([\s\S]*?\);\s*setCaptureStatus\('Starting Stremio audio capture; subtitle loading continues\.'\);/);
  assert.match(loadSelectedTracks, /void startDirectTabCapture\(\)\.then\([\s\S]*?\.catch\(\(error\) => \{[\s\S]*?Audio capture failed:/);
  assert.doesNotMatch(loadSelectedTracks, /await startDirectTabCapture\(\)/);
  assert.match(loadSelectedTracks, /const tracks = await prepareSelectedTracks\(permissionApi, selectedIndexesNow\);/);
  assert.match(loadSelectedTracks, /panelResult = await evaluateInStremio\(mountCuePanel/);
  assert.match(loadSelectedTracks, /const mountedPanel = await evaluateInStremio\(async \(\) =>/);
  assert.match(loadSelectedTracks, /if \(panel\.hidden\) \{[\s\S]*?toggle\?\.click\(\);[\s\S]*?requestAnimationFrame\(\(\) => requestAnimationFrame\(resolve\)\)/);
  assert.match(loadSelectedTracks, /return !panel\.hidden\s*\? \{ ok: true, cueCount \}/);
});

test('missing panel after reload restores the saved cue list when popup opens', () => {
  const panelStatus = extractFunction(
    popupSource,
    'async function currentPanelStatus() {',
    'async function openCurrentPanelAndRetryIfNeeded()',
  );
  assert.match(panelStatus, /if \(!panel\) return null/);

  const initialize = extractFunction(
    popupSource,
    'async function initialize() {',
    "$('target-track').addEventListener('change'",
  );
  assert.match(initialize, /const restore = await initializeStremio\(\);\s*const existingPanel = await currentPanelStatus\(\);/);
  assert.match(initialize, /if \(existingPanel\?\.sameSession && existingPanel\.cueCount > 0\)[\s\S]*?else if \(restore\.ambiguous\)[\s\S]*?else await loadSelectedTracks\(\{ requestAccess: false \}\);/);
  assert.match(popupSource, /autoOpen: true/);
});

test('popup opening preserves a deliberately hidden matching panel; Quick restore is the explicit reopen action', async () => {
  const initialize = extractFunction(
    popupSource,
    'async function initialize() {',
    "$('target-track').addEventListener('change'",
  );
  const matchingPanelBranch = initialize.slice(
    initialize.indexOf('if (existingPanel?.sameSession && existingPanel.cueCount > 0)'),
    initialize.indexOf('else if (restore.ambiguous)'),
  );
  assert.match(matchingPanelBranch, /existingPanel\.hidden \? 'Saved subtitle browser is ready\. Quick restore can open it\.'/);
  assert.doesNotMatch(matchingPanelBranch, /openCurrentPanelAndRetryIfNeeded|panel\.hidden\s*=\s*false/);

  const openFunction = extractFunction(
    popupSource,
    'async function openCurrentPanelAndRetryIfNeeded() {',
    'async function retryVisibleParserFailure() {',
  );
  let headerRestores = 0;
  let parserRetries = 0;
  const panel = {
    hidden: true,
    querySelector(selector) {
      return selector.startsWith('.smb-parser-alert')
        ? { click: () => { parserRetries += 1; } }
        : null;
    },
  };
  const restoreHeader = { hidden: false, click: () => { headerRestores += 1; } };
  const toggle = {
    getAttribute: (name) => name === 'aria-label' ? 'Subtitle browser' : null,
    click: () => { panel.hidden = false; },
  };
  const documentStub = {
    getElementById(id) {
      if (id === 'stremio-migaku-cue-browser') return panel;
      if (id === 'stremio-migaku-edge-restore') return restoreHeader;
      return null;
    },
    querySelectorAll: () => [toggle],
  };
  const evaluateStub = async (callback) => callback();
  const openPanel = new Function('evaluateInStremio', 'document', `return (${openFunction})`)(
    evaluateStub,
    documentStub,
  );

  assert.deepEqual(await openPanel(), { opened: true, retrying: true });
  assert.equal(headerRestores, 1);
  assert.equal(parserRetries, 1);
});

test('opening the popup retries a visible Migaku parse alert without reopening a hidden panel', async () => {
  const retryFunction = extractFunction(
    popupSource,
    'async function retryVisibleParserFailure() {',
    'function shortTrackLabel(track)',
  );
  let retries = 0;
  const panel = {
    hidden: false,
    querySelector(selector) {
      assert.equal(selector, '.smb-parser-alert:not([hidden]) button');
      return { click: () => { retries += 1; } };
    },
  };
  const evaluateStub = async (callback) => callback();
  const retryVisible = new Function('evaluateInStremio', 'document', `return (${retryFunction})`)(
    evaluateStub,
    { getElementById: () => panel },
  );

  assert.equal(await retryVisible(), true);
  assert.equal(retries, 1);
  panel.hidden = true;
  assert.equal(await retryVisible(), false);
  assert.equal(retries, 1);
});
