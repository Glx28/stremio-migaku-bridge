import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseSubtitleBrowserLayout,
  computeCrunchyrollOverlayBounds,
  computeCrunchyrollFullscreenSplit,
  computeVideoAdjacentPanelBounds,
  computeMigakuParseLookAheadPx,
  computeMigakuParsePrefetchMargins,
  cueTimestampTarget,
  formatCueTimestamp,
  hasCapturePlaybackFinished,
  hasNativeMigakuParse,
  hasMigakuStartedParsing,
  migakuTokenSurfaceText,
  mountCuePanel,
  normalizeSubtitleWhitespace,
  removeBracketedSubtitleText,
  pairSubtitleCues,
  prepareNativeMigakuCueNode,
  prepareMigakuSentenceNode,
  resolveMigakuTargetToken,
  shouldSeekBeforeCueCapture,
  shouldPreparseMigakuCue,
  summarizeMigakuDomTokens,
  toggleCueBookmarks,
} from '../extension/cue-panel.js';

test('source-based capture extracts a cue without seeking or disrupting player playback', () => {
  assert.equal(shouldSeekBeforeCueCapture('media-source'), false);
  assert.equal(shouldSeekBeforeCueCapture('tab'), true);
  assert.equal(shouldSeekBeforeCueCapture(undefined), true);
});

test('one-button mining reports success only after saved card and media are verified', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const cardAndMediaConfirmed = saved\.result\?\.saveConfirmed === true\s+&& saved\.result\?\.mediaPersistenceVerified === true/);
  assert.match(source, /if \(cardAndMediaConfirmed\) \{[\s\S]*?status\.dataset\.tone = 'success'/);
  assert.match(source, /else if \(saved\.result\?\.saveConfirmed === true\) \{[\s\S]*?sentence audio: \$\{audioState\}; screenshot: \$\{imageState\}/);
  assert.match(source, /status\.dataset\.tone = 'error'/);
  assert.doesNotMatch(source, /status\.dataset\.tone = saved\.result\?\.saveConfirmed \? 'success'/);
});

test('cue capture wakes paused DRM decoders before requiring a rendered frame', () => {
  const source = mountCuePanel.toString();
  const capture = source.slice(source.indexOf('const captureStremioCue ='), source.indexOf('const finishAndSettleCapture ='));
  assert.match(capture, /const cueNeedsSeek = Math\.abs\(video\.currentTime - targetTime\) >= 0\.08/);
  assert.match(capture, /cueNeedsSeek \|\| video\.seeking \|\| \(video\.paused && video\.readyState < 2\)/);
  assert.match(capture, /if \(cueNeedsSeek\) video\.currentTime = targetTime/);
  assert.doesNotMatch(capture, /while \(video\.seeking \|\| Math\.abs\(video\.currentTime - targetTime\) >= 0\.12\)/);
  assert.match(capture, /Math\.abs\(metadata\.mediaTime - targetTime\) <= 0\.75/);
  assert.doesNotMatch(capture, /while \([^)]*video\.readyState < 2/);
  assert.match(capture, /const resumeForFrame = video\.paused;[\s\S]*?Promise\.resolve\(video\.play\(\)\)/);
});

test('cue cards expose exact timestamps for live selection and remount checks', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /card\.dataset\.startMs = String\(row\.start\)/);
  assert.match(source, /card\.dataset\.endMs = String\(row\.end\)/);
  assert.match(source, /panel\.dataset\.smbRendererRevision = '13'/);
});

test('cue-browser pitch and Mandarin tone colors use Migaku metadata and palette', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /data-mgk-pitch="h"[^}]*color:#2880ff!important/);
  assert.match(source, /data-mgk-pitch="a"[^}]*color:#fe4670!important/);
  assert.match(source, /data-mgk-mandarin-tone="4"[^}]*color:#2880ff!important/);
  assert.match(source, /\.migaku-token\[data-mgk-pitch="h"\] \.migaku-surface/);
});

test('shows source subtitle while Migaku parses, then uses Migaku output', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /request\.generation === parseGeneration/);
  assert.doesNotMatch(source, /generationIsCurrent\(/);
  assert.match(source, /renderOnScreenSubtitle\(cue\)/);
  assert.match(source, /visibleTarget\.textContent = cueText\(cue\.row\.target\)/);
  assert.match(source, /cue\.target\.cloneNode\(true\)/);
  assert.match(source, /Migaku remains the sole parser/);
  assert.match(source, /subtitleOverlay/);
});

test('positions the subtitle overlay independently of cue activation state', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /if \(!subtitleOverlay\.isConnected\) return;/);
  assert.doesNotMatch(source, /if \(!subtitleOverlay\.isConnected \|\| !active\) return;/);
  assert.match(source, /subtitleOverlay\.hidden = !active;/);
  assert.doesNotMatch(source, /captionClearance/);
  assert.match(source, /location\.hostname === 'web\.stremio\.com'/);
  assert.match(source, /const captionRoot = video\.parentElement \|\| playerRoot/);
  assert.doesNotMatch(source, /for \(const element of playerRoot\.querySelectorAll\('div'\)\)/);
  assert.match(source, /Number\.isFinite\(captionTop\)\s*\?\s*Math\.min\(baseBottom, captionTop - margin\)\s*:\s*baseBottom/);
  assert.doesNotMatch(source, /subtitleOverlayCaptionClearance\(location\.hostname/);
  assert.match(source, /subtitleLayer\.style\.cssText = 'position:fixed;inset:0;z-index:2147483647/);
  assert.match(source, /subtitleLayer\.append\(subtitleOverlay\)/);
  assert.match(source, /document\.documentElement\.append\(subtitleLayer\)/);
  assert.match(source, /subtitleLayerRoot\.append\(subtitleLayer\)/);
});

test('invalidates Crunchyroll cue rows after SPA episode navigation', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /document\.getElementById\('stremio-migaku-cue-browser'\) !== panel/);
  assert.match(source, /mountedSourcePath !== location\.pathname/);
  assert.match(source, /Crunchyroll episode changed\. Reopen the Bridge to load this episode’s subtitles\./);
  assert.match(source, /parseGeneration \+= 1;\s*parseQueue\.length = 0;\s*elements\.length = 0;\s*list\.replaceChildren\(\)/);
});

test('pairs secondary lines only when their timing overlaps the target cue', () => {
  const rows = pairSubtitleCues([
    { text: 'Bonjour.', start: 1000, end: 2200, track: 2 },
    { text: 'Hello.', start: 1100, end: 2100, track: 3 },
    { text: 'Goodbye.', start: 2500, end: 3000, track: 3 },
    { text: 'Other target.', start: 2400, end: 2900, track: 4 },
  ], 2, 3);
  assert.deepEqual(rows, [{ id: '2:1000:2200:0', start: 1000, end: 2200, target: 'Bonjour.', secondary: 'Hello.' }]);
});

test('Migaku parse prefetch lead scales with viewport and remains bounded', () => {
  assert.equal(computeMigakuParseLookAheadPx(400), 1000);
  assert.equal(computeMigakuParseLookAheadPx(800), 2000);
  assert.equal(computeMigakuParseLookAheadPx(1600), 3200);
  assert.equal(computeMigakuParseLookAheadPx(2400), 3200);
  assert.equal(computeMigakuParseLookAheadPx(0), 2000);
});

test('Migaku cue parsing prefetches ahead of scroll direction within bounded margins', () => {
  assert.deepEqual(computeMigakuParsePrefetchMargins(800, 'down'), { top: 600, bottom: 2800 });
  assert.deepEqual(computeMigakuParsePrefetchMargins(800, 'up'), { top: 2800, bottom: 600 });
  assert.deepEqual(computeMigakuParsePrefetchMargins(2000, 'down'), { top: 1200, bottom: 4800 });
  assert.deepEqual(computeMigakuParsePrefetchMargins(0, 'down'), { top: 600, bottom: 2800 });
});

test('Crunchyroll on-screen subtitle placement uses the normal lower caption baseline', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const baseBottom = Math\.min\(videoBounds\.bottom - margin,/);
  assert.doesNotMatch(source, /subtitleOverlayCaptionClearance|captionClearance/);
});

test('places Crunchyroll cue browser in unused right-side viewport space', () => {
  assert.deepEqual(computeVideoAdjacentPanelBounds(
    { right: 1405, top: 60, bottom: 807 },
    { width: 1920, height: 994 },
  ), { left: 1405, top: 60, width: 500, height: 747 });
  assert.equal(computeVideoAdjacentPanelBounds(
    { right: 1000, top: 60, bottom: 700 },
    { width: 1270, height: 800 },
  ), null);
  assert.equal(computeVideoAdjacentPanelBounds(
    { right: 1405, top: 60, bottom: 807 },
    { width: 1920, height: 994 },
    { maxWidth: 320 },
  )?.width, 320);
});

test('uses black letterbox space beside the rendered video image for Crunchyroll', () => {
  assert.deepEqual(computeVideoAdjacentPanelBounds(
    { left: 0, right: 1264.6667, top: 60, bottom: 448 },
    { width: 1280, height: 638 },
    { mediaWidth: 1920, mediaHeight: 1080 },
  ), { left: 978, top: 60, width: 302, height: 388 });
});

test('mobile landscape side panel uses remaining viewport height instead of video height', () => {
  const panel = computeVideoAdjacentPanelBounds(
    { left: 0, right: 915, top: 60, bottom: 240 },
    { width: 915, height: 412 },
    { mediaWidth: 1920, mediaHeight: 1080 },
  );
  assert.deepEqual(panel, { left: 618, top: 60, width: 297, height: 352 });
  const source = mountCuePanel.toString();
  assert.match(source, /const mobileLandscape = viewportWidth <= 1000 && viewportHeight <= 520/);
});

test('uses a bounded Crunchyroll overlay when no adjacent space is available', () => {
  assert.deepEqual(computeCrunchyrollOverlayBounds({ width: 1920, height: 994 }), {
    orientation: 'side', left: 1412, top: 139, width: 500, height: 715,
  });
  assert.deepEqual(computeCrunchyrollOverlayBounds({ width: 1920, height: 994 }, 320), {
    orientation: 'side', left: 1592, top: 139, width: 320, height: 715,
  });
  assert.deepEqual(computeCrunchyrollOverlayBounds({ width: 1000, height: 700 }, 560), {
    orientation: 'side', left: 632, top: 98, width: 360, height: 504,
  });
  assert.deepEqual(computeCrunchyrollOverlayBounds({ width: 390, height: 844 }), {
    orientation: 'bottom', left: 0, top: 372, width: 390, height: 472,
  });
  assert.equal(computeCrunchyrollOverlayBounds({ width: 10, height: 500 }), null);
});

test('splits fullscreen Crunchyroll into a reserved video region and side panel', () => {
  assert.deepEqual(computeCrunchyrollFullscreenSplit({ width: 1920, height: 1080 }), {
    playerWidth: 1420, panelLeft: 1420, panelWidth: 500, height: 1080,
  });
  assert.deepEqual(computeCrunchyrollFullscreenSplit({ width: 1280, height: 720 }), {
    playerWidth: 780, panelLeft: 780, panelWidth: 500, height: 720,
  });
  assert.deepEqual(computeCrunchyrollFullscreenSplit({ width: 1920, height: 1080 }, 320), {
    playerWidth: 1600, panelLeft: 1600, panelWidth: 320, height: 1080,
  });
  assert.deepEqual(computeCrunchyrollFullscreenSplit({ width: 1000, height: 600 }, 560), {
    playerWidth: 640, panelLeft: 640, panelWidth: 360, height: 600,
  });
  assert.equal(computeCrunchyrollFullscreenSplit({ width: 800, height: 600 }), null);
});

test('keeps Crunchyroll layout helpers inside the serialized injected function', () => {
  const serialized = mountCuePanel.toString();
  assert.match(serialized, /const adjacentPanelBounds =/);
  assert.match(serialized, /const crunchyrollOverlayBounds =/);
  assert.match(serialized, /const crunchyrollFullscreenSplit =/);
  assert.match(serialized, /const canReservePlayerWidth = playerSplit[\s\S]*?playerRect\.right >= playerSplit\.panelLeft \+ 280/);
  assert.match(serialized, /videoLayer\.style\.setProperty\('right', `\$\{reservedWidth\}px`\)/);
  assert.match(serialized, /crunchyrollControlsLayer\.style\.setProperty\('width', `\$\{playerSplit\.panelLeft - playerRect\.left\}px`\)/);
  assert.match(serialized, /height:\$\{panelHeight\}px/);
  assert.match(serialized, /if \(canReservePlayerWidth && \(videoLayoutApplied \|\| !adjacent\s*\|\| adjacent\.width < playerSplit\.panelWidth\)\)/);
  assert.ok(serialized.indexOf('if (canReservePlayerWidth && (videoLayoutApplied || !adjacent\n        || adjacent.width < playerSplit.panelWidth))')
    < serialized.indexOf('if (videoLayoutApplied) {\n        restoreVideoLayout();\n        videoLayoutApplied = false;\n        adjacent = adjacentPanelBounds'));
  assert.match(serialized, /panel\.dataset\.narrowSide = String\(adjacent\.width < 360\);\s*syncParserAlert\(\)/);
  assert.match(serialized, /message\.replace\(\/Migaku did not parse/);
  assert.match(serialized, /let parserWarningMessage = ''/);
  assert.match(serialized, /const message = parserWarningMessage/);
  assert.match(serialized, /dock\.hidden = !status\.textContent\.trim\(\)/);
  assert.doesNotMatch(serialized, /status\.textContent = `Migaku did not parse/);
  assert.doesNotMatch(serialized, /computeVideoAdjacentPanelBounds|computeCrunchyrollOverlayBounds/);
});

test('cue browser requests enhanced tokens from Migaku Core and renders returned metadata', () => {
  const serialized = mountCuePanel.toString();
  assert.match(serialized, /MigakuBridgeRelay--Send/);
  assert.match(serialized, /msgKey: 'DirectToCore'/);
  assert.match(serialized, /EnhancedTokenProcessor_getEnhancedTokenMany/);
  assert.match(serialized, /const renderMigakuTokenResults =/);
  assert.match(serialized, /const applyBrowserCueFontSize = \(target\) =>/);
  assert.match(serialized, /target\?\.style\?\.setProperty\('font-size', 'var\(--smb-target-font-size, 24px\)'\)/);
  assert.match(serialized, /data\.start/);
  assert.match(serialized, /wordInfo\.knownStatus/);
  assert.match(serialized, /firstTerm\.pitches/);
  assert.match(serialized, /data-mgk-pitch|mgkPitch/);
  assert.match(serialized, /mgkMandarinTone/);
  assert.match(serialized, /Migaku parser output did not match this subtitle cue/);
  assert.match(serialized, /Migaku returned no word tokens for this subtitle cue/);
  assert.match(serialized, /attempt < 2/);
  assert.match(serialized, /parseFailures\.delete\(request\.target\)/);
  assert.match(serialized, /updateParserStatus\(\)/);
  assert.match(serialized, /scheduleAutomaticMigakuRetry/);
  assert.match(serialized, /automaticMigakuRetryDelaysMs = \[1200, 3500, 8000, 14000\]/);
  assert.match(serialized, /automaticMigakuRetryCount >= automaticMigakuRetryDelaysMs\.length/);
  assert.match(serialized, /automaticMigakuRetryCount = 0;\s+window\.clearTimeout\(automaticMigakuRetryTimer\)/);
  assert.match(serialized, /!terms\.some\(\(term\) => term\?\.term\) && data\.unrecognized !== true/);
  assert.doesNotMatch(serialized, /tokenizeChinese|tokenizeJapanese|Intl\.Segmenter/);
});

test('keeps target cues in time order and supports no secondary track', () => {
  const rows = pairSubtitleCues([
    { text: 'Second', start: 2000, end: 3000, track: 1 },
    { text: 'First', start: 1000, end: 2000, track: 1 },
    { text: 'ignored', start: 1000, end: 2000, track: 0 },
    { text: ' ', start: 3000, end: 4000, track: 1 },
  ], 1);
  assert.deepEqual(rows, [
    { id: '1:1000:2000:0', start: 1000, end: 2000, target: 'First', secondary: '' },
    { id: '1:2000:3000:1', start: 2000, end: 3000, target: 'Second', secondary: '' },
  ]);
});

test('pre-parses only the next cue within an eight-second Migaku rendering lead', () => {
  const cue = { row: { start: 10_000 } };
  assert.equal(shouldPreparseMigakuCue(cue, 2_000), true);
  assert.equal(shouldPreparseMigakuCue(cue, 1_999), false);
  assert.equal(shouldPreparseMigakuCue(cue, 10_000), true);
  assert.equal(shouldPreparseMigakuCue(cue, 10_001), false);
  assert.equal(shouldPreparseMigakuCue(null, 2_000), false);
});

test('normalizes subtitle line breaks so Migaku parses a wrapped cue as one sentence', () => {
  assert.equal(
    normalizeSubtitleWhitespace('La petite maison est près de la rivière.\nLe jardin est calme.'),
    'La petite maison est près de la rivière. Le jardin est calme.',
  );
});

test('uses Migaku-known status for automatic targets and an explicitly clicked Migaku token', () => {
  const token = (term, status, blacklisted = false) => ({
    dataset: { mgkTerm: term, mgkKnownStatus: status },
    classList: { contains: (name) => name === '-mgk-blacklisted' && blacklisted },
  });
  const known = token('tu', 'KNOWN');
  const ignored = token('de', 'UNKNOWN', true);
  const firstUnknown = token('maison', 'UNKNOWN');
  const laterUnknown = token('jardin', 'UNKNOWN');
  const tokens = [known, ignored, firstUnknown, laterUnknown];
  assert.equal(resolveMigakuTargetToken(tokens, laterUnknown), firstUnknown);
  assert.equal(resolveMigakuTargetToken(tokens, laterUnknown, true), laterUnknown);
  assert.equal(resolveMigakuTargetToken(tokens, null), firstUnknown);
  assert.equal(resolveMigakuTargetToken([known, ignored], known), null);
  assert.equal(resolveMigakuTargetToken([known, ignored], known, true), known);
  assert.equal(resolveMigakuTargetToken([known, ignored], null), null);
  assert.equal(resolveMigakuTargetToken([], null), null);
});

test('summarizes only Migaku rendered word attributes for local filters', () => {
  const token = (surface, status, extra = {}) => ({
    dataset: { mgkTerm: surface, mgkKnownStatus: status, ...extra },
    classList: { contains: (name) => (name === '-mgk-has-card' && extra.hasCard === 'true')
      || (name === '-mgk-tracked' && extra.tracked === 'true') },
    textContent: surface,
    querySelector: () => null,
  });
  assert.deepEqual(summarizeMigakuDomTokens([
    token('我', 'KNOWN'),
    token('猫', 'UNKNOWN', { mgkFreq: '900', tracked: 'true' }),
    token('猫', 'UNKNOWN'),
    token('学习', 'LEARNING'),
  ]), {
    unknownTerms: ['猫'], unknownCount: 1, tokenCount: 4, firstUnknownFrequency: 900,
    firstUnknownHasCard: false, tracked: true, learning: true, allKnown: false, knownTokens: 4,
  });
});

test('counts nested Migaku conversion wrappers once and prefers Migaku dictionary forms', () => {
  const inner = {
    dataset: { mgkTerm: '老爺子', mgkKnownStatus: 'UNKNOWN', mgkFreq: '2109' },
    classList: { contains: (name) => name === '-mgk-has-card' },
    textContent: '老爺子',
    parentElement: { closest: (selector) => selector === '.migaku-token' ? {} : null },
    querySelector: () => null,
  };
  const outer = {
    dataset: { mgkTerm: '老爷子 老爺子', mgkDictForm: '老爷子', mgkKnownStatus: 'UNKNOWN' },
    classList: { contains: () => false },
    textContent: '老爷子老爺子',
    parentElement: null,
    querySelectorAll: (selector) => selector === '.migaku-token' ? [inner] : [],
    querySelector: () => null,
  };
  assert.deepEqual(summarizeMigakuDomTokens([outer, inner]), {
    unknownTerms: ['老爷子'], unknownCount: 1, tokenCount: 1, firstUnknownFrequency: 2109,
    firstUnknownHasCard: true, tracked: false, learning: false, allKnown: false, knownTokens: 1,
  });
});

test('exposes lazy Migaku-native status filters and local subtitle bookmark/selection controls', () => {
  const source = mountCuePanel.toString();
  for (const label of [
    'Show all', 'Recommended sentences', '1 Unknown word', 'Unique 1 Unknown', '1+ Unknown words',
    '2+ Unknown words', 'Tracked', 'Learning', 'All Known', 'Bookmarked',
    'Selected subtitles', 'Select filtered', 'Clear', 'Mine selected',
  ]) assert.ok(source.includes(label), `Missing subtitle-browser feature: ${label}`);
  assert.match(source, /const parseCueFilterInChunks = async \(value, generation\) =>/);
  assert.match(source, /const chunkSize = 32/);
  assert.match(source, /Promise\.all\(elements\.slice\(offset, end\)/);
  assert.doesNotMatch(source, /Promise\.all\(elements\.map\(\(item\) => ensureMigakuTokens\(item\)/);
  assert.match(source, /Asking Migaku to parse subtitle cues… \$\{end\.toLocaleString\(\)\}/);
  assert.match(source, /filterParseGeneration \+= 1;\s+filterSelect\.disabled = false;\s+panel\.hidden = true/);
  assert.match(source, /chrome\.storage\.local\.set\(\{ \[bookmarkStorageKey\]: \[\.\.\.bookmarkedCueIds\] \}\)/);
  assert.match(source, /toggleCueBookmarks\(bookmarkedCueIds, selectedItems\.map\(\(item\) => item\.id\)\)/);
  assert.match(source, /Remove bookmarks from selected subtitles/);
  assert.match(source, /await item\.mineSentence\(null, true\)/);
  assert.match(source, /settleCueCapture\(\{ ok: status\.dataset\.tone === 'success'/);
  assert.doesNotMatch(source, /const visibleCount = filteredCueItems\(\)\.length/);
  assert.match(source, /const summarizeNativeMigakuTokens = \(tokens\) =>/);
  assert.match(source, /hasNativeMigakuParse\(target\)/);
  assert.match(source, /parseConcurrency = 1/);
  assert.match(source, /parseBatchSize = 4/);
  assert.match(source, /target\.dataset\.smbMigakuTextState = 'unmounted'/);
  assert.match(source, /const mountCueText = \(item\) =>/);
  assert.match(source, /const nearViewportItems = new Set\(\)/);
  assert.match(source, /const visibleViewportItems = new Set\(\)/);
  assert.match(source, /const parseRequests = new Map\(\)/);
  assert.match(source, /if \(!request\.visibilityDriven \|\| request\.item === active \|\| nearViewportItems\.has\(request\.item\)\) continue/);
  assert.match(source, /request\.target\.dataset\.smbMigakuParseState = 'unmounted'/);
  assert.match(source, /request\.reject\(new Error\('Cue left the Migaku parse prefetch window\.'\)\)/);
  assert.match(source, /if \(request && !visibilityDriven\) request\.visibilityDriven = false/);
  assert.match(source, /parseRequests\.clear\(\)/);
  assert.doesNotMatch(source, /const bounds = list\.getBoundingClientRect\(\);\s+return elements\.filter\(\(item\) => \{\s+const rect = item\.card\.getBoundingClientRect\(\)/);
  assert.match(source, /MigakuBridgeRelay--Send/);
  assert.doesNotMatch(source, /function tokenize|Intl\.Segmenter|segmenter\.segment/);
  assert.match(source, /parseFailures\.set\(target, message\)/);
  assert.doesNotMatch(source, /option\.disabled = true/);
  assert.doesNotMatch(source, /function tokenize|Intl\.Segmenter|segmenter\.segment/);
});

test('uses the visible Migaku word rather than its comma-separated dictionary terms', () => {
  const token = {
    textContent: 'bonjour(bɔ̃ʒuʁ)',
    querySelector: (selector) => selector === '.migaku-surface' ? { textContent: 'bonjour' } : null,
  };
  assert.equal(migakuTokenSurfaceText(token), 'bonjour');
});

test('prefers Migaku parsed term when a nested reading precedes the surface text', () => {
  const token = {
    dataset: { mgkTerm: '粒, 粒子' },
    textContent: '(lì)粒',
    querySelector: (selector) => selector === '.migaku-surface' ? { textContent: '(lì)' } : null,
  };
  assert.equal(migakuTokenSurfaceText(token), '粒');
});

test('provides Migaku a raw multilingual sentence node without local tokenization', () => {
  const classes = new Set();
  const node = {
    classList: { add: (...names) => names.forEach((name) => classes.add(name)) },
    lang: '',
    textContent: '',
  };
  prepareMigakuSentenceNode(node, "J'étais un enfant surdoué.", 'fr');
  assert.deepEqual([...classes], ['migaku-sentence-group', 'migaku-sentence', 'notranslate']);
  assert.equal(node.lang, 'fr');
  assert.equal(node.textContent, "J'étais un enfant surdoué.");
});

test('cue parser reset restores raw text and removes stale Migaku token state', () => {
  const values = new Set(['smb-target', 'notranslate', 'migaku-sentence', '-mgk-processed', '-mgk-parsed-group']);
  const attributes = new Map([['data-mgk-ready', 'true'], ['data-smb-migaku-parse-state', 'error']]);
  const classList = {
    [Symbol.iterator]: () => values[Symbol.iterator](),
    add: (...names) => names.forEach((name) => values.add(name)),
    remove: (...names) => names.forEach((name) => values.delete(name)),
    contains: (name) => values.has(name),
  };
  const element = {
    classList,
    get attributes() { return [...attributes].map(([name, value]) => ({ name, value })); },
    removeAttribute: (name) => attributes.delete(name),
    lang: 'zh',
    textContent: 'stale ruby markup',
  };

  prepareNativeMigakuCueNode(element, '老爷子\n原本', 'zh');

  assert.equal(element.textContent, '老爷子 原本');
  assert.equal(element.lang, 'zh');
  assert.equal(classList.contains('-mgk-processed'), false);
  assert.equal(classList.contains('migaku-sentence'), true);
  assert.equal(classList.contains('migaku-sentence-group'), true);
  assert.equal(attributes.has('data-mgk-ready'), false);
  assert.equal(attributes.get('data-smb-migaku-parse-state'), 'error');
});

test('native parse readiness accepts Migaku parsed sentence or group markers with word-status tokens', () => {
  const statusToken = { hasAttribute: (name) => name === 'data-mgk-known-status' };
  const makeNode = (marker, tokens) => ({
    classList: { contains: (name) => name === marker },
    querySelectorAll: () => tokens,
  });
  assert.equal(hasNativeMigakuParse(makeNode('-mgk-parsed-sentence', [statusToken])), true);
  assert.equal(hasNativeMigakuParse(makeNode('-mgk-parsed-group', [statusToken])), true);
  assert.equal(hasNativeMigakuParse(makeNode('', [statusToken])), false);
  assert.equal(hasNativeMigakuParse(makeNode('-mgk-parsed-group', [{ hasAttribute: () => false }])), false);
});

test('native parsing ownership probe recognizes Migaku markers, not bridge parse state', () => {
  const makeNode = ({ classes = [], attrs = [], token = false } = {}) => ({
    classList: { contains: (name) => classes.includes(name) },
    hasAttribute: (name) => attrs.includes(name),
    querySelector: (selector) => selector === '.migaku-token' && token ? {} : null,
  });
  assert.equal(hasMigakuStartedParsing(makeNode()), false);
  assert.equal(hasMigakuStartedParsing(makeNode({ classes: ['-mgk-processing'] })), true);
  assert.equal(hasMigakuStartedParsing(makeNode({ classes: ['-mgk-parsed-group'] })), true);
  assert.equal(hasMigakuStartedParsing(makeNode({ attrs: ['data-mgk-ready'] })), true);
  assert.equal(hasMigakuStartedParsing(makeNode({ token: true })), true);
});

test('renders on-video subtitles from the active cue’s Migaku-parsed DOM', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const shouldPreparseMigakuCue = \(cue, currentTimeMs, leadMs = 8000\) =>/);
  assert.match(source, /const toggleCueBookmarks = \(bookmarkedCueIds, selectedCueIds\) =>/);
  assert.match(source, /const prepareMigakuSentenceNode =/);
  assert.match(source, /uiHost\.append\(panel\)/);
  assert.match(source, /stremio-migaku-subtitle-overlay/);
  assert.match(source, /const renderOnScreenSubtitle = \(cue\) =>/);
  assert.match(source, /visibleTarget = cue\.target\.cloneNode\(true\)/);
  assert.match(source, /renderOnScreenSubtitle\(selectedCue\)/);
  assert.match(source, /\} else subtitleOverlay\.hidden = true;\s*syncReturnButtonVisibility\(\)/);
  assert.match(source, /if \(cue === active\) renderOnScreenSubtitle\(cue\)/);
  assert.match(source, /sourceToken\.click\(\)/);
  assert.match(source, /#stremio-migaku-subtitle-overlay \.migaku-token\.\-mgk-recommended \.migaku-surface[^}]*background:#fff/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \.migaku-token\{display:inline-flex!important;flex-direction:column!important/);
  assert.match(source, /#stremio-migaku-subtitle-layer #stremio-migaku-subtitle-overlay \.smb-overlay-target \.migaku-token\{display:inline-flex!important;flex-direction:column!important/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \.migaku-token \.migaku-surface\{display:block!important\}/);
  assert.match(source, /#stremio-migaku-subtitle-layer #stremio-migaku-subtitle-overlay \.smb-overlay-target \.migaku-token \.migaku-surface\{display:block!important\}/);
  assert.match(source, /data-mgk-mandarin-tone="4"/);
  assert.match(source, /controlsTop - margin/);
  assert.match(source, /ensureMigakuTokens = \(item, \{ priority = false, visibilityDriven = false \} = \{\}\) =>/);
  assert.match(source, /if \(priority\) parseQueue\.unshift\(queuedRequest\)/);
  assert.match(source, /const nextCueAfter = \(milliseconds\) =>/);
  assert.match(source, /const preparseUpcomingCue = \(cue\) =>/);
  assert.match(source, /shouldPreparseMigakuCue\(upcomingCue, time\)/);
  assert.doesNotMatch(source, /prewarmOverlayCue|prewarmedOverlay/);
  assert.doesNotMatch(source, /overlaySeedContainer|overlaySeeds/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \*[^}]*overflow:visible!important/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \.migaku-token>\.migaku-ruby\{display:flex!important;flex-direction:column!important/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \.migaku-token \*\{white-space:normal!important\}/);
  assert.match(source, /\.smb-target:not\(\.-mgk-parsed-sentence\):not\(\.-mgk-parsed-group\)[^}]*color:transparent!important;-webkit-text-fill-color:transparent!important/);
  assert.match(source, /\.smb-target:not\(\.-mgk-parsed-sentence\):not\(\.-mgk-parsed-group\)::after\{content:'…';/);
  assert.match(source, /smb-parser-alert/);
  assert.match(source, /Retry Migaku parse/);
  assert.match(source, /const isMigakuParseError = Boolean\(message\)/);
  assert.match(source, /retryMigakuParsing = \(\) =>/);
  assert.match(source, /const parseItems = visibleCueItems\(\)\.filter\(\(item\) => item !== active\)/);
  assert.match(source, /if \(active\) parseItems\.unshift\(active\)/);
  assert.match(source, /visibilityDriven: item !== active && Boolean\(parserVisibilityObserver\)/);
  assert.match(source, /const migakuRelayRequest =/);
  assert.match(source, /MigakuBridgeRelay--Send/);
  assert.match(source, /EnhancedTokenProcessor_getEnhancedTokenMany/);
  assert.match(source, /firstTerm\.pitches/);
  assert.match(source, /const languageCode = String\(language \|\| ''\)\.toLowerCase\(\)\.replace\(/);
  assert.match(source, /languageCode === 'ja'/);
  assert.match(source, /languageCode === 'zh' \|\| languageCode === 'cmn'/);
  assert.match(source, /mgkMandarinTone/);
  assert.match(source, /Migaku parser output did not match this subtitle cue/);
  assert.match(source, /attempt < 2/);
  assert.doesNotMatch(source, /prepareNativeMigakuCueNode\(target, sentence, language\)/);
  assert.doesNotMatch(source, /parserLanguageMismatch|selected Stremio track/);
  assert.match(source, /const parseConcurrency = 1/);
  assert.match(source, /const parseBatchSize = 4/);
  assert.match(source, /Migaku did not parse \$\{count\} subtitle cue/);
  assert.match(source, /parserWarningMessage = `Migaku did not parse/);
  assert.doesNotMatch(source, /status\.dataset\.smbParserWarning/);
  assert.match(source, /target\.dataset\.smbMigakuParseState = 'ready'/);
  assert.match(source, /MigakuBridgeRelay--Send/);
  assert.match(source, /EnhancedTokenProcessor_getEnhancedTokenMany/);
  assert.match(source, /migakuRelayUnavailable = false;\s*finish\(resolve, response\.payload\)/);
  assert.match(source, /retryMigakuParsing = \(\) => \{\s*ensureMigakuLanguageWatch\(\);\s*window\.clearTimeout\(automaticMigakuRetryTimer\);\s*automaticMigakuRetryTimer = 0;\s*parseGeneration \+= 1;\s*\/\/ A timeout is scoped to this mount attempt\. Explicit retry must re-probe[\s\S]*?migakuRelayUnavailable = false;/);
  assert.match(source, /if \(active\) renderOnScreenSubtitle\(active\);\s*const parseItems = visibleCueItems\(\)\.filter\(\(item\) => item !== active\)/);
  assert.match(source, /renderMigakuTokenResults/);
  assert.match(source, /const relayRequests = \[\]/);
  assert.match(source, /new IntersectionObserver/);
  assert.match(source, /const getParsePrefetchMargins = \(height, direction\) =>/);
  assert.match(source, /rootMargin: `\$\{parsePrefetchMargins\.top\}px 0px \$\{parsePrefetchMargins\.bottom\}px 0px`/);
  assert.match(source, /list\.addEventListener\('scroll', updateParsePrefetchDirection, \{ passive: true \}\)/);
  assert.match(source, /list\.removeEventListener\('scroll', updateParsePrefetchDirection\)/);
  assert.doesNotMatch(source, /computeMigakuParsePrefetchMargins\(parseViewportHeight/);
  assert.match(source, /rootMargin: '0px', threshold: 0\.01/);
  assert.match(source, /ensureMigakuTokens\(item, \{ priority: true, visibilityDriven: true \}\)/);
  assert.match(source, /const visibleEntries = entries[\s\S]*?\.sort\(\(a, b\) => b\.boundingClientRect\.top - a\.boundingClientRect\.top\)/);
  assert.match(source, /if \(visibleViewportItems\.size\) return \[\.\.\.visibleViewportItems\]/);
  assert.match(source, /\.smb-card\{[^}]*content-visibility:auto;contain-intrinsic-size:auto 120px/);
  assert.doesNotMatch(source, /pendingParseTargets|waitForMigakuSentence/);
  assert.doesNotMatch(source, /elements\.every\(/);
  assert.match(source, /const selectedTrackLanguage = String\(config\.targetLanguage \|\| ''\)/);
  assert.match(source, /const trackLanguage = \/\^und\(\?:-\|\$\)\/i\.test\(selectedTrackLanguage\) \? '' : selectedTrackLanguage/);
  assert.match(source, /let migakuLanguage = trackLanguage \|\| initialMigakuLanguage/);
  assert.match(source, /let migakuLanguageSource = trackLanguage \? 'track' : initialMigakuLanguage \? 'migaku' : ''/);
  assert.match(source, /const nextLanguage = trackLanguage \|\| selectedLanguage/);
  assert.match(source, /const nextSource = trackLanguage \? 'track' : selectedLanguage \? 'migaku' : ''/);
  assert.match(source, /explicitly selected primary subtitle language[\s\S]*?let migakuLanguage = trackLanguage/);
  assert.match(source, /const language = String\(migakuLanguage \|\| document\.getElementById\('MigakuShadowDom'\)/);
  assert.match(source, /all tokenization and word status stay Migaku-owned/);
  assert.match(source, /attributeFilter: \['data-mgk-lang-selected'\]/);
  assert.match(source, /migakuDiscoveryObserver\.observe\(document\.documentElement, \{ childList: true, subtree: true \}\)/);
  assert.match(source, /migakuDiscoveryTimeout = window\.setTimeout/);
  assert.match(source, /ensureMigakuLanguageWatch\(\);/);
  assert.match(source, /second\.className = 'smb-secondary notranslate migaku-app'/);
  assert.match(source, /second\.setAttribute\('translate', 'no'\)/);
  assert.match(source, /subtitle\.textContent = showSecondary \? subtitle\.__stremioSecondaryText/);
  assert.match(source, /translation: requestTranslation/);
  assert.doesNotMatch(source, /prepareMigakuSentenceNode\(second,/);
  assert.match(source, /if \(config\.autoOpen\)/);
  assert.match(source, /const autoOpenRevision = \+\+panelVisibilityRevision/);
  assert.match(source, /requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => \{\s+if \(panelVisibilityRevision !== autoOpenRevision \|\| !panel\.isConnected\) return;\s+panel\.hidden = false/);
  assert.match(source, /transcriptButton\.setAttribute\('aria-label', 'Close subtitle browser'\);\s+setSplitLayout\(true\);\s+syncToolbarPosition\(\);/);
  assert.match(source, /transcriptButton\.addEventListener\('click', \(\) => \{\s+panelVisibilityRevision \+= 1;/);
  assert.match(source, /const closePanel = \(\) => \{\s+panelVisibilityRevision \+= 1;/);
});

test('recommended filter uses Migaku sentence markers and lazily parses cues through the native renderer', () => {
  const source = mountCuePanel.toString();
  const recommendationHelper = source.indexOf('const hasMigakuRecommendedSentence =');
  const filterClosure = source.indexOf('filteredCueItems = () => {');
  assert.ok(recommendationHelper >= 0 && recommendationHelper < filterClosure,
    'the recommendation helper must be in scope for the cue filter closure');
  assert.equal(source.split('const hasMigakuRecommendedSentence =').length - 1, 1);
  assert.match(source, /case 'recommended': matches = hasMigakuRecommendedSentence\(item\.target\)/);
  assert.doesNotMatch(source, /const recommended = parsed && hasMigakuRecommendedSentence/);
  assert.match(source, /case 'all': matches = true; break;\s+case 'bookmarked': matches = bookmarkedCueIds\.has\(item\.id\)/);
  assert.match(source, /const generation = \+\+filterParseGeneration;\s+filterSelect\.disabled = false;/);
  assert.match(source, /if \(value === 'recommended'\) \{\s*status\.textContent = 'Asking Migaku to identify recommended sentences…'/);
  assert.match(source, /if \(statusFilter\.has\(value\)\) \{[\s\S]*?parseCueFilterInChunks\(value, generation\)/);
  assert.doesNotMatch(source, /filterSelect\.disabled = true/);
  assert.match(source, /migakuMarkerObserver\?\.observe\(list,[\s\S]*?attributeFilter: \['class'\]/);
  assert.match(source, /target\.classList\.contains\('-mgk-recommended-sentence'\)/);
  assert.match(source, /token\.classList\.contains\('-mgk-recommended'\)/);
  assert.match(source, /const complete = await parseCueFilterInChunks\(value, generation\)/);
  assert.match(source, /filterSelect\.disabled = false;\s*filteredCueItems\(\);\s*refreshCueList\(\);/);
  assert.match(source, /const hasMigakuRecommendedSentence = \(target\) =>/);
  assert.match(source, /migakuMarkerObserver\?\.observe\(list/);
});

test('Migaku recommendation markers remain authoritative without a bridge-side frequency rule', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const hasMigakuRecommendedSentence = \(target\) => target\.classList\.contains\('-mgk-recommended-sentence'\)/);
  assert.match(source, /case 'recommended': matches = hasMigakuRecommendedSentence\(item\.target\)/);
  assert.doesNotMatch(source, /frequencyCutoff|eligibleTokens\.length < 5|mgkFreq.*<|migakuRecommendedFrequency/);
});

test('parses cues through Migaku Core relay and preserves Migaku token metadata', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const migakuRelayRequest =/);
  assert.match(source, /msgKey: 'DirectToCore'/);
  assert.match(source, /EnhancedTokenProcessor_getEnhancedTokenMany/);
  assert.match(source, /const renderMigakuTokenResults =/);
  assert.match(source, /const summarizeMigakuDomTokens =/);
  assert.match(source, /summarizeMigakuDomTokens\(tokens\)/);
  assert.match(source, /const parseBatchSize = 4/);
  assert.match(source, /const nativeMigakuParseProbeMs = 80/);
  assert.match(source, /if \(!nativeParseClaimed\) \{\s*ownershipProbeTimer = window\.setTimeout\(\(\) => finish\(null\), Math\.min\(nativeMigakuParseProbeMs, timeoutMs\)\)/);
  assert.match(source, /else if \(!nativeParseClaimed && hasMigakuStartedParsing\(request\.target\)\)/);
  assert.match(source, /nativeParseClaimed = true;\s*window\.clearTimeout\(ownershipProbeTimer\)/);
  assert.match(source, /parseQueue\[0\]\.language === first\.language/);
  assert.match(source, /hasNativeMigakuParse\(target\)/);
  assert.doesNotMatch(source, /\.smb-target \.migaku-reading.*display:none!important/);
  assert.match(source, /migaku-token\.\-mgk-recommended \.migaku-surface/);
  assert.doesNotMatch(source, /refreshRecommendedWord\(/);
  assert.match(source, /if \(hasNativeMigakuParse\(request\.target\)/);
  assert.match(source, /markNativeMigakuParseReady\(request, tokens\)/);
  assert.match(source, /let parsedBatch/);
  assert.match(source, /data-mgk-pitch|mgkPitch/);
  assert.match(source, /mgkMandarinTone/);
  assert.match(source, /firstTerm\.pitches/);
  assert.match(source, /MigakuBridgeRelay--Send/);
  assert.match(source, /EnhancedTokenProcessor_getEnhancedTokenMany/);
  assert.match(source, /renderMigakuTokenResults/);
  assert.doesNotMatch(source, /tokenizeChinese|tokenizeJapanese|Intl\.Segmenter/);
});

test('keeps Return to current in visible toolbar only', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /toolbar\.append\(returnButton\)/);
  assert.match(source, /returnButton\.hidden = toolbar\.dataset\.visible !== 'true' \|\| panel\.hidden \|\| header\.hidden\s+\|\| !outOfSync/);
  assert.match(source, /const nearestCueAt = \(milliseconds\) =>/);
  assert.match(source, /playbackCue = next \|\| nearestCueAt\(time\)/);
  assert.match(source, /const scrollCurrent = \(\) => \{\s+const cue = playbackCue \|\| active;\s+if \(!cue \|\| panel\.hidden\) return;\s+const listBounds = list\.getBoundingClientRect\(\);/);
  assert.match(source, /if \(cueBounds\.top < listBounds\.top\) list\.scrollTop -= listBounds\.top - cueBounds\.top/);
  assert.match(source, /const scheduleFollowPlaybackScroll = \(\) => \{/);
  assert.match(source, /settledFrames < 3\) waitForLayout\(\);\s+else scrollCurrent\(\)/);
  assert.match(source, /positionSettingsMenu\(\);\s+syncReturnButtonVisibility\(\);\s+if \(followPlayback && !panel\.hidden\) scheduleFollowPlaybackScroll\(\)/);
  assert.match(source, /if \(!panel\.hidden && followPlayback\) scheduleFollowPlaybackScroll\(\)/);
  assert.match(source, /#stremio-migaku-player-toolbar \.smb-return\[hidden\]\{display:none\}/);
  assert.match(source, /returnButton\.innerHTML = '<svg viewBox="0 0 24 24"/);
  assert.match(source, /aria-label', 'Return subtitle browser to the current video cue'/);
  assert.match(source, /const cueCenter = cueBounds \? \(cueBounds\.top \+ cueBounds\.bottom\) \/ 2 : NaN/);
  assert.match(source, /const outOfSync = Boolean\(cue && !panel\.hidden && Number\.isFinite\(cueCenter\)\s+&& \(cueCenter < listBounds\.top \|\| cueCenter > listBounds\.bottom\)\)/);
  assert.match(source, /const scheduleReturnButtonVisibilitySync = \(\) => \{\s+if \(returnButtonSyncFrame\) return;\s+returnButtonSyncFrame = window\.requestAnimationFrame/);
  assert.match(source, /list\.addEventListener\('scroll', scheduleReturnButtonVisibilitySync, \{ passive: true \}\)/);
  assert.match(source, /if \(returnButtonSyncFrame\) window\.cancelAnimationFrame\(returnButtonSyncFrame\)/);
  assert.match(source, /else if \(playbackCue !== previousPlaybackCue\) syncReturnButtonVisibility\(\)/);
  assert.match(source, /syncReturnButtonVisibility\(\);\s+\};\s+let followScrollRevision = 0;\s+const scheduleFollowPlaybackScroll/);
  assert.doesNotMatch(source, /smb-follow/);
});

test('keeps the header hide control in the subtitle browser and removes the redundant toolbar M', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /titleRow\.append\(close, heading, moreSettingsButton, hideHeader\)/);
  assert.doesNotMatch(source, /toolbarButton\('logo'|logoButton\.addEventListener/);
});

test('keeps subtitle timing controls inside Settings and removes them from the floating toolbar', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /makeSetting\('Subtitle timing', offsetSettings\)/);
  assert.match(source, /offsetSettingsLeft\.addEventListener\('click'/);
  assert.match(source, /offsetSettingsRight\.addEventListener\('click'/);
  assert.match(source, /makeSetting\('Subtitle vertical position', verticalPositionControls\)/);
  assert.match(source, /raiseSubtitleButton\.addEventListener\('click'/);
  assert.match(source, /lowerSubtitleButton\.addEventListener\('click'/);
  assert.match(source, /subtitleVerticalOffsetPercent: 0/);
  assert.match(source, /makeSetting\('Stay on this video after card creation', stayOnVideoAfterCardInput, true\)/);
  assert.match(source, /focusMigakuAfterCardCreation: false/);
  assert.match(source, /focusMigakuAfterCardCreation: !stayOnVideoAfterCardInput\.checked/);
  assert.match(source, /makeSetting\('Remove bracketed subtitle text', stripBracketedTextInput, true\)/);
  assert.match(source, /stripBracketedTextInput\.checked = true/);
  assert.match(source, /stripBracketedSubtitleText: true/);
  assert.match(source, /for \(const setting of \[browserFontSetting, widthControls\.parentElement, heightControls\.parentElement,[\s\S]*orientationSetting,[\s\S]*followSetting,[\s\S]*secondarySubtitleSetting\]\)/);
  assert.match(source, /stripBracketedSubtitleText = stripBracketedTextInput\.checked/);
  assert.match(source, /const cueText = \(text\) => stripBracketedSubtitleText \? removeBracketedText\(text\)/);
  assert.match(source, /cueText\(row\.target\), mine, normalizeText\(row\.secondary\)/);
  assert.match(source, /chrome\.storage\.onChanged\?\.addListener\(syncCardFocusPreference\)/);
  assert.match(source, /chrome\.storage\.onChanged\?\.removeListener\(syncCardFocusPreference\)/);
  assert.doesNotMatch(source, /toolbarButton\([^\n]*offset|\.smb-offset-control/);
});

test('labels subtitle-browser sizing clearly and removes the obsolete on-screen subtitle control', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /makeSetting\('Subtitles', fontControls\)/);
  assert.doesNotMatch(source, /on-screen subtitle size|makeSetting\('Subtitle',/i);
  assert.doesNotMatch(source, /subtitleOverlayFontSize/);
  assert.doesNotMatch(source, /fontLabel\.textContent = 'A'/);
  assert.match(source, /Math\.min\(180, \(subtitleFontSize/);
});

test('keeps Mine and cue timestamps on one horizontal action line in side layouts', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /data-layout-orientation="side"\] \.smb-actions\{[^}]*flex-direction:row/);
  assert.match(source, /\.smb-actions\{display:flex;grid-column:2;grid-row:1;flex-direction:column;align-items:center;justify-self:end;gap:2px;width:128px/);
  assert.match(source, /\.smb-time\{display:flex;flex:0 0 auto;width:128px;min-width:128px;max-width:128px;flex-direction:column/);
  assert.match(source, /\.smb-time-jump\{display:grid;place-items:center;flex:0 0 auto;width:128px;min-width:128px;max-width:128px/);
  assert.match(source, /\.smb-time\{[^}]*font:750 28px\/1\.1/);
  assert.match(source, /\.smb-time-jump\{[^}]*white-space:nowrap;word-break:keep-all;overflow-wrap:normal/);
  assert.match(source, /data-layout-orientation="side"\] \.smb-copy\{grid-column:1\/-1;grid-row:1/);
  assert.match(source, /data-layout-orientation="side"\] \.smb-actions\{grid-column:1\/-1;grid-row:2;display:flex;flex-direction:row/);
  assert.match(source, /data-layout-orientation="side"\] \.smb-time\{width:auto;min-width:0;max-width:none;flex-direction:row/);
  assert.match(source, /data-layout-orientation="side"\] \.smb-time-jump\{flex:0 0 auto;width:auto;min-width:60px;max-width:none/);
  assert.doesNotMatch(source, /\.smb-time(?:-jump)?\{[^}]*flex(?:-basis)?:\s*0\s+0\s+128px/);
  assert.match(source, /data-narrow-side="true"\] \.smb-copy\{grid-column:1\/-1;grid-row:1/);
  assert.match(source, /data-narrow-side="true"\] \.smb-actions\{grid-column:1\/-1;grid-row:2;justify-self:end/);
  assert.match(source, /updatePanelWidthControls\(overlay\.orientation === 'side'\)/);
  assert.match(source, /updatePanelWidthControls\(layout\.orientation === 'side'\)/);
  assert.match(source, /if \(!panelWidthControlEnabled\) return/);
  assert.ok(source.includes('actions.append(mine, time)'));
  assert.ok(source.includes('rowLayout.append(copy, actions)'));
});

test('keeps Bridge chrome out of Migaku parsing while leaving primary cues parseable', () => {
  const source = mountCuePanel.toString();
  for (const fragment of [
    "header.className = 'smb-header notranslate migaku-app'",
    "trackBar.className = 'smb-tracks notranslate migaku-app'",
    "filterBar.className = 'smb-filterbar notranslate migaku-app'",
    "settingsMenu.classList.add('notranslate', 'migaku-app')",
    "toolbar.classList.add('notranslate', 'migaku-app')",
    "time.className = 'smb-time notranslate migaku-app'",
  ]) assert.ok(source.includes(fragment), `Missing Migaku parse exclusion: ${fragment}`);
  assert.match(source, /target\.className = 'smb-target'/);
  assert.match(source, /second\.className = 'smb-secondary notranslate migaku-app'/);
});

test('reload helper can refresh either supported test player or only reload the extension', async () => {
  const source = await (await import('node:fs/promises')).readFile(new URL('../tools/reload-test-extension.mjs', import.meta.url), 'utf8');
  assert.match(source, /if \(args\.has\('reload-only'\)\)/);
  assert.match(source, /www\\\.crunchyroll\\\.com/);
  assert.match(source, /const visiblePageTarget = testPage \|\|[\s\S]*?\^https\?:/);
  assert.match(source, /stremioRefreshed: false/);
});

test('lets the user opt out of slow floating-toolbar auto-hide and restores it on player activity', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /autoHideToolbar: true/);
  assert.match(source, /makeSetting\('Auto-hide floating toolbar', autoHideToolbarInput, true\)/);
  assert.match(source, /autoHideToolbar && !video\.paused/);
  assert.match(source, /autoHideToolbarInput\.addEventListener\('change'/);
  assert.match(source, /transition:opacity 520ms ease/);
  assert.match(source, /playerRoot\.addEventListener\('pointerdown', onPlayerActivity/);
  assert.match(source, /playerRoot\.addEventListener\('touchstart', onPlayerActivity/);
});

test('toolbar close clears the floating header restore control and reopens with the header visible', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /transcriptButton\.addEventListener\('click', \(\) => \{[\s\S]*?panel\.hidden = !panel\.hidden;[\s\S]*?header\.hidden = false;[\s\S]*?edgeRestore\.hidden = true;[\s\S]*?settingsMenu\.hidden = true;/);
});

test('mobile panel uses letterbox area and viewport-relative subtitle sizes', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const letterboxSpaceBelow = Math\.max\(0, viewportHeight - renderedVideoHeight\)/);
  assert.match(source, /letterboxSpaceBelow - Math\.max\(48, viewportHeight \* 0\.06\)/);
  assert.match(source, /subtitleAreaWidth \* 0\.1/);
  assert.match(source, /const responsiveFontSize = preferredFontSize/);
  assert.doesNotMatch(source, /Math\.max\(20, Math\.min\(32, bounds\.width \* 0\.085\)\)/);
  assert.match(source, /--smb-secondary-font-size/);
  assert.doesNotMatch(source, /\.smb-target \.migaku-token,#stremio-migaku-cue-browser \.smb-target \.migaku-token \*\{font-size:inherit!important;line-height:inherit!important\}/);
  assert.match(source, /fontDown\.addEventListener\('click', \(\) => changeSubtitleFontSize\(-2\)\)/);
  assert.match(source, /fontUp\.addEventListener\('click', \(\) => changeSubtitleFontSize\(2\)\)/);
  assert.match(source, /fontValue\.textContent = subtitleFontSize \+ 'px'/);
  assert.match(source, /Math\.min\(180, \(subtitleFontSize \|\| measured \|\| 36\) \+ amount\)/);
  assert.match(source, /makeSetting\('Subtitles', fontControls\)/);
  assert.match(source, /panel\.style\.setProperty\('--smb-target-font-size', `\$\{size\}px`\)/);
  assert.match(source, /\.smb-target \.migaku-token \.migaku-reading\{[^}]*display:block!important;[^}]*font-size:\.55em!important/);
  assert.doesNotMatch(source, /target\.querySelectorAll\([sS]{0,400}\.style\.setProperty/);
  assert.match(source, /syncBrowserCueFontSizes\(responsiveFontSize\)/);
  assert.ok(source.indexOf('const syncBrowserCueFontSizes =') < source.indexOf('if (elements.length)'),
    'layout and size controls need the font sync helper outside the parser-only block');
  assert.match(source, /cueListRefreshFrame = window\.requestAnimationFrame/);
  assert.match(source, /const originalControlsLayout = layoutBaseline\.get\(controlBarLayer\)/);
  assert.match(source, /for \(const property of \['top', 'bottom'\]\)/);
});

test('uses long press selection, bulk bookmarks, wide cue rows, and recommended-word highlight', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /holdTimer = window\.setTimeout/);
  assert.match(source, /cueItem\.selected = !cueItem\.selected/);
  assert.match(source, /\}, 520\);/);
  assert.match(source, /toolbarButton\('bookmark', 'Bookmark selected subtitles'/);
  assert.match(source, /result\.removed\s*\?\s*`Removed bookmarks from/);
  assert.match(source, /grid-template-columns:minmax\(0,1fr\) 128px/);
  assert.match(source, /-mgk-recommended/);
  assert.doesNotMatch(source, /className = 'smb-cue-select'|className = 'smb-bookmark'/);
});

test('bulk bookmarks toggle off a fully bookmarked selection and fill in a mixed selection', () => {
  const bookmarks = new Set(['cue-a']);
  assert.deepEqual(toggleCueBookmarks(bookmarks, ['cue-a', 'cue-b']), { removed: false, count: 2 });
  assert.deepEqual([...bookmarks].sort(), ['cue-a', 'cue-b']);
  assert.deepEqual(toggleCueBookmarks(bookmarks, ['cue-a', 'cue-b']), { removed: true, count: 2 });
  assert.deepEqual([...bookmarks], []);
  assert.deepEqual(toggleCueBookmarks(bookmarks, []), { removed: false, count: 0 });
});

test('uses and restores a device-width viewport for phone pages with missing or empty metadata', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /document\.querySelector\('meta\[name="viewport"\]'\)/);
  assert.match(source, /Math\.min\(screenWidth, screenHeight\) <= 560/);
  assert.match(source, /window\.innerWidth > screenWidth \* 1\.05/);
  assert.match(source, /viewportHasDeviceWidth = \/\(\?:\^\|,\)\\s\*width\\s\*=\\s\*device-width/);
  assert.match(source, /if \(phoneScreen && window\.innerWidth > screenWidth \* 1\.05 && !viewportHasDeviceWidth\)/);
  assert.match(source, /originalViewportMetaContent = viewportMeta\.getAttribute\('content'\)/);
  assert.match(source, /injectedViewportMeta\.content = 'width=device-width, initial-scale=1'/);
  assert.match(source, /if \(createdViewportMeta\) injectedViewportMeta\?\.remove\(\)/);
  assert.match(source, /injectedViewportMeta\.setAttribute\('content', originalViewportMetaContent\)/);
});

test('clamps settings menu inside the mobile visual viewport and shows tap feedback', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const viewport = window\.visualViewport/);
  assert.match(source, /const menuScale = Math\.max\(1, Math\.min\(2\.5, 1 \/ visualScale\)\)/);
  assert.match(source, /settingsMenu\.style\.transform = menuScale > 1 \? `scale\(\$\{menuScale\}\)` : 'none'/);
  assert.match(source, /viewportLeft \+ viewportWidth - menuWidth - 8/);
  assert.match(source, /const safeBottom = viewportTop \+ viewportHeight - 8/);
  assert.match(source, /toolbarRect\.bottom \+ 8/);
  assert.match(source, /toolbarRect\.top - maxHeight - 8/);
  assert.match(source, /settingsMenu\.hidden = false;[\s\S]*?positionSettingsMenu\(\)/);
  assert.match(source, /settingsMenu\.style\.maxHeight =/);
  assert.match(source, /#stremio-migaku-player-settings button:active\{transform:scale\(/);
});

test('fits Pixel 10 and narrow phone layouts in portrait and landscape', () => {
  const pixelPortrait = chooseSubtitleBrowserLayout({
    width: 412, height: 915, videoWidth: 1920, videoHeight: 1080,
  });
  assert.equal(pixelPortrait.orientation, 'bottom');
  assert.ok(pixelPortrait.bottomHeight > 0.65 * 915);
  assert.ok(pixelPortrait.bottomHeight <= 0.82 * 915);

  const narrowPortrait = chooseSubtitleBrowserLayout({
    width: 360, height: 780, videoWidth: 1920, videoHeight: 1080,
  });
  assert.equal(narrowPortrait.orientation, 'bottom');
  assert.ok(narrowPortrait.bottomHeight <= 0.82 * 780);

  const pixelLandscape = chooseSubtitleBrowserLayout({
    width: 915, height: 412, videoWidth: 1920, videoHeight: 1080,
  });
  assert.equal(pixelLandscape.orientation, 'side');
  assert.ok(pixelLandscape.sideWidth < 915);

  const wideVideoLandscape = chooseSubtitleBrowserLayout({
    width: 915, height: 412, videoWidth: 2560, videoHeight: 1080,
  });
  assert.equal(wideVideoLandscape.orientation, 'side');
  assert.ok(wideVideoLandscape.sideVideoArea > 0);
  assert.ok(wideVideoLandscape.bottomHeight < 240);

  const shortLandscape = chooseSubtitleBrowserLayout({
    width: 915, height: 360, videoWidth: 1920, videoHeight: 1080,
  });
  assert.equal(shortLandscape.orientation, 'side');
  assert.ok(shortLandscape.sideWidth < 915);
});

test('keeps forced-side cue text readable beside phone controls', () => {
  const portrait = chooseSubtitleBrowserLayout({
    width: 412, height: 915, videoWidth: 1920, videoHeight: 1080,
    orientationMode: 'horizontal',
  });
  assert.equal(portrait.orientation, 'side');

  // Current cue rows reserve 48px for Mine, 62px for timestamps, 6px for
  // column gaps, and 20px for panel padding. Keep a useful text column after
  // those controls even when the user forces a side layout on a phone.
  const fixedRowWidth = 48 + 62 + 6 + 20;
  const textColumnWidth = portrait.sideWidth - fixedRowWidth;
  assert.ok(
    textColumnWidth >= 120,
    `forced-side text column is only ${textColumnWidth}px at 412px viewport width`,
  );

  const landscape = chooseSubtitleBrowserLayout({
    width: 915, height: 412, videoWidth: 1920, videoHeight: 1080,
    orientationMode: 'horizontal',
  });
  assert.equal(landscape.orientation, 'side');
  assert.ok(landscape.sideWidth <= 0.46 * 915);
  assert.ok(landscape.sideWidth - fixedRowWidth >= 120);
});

test('keeps forced orientation clamped and adds phone-safe scroll and tap geometry', () => {
  const forcedBottom = chooseSubtitleBrowserLayout({
    width: 923, height: 412, videoWidth: 1920, videoHeight: 1080,
    orientationMode: 'vertical', bottomPanelHeightPercent: 65,
  });
  assert.equal(forcedBottom.orientation, 'bottom');
  assert.ok(forcedBottom.bottomHeight <= 0.82 * 412);
  const forcedSide = chooseSubtitleBrowserLayout({
    width: 360, height: 780, videoWidth: 720, videoHeight: 1280,
    orientationMode: 'horizontal',
  });
  assert.equal(forcedSide.orientation, 'side');
  assert.ok(forcedSide.sideWidth <= 360);

  const source = mountCuePanel.toString();
  assert.match(source, /max-width:calc\(100vw - 16px\);overflow-x:auto/);
  assert.match(source, /padding:6px 10px calc\(8px \+ env\(safe-area-inset-bottom,0px\)\)/);
  assert.match(source, /smb-mine\{width:48px;height:48px;min-width:48px;min-height:48px\}/);
  assert.match(source, /smb-filterbar select,#stremio-migaku-cue-browser \.smb-filter-action\{min-height:48px\}/);
});

test('cleans up the on-video Migaku subtitle layer with its cue panel', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /subtitleOverlay\.id = 'stremio-migaku-subtitle-overlay'/);
  assert.match(source, /subtitleOverlay\.hidden = true/);
  assert.match(source, /uiHost\.remove\(\)/);
  assert.match(source, /scheduleSubtitleOverlayPosition\(\)/);
});

test('restores Migaku readings that the official stylesheet hides in subtitle surfaces', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /smb-target \.migaku-token \.migaku-reading\{[^}]*width:max-content!important;[^}]*opacity:1!important;visibility:visible!important/);
  assert.match(source, /smb-overlay-target \.migaku-token \.migaku-reading\{[^}]*width:max-content!important;[^}]*opacity:1!important;visibility:visible!important/);
});

test('stacks Migaku Japanese readings above kanji in the detached cue browser', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \.migaku-token\{display:inline-flex!important;flex-direction:column!important/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \.migaku-token>\.migaku-ruby\{display:flex!important;flex-direction:column!important/);
  assert.doesNotMatch(source, /#stremio-migaku-player-ui #stremio-migaku-cue-browser \.smb-target \.migaku-token/);
});

test('repositions on-screen subtitles after split layout and fullscreen geometry changes', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const setSplitLayout = \(opened\) => \{\s+applySplitLayout\(opened\);\s+scheduleSubtitleOverlayPosition\(\);\s+\};/);
  assert.match(source, /const onFullscreenChange = \(\) => \{[\s\S]*?scheduleSubtitleOverlayPosition\(\);\s+\};/);
  assert.match(source, /const layoutObserver = new ResizeObserver\(\(\) => \{[\s\S]*?positionSettingsMenu\(\);\s+scheduleSubtitleOverlayPosition\(\);/);
  assert.match(source, /const verticalOffset = videoBounds\.height \* subtitleVerticalOffsetPercent \/ 100/);
  assert.match(source, /Math\.min\(captionLimitedBottom \+ verticalOffset, safeBottomLimit\)/);
});

test('does not treat the old playhead beyond the cue as a finished capture', () => {
  assert.equal(hasCapturePlaybackFinished(124.5, 124.5, 118_000, 121_450), false);
  assert.equal(hasCapturePlaybackFinished(122.2, 124.5, 118_000, 121_450), true);
  assert.equal(hasCapturePlaybackFinished(121.5, 124.5, 118_000, 121_450), false);
  assert.equal(hasCapturePlaybackFinished(122.2, 119, 118_000, 121_450), true);
});

test('chooses bottom subtitles when a portrait 16:9 stream gains more picture area there', () => {
  const layout = chooseSubtitleBrowserLayout({
    width: 430, height: 900, videoWidth: 1920, videoHeight: 1080,
  });
  assert.equal(layout.orientation, 'bottom');
  assert.ok(layout.bottomVideoArea > layout.sideVideoArea);
  assert.ok(layout.bottomHeight > 0.65 * 900);
});

test('keeps a wide desktop 16:9 stream beside the subtitle rail', () => {
  const layout = chooseSubtitleBrowserLayout({
    width: 1920, height: 1080, videoWidth: 1920, videoHeight: 1080,
  });
  assert.equal(layout.orientation, 'side');
  assert.ok(layout.sideVideoArea > layout.bottomVideoArea);
});

test('fits layout using intrinsic aspect ratio for non-16:9 video', () => {
  const portraitVideo = chooseSubtitleBrowserLayout({
    width: 1280, height: 720, videoWidth: 720, videoHeight: 1280,
  });
  assert.equal(portraitVideo.orientation, 'side');
});

test('uses the bottom rail for ultrawide video when it preserves more picture area', () => {
  const layout = chooseSubtitleBrowserLayout({
    width: 1280, height: 720, videoWidth: 2400, videoHeight: 1000,
  });
  assert.equal(layout.orientation, 'bottom');
});

test('maps subtitle timestamps and offset to a nonnegative seek position', () => {
  assert.equal(cueTimestampTarget(121_750, 250), 122);
  assert.equal(cueTimestampTarget(1000, -2500), 0);
  assert.equal(cueTimestampTarget(Number.NaN, 0), null);
});

test('removes parenthesized and bracketed subtitle text, including nested and full-width Japanese pairs', () => {
  assert.equal(removeBracketedSubtitleText('Hello [music] (laughing)!'), 'Hello!');
  assert.equal(removeBracketedSubtitleText('前（拍手）に[効果音]後'), '前に後');
  assert.equal(removeBracketedSubtitleText('A (outer [nested] text) B'), 'A B');
  assert.equal(removeBracketedSubtitleText('Speech 【効果音】 ［笑い］ End'), 'Speech End');
  assert.equal(removeBracketedSubtitleText('Keep this (unfinished'), 'Keep this (unfinished');
  assert.equal(removeBracketedSubtitleText('Keep this [unfinished'), 'Keep this [unfinished');
});

test('formats cue timestamps as minute and second values without milliseconds', () => {
  assert.equal(formatCueTimestamp(129_400), '02:09');
  assert.equal(formatCueTimestamp(133_800), '02:13');
  assert.equal(formatCueTimestamp(3_661_000), '61:01');
  assert.equal(formatCueTimestamp(-500), '00:00');
});
