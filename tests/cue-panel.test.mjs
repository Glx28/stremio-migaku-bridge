import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseSubtitleBrowserLayout,
  cueTimestampTarget,
  formatCueTimestamp,
  hasCapturePlaybackFinished,
  hasNativeMigakuParse,
  migakuTokenSurfaceText,
  mountCuePanel,
  normalizeSubtitleWhitespace,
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

test('pairs secondary lines only when their timing overlaps the target cue', () => {
  const rows = pairSubtitleCues([
    { text: 'Bonjour.', start: 1000, end: 2200, track: 2 },
    { text: 'Hello.', start: 1100, end: 2100, track: 3 },
    { text: 'Goodbye.', start: 2500, end: 3000, track: 3 },
    { text: 'Other target.', start: 2400, end: 2900, track: 4 },
  ], 2, 3);
  assert.deepEqual(rows, [{ id: '2:1000:2200:0', start: 1000, end: 2200, target: 'Bonjour.', secondary: 'Hello.' }]);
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
    normalizeSubtitleWhitespace('Tu es bien idiote de voyager seule\nsans la moindre préparation.'),
    'Tu es bien idiote de voyager seule sans la moindre préparation.',
  );
});

test('uses Migaku-known status for automatic targets and an explicitly clicked Migaku token', () => {
  const token = (term, status, blacklisted = false) => ({
    dataset: { mgkTerm: term, mgkKnownStatus: status },
    classList: { contains: (name) => name === '-mgk-blacklisted' && blacklisted },
  });
  const known = token('tu', 'KNOWN');
  const ignored = token('de', 'UNKNOWN', true);
  const firstUnknown = token('idiote', 'UNKNOWN');
  const laterUnknown = token('voyager', 'UNKNOWN');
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
  assert.match(source, /const parseRequests = new Map\(\)/);
  assert.match(source, /if \(!request\.visibilityDriven \|\| request\.item === active \|\| nearViewportItems\.has\(request\.item\)\) continue/);
  assert.match(source, /request\.target\.dataset\.smbMigakuParseState = 'unmounted'/);
  assert.match(source, /request\.reject\(new Error\('Cue left the Migaku parse prefetch window\.'\)\)/);
  assert.match(source, /parseRequests\.clear\(\)/);
  assert.doesNotMatch(source, /const bounds = list\.getBoundingClientRect\(\);\s+return elements\.filter\(\(item\) => \{\s+const rect = item\.card\.getBoundingClientRect\(\)/);
  assert.match(source, /activeRequests\.map\(awaitNativeMigakuParse\)/);
  assert.doesNotMatch(source, /migakuRelayRequest|renderMigakuTokenResults|EnhancedTokenProcessor_getEnhancedTokenMany/);
  assert.doesNotMatch(source, /function tokenize|Intl\.Segmenter|segmenter\.segment/);
  assert.match(source, /parseFailures\.set\(target, message\)/);
  assert.doesNotMatch(source, /option\.disabled = true/);
  assert.doesNotMatch(source, /function tokenize|Intl\.Segmenter|segmenter\.segment/);
});

test('uses the visible Migaku word rather than its comma-separated dictionary terms', () => {
  const token = {
    textContent: 'amène(amɛn)',
    querySelector: (selector) => selector === '.migaku-surface' ? { textContent: 'amène' } : null,
  };
  assert.equal(migakuTokenSurfaceText(token), 'amène');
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

test('native parse readiness requires Migaku parsed marker and word-status tokens', () => {
  const statusToken = { hasAttribute: (name) => name === 'data-mgk-known-status' };
  const makeNode = (parsed, tokens) => ({
    classList: { contains: (name) => parsed && name === '-mgk-parsed-sentence' },
    querySelectorAll: () => tokens,
  });
  assert.equal(hasNativeMigakuParse(makeNode(true, [statusToken])), true);
  assert.equal(hasNativeMigakuParse(makeNode(false, [statusToken])), false);
  assert.equal(hasNativeMigakuParse(makeNode(true, [{ hasAttribute: () => false }])), false);
});

test('uses Migaku native parsing for cue rows and promotes parsed row markup to the on-screen subtitle', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const prepareMigakuSentenceNode =/);
  assert.match(source, /uiHost\.append\(panel\)/);
  assert.match(source, /refreshOverlaySentence = \(sentence, cueId = '', force = false\) =>/);
  assert.match(source, /nextTarget\.className = 'smb-overlay-target'/);
  assert.match(source, /nextTarget\.textContent = activeOverlaySentence/);
  assert.doesNotMatch(source, /prepareMigakuSentenceNode\(nextTarget/);
  assert.match(source, /promoteParsedCueToOverlay = \(cue\) =>/);
  assert.match(source, /const nextTarget = source\.cloneNode\(true\)/);
  assert.match(source, /nextTarget\.classList\.remove\('smb-target'\)/);
  assert.match(source, /!source\?\.classList\?\.contains\('-mgk-parsed-sentence'\)/);
  assert.match(source, /source\.dataset\.smbMigakuLanguage !== migakuLanguage/);
  assert.match(source, /ensureMigakuTokens = \(item, \{ priority = false, visibilityDriven = false \} = \{\}\) =>/);
  assert.match(source, /if \(priority\) parseQueue\.unshift\(queuedRequest\)/);
  assert.match(source, /refreshOverlaySentence\(cue\?\.row\?\.target \|\| '', cue\?\.id \|\| ''\)/);
  assert.match(source, /const nextCueAfter = \(milliseconds\) =>/);
  assert.match(source, /const preparseUpcomingCue = \(cue\) =>/);
  assert.match(source, /shouldPreparseMigakuCue\(upcomingCue, time\)/);
  assert.match(source, /if \(item === active\) promoteParsedCueToOverlay\(item\)/);
  assert.doesNotMatch(source, /prewarmOverlayCue|prewarmedOverlay/);
  assert.doesNotMatch(source, /overlaySeedContainer|overlaySeeds/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \*[^}]*overflow:visible!important/);
  assert.match(source, /#stremio-migaku-subtitle-overlay \.smb-overlay-target \*[^}]*overflow:visible!important/);
  assert.match(source, /smb-parser-alert/);
  assert.match(source, /Retry Migaku parse/);
  assert.match(source, /status\.dataset\.tone === 'error'/);
  assert.match(source, /retryMigakuParsing = \(\) =>/);
  assert.match(source, /const parseItems = visibleCueItems\(\)\.filter\(\(item\) => item !== active\)/);
  assert.match(source, /if \(active\) parseItems\.unshift\(active\)/);
  assert.match(source, /visibilityDriven: item !== active && Boolean\(parserVisibilityObserver\)/);
  assert.match(source, /if \(item === active\) promoteParsedCueToOverlay\(item\)/);
  assert.match(source, /const awaitNativeMigakuParse =/);
  assert.match(source, /prepareNativeMigakuCueNode\(target, sentence, language\)/);
  assert.match(source, /new MutationObserver\(check\)/);
  assert.match(source, /const watchForLateMigakuParse = \(request\) =>/);
  assert.match(source, /String\(target\.lang \|\| ''\) === request\.language && hasNativeMigakuParse\(target\)/);
  assert.match(source, /lateParseObservers\.size >= 12/);
  assert.match(source, /window\.setTimeout\(stop, 30000\)/);
  assert.match(source, /clearLateParseObservers\(\)/);
  assert.doesNotMatch(source, /parserLanguageMismatch|selected Stremio track/);
  assert.match(source, /const parseConcurrency = 1/);
  assert.match(source, /const parseBatchSize = 4/);
  assert.match(source, /Migaku did not parse \$\{count\} subtitle cue/);
  assert.match(source, /target\.dataset\.smbMigakuParseState = 'ready'/);
  assert.doesNotMatch(source, /MigakuBridgeRelay--Send|EnhancedTokenProcessor_getEnhancedTokenMany|renderMigakuTokenResults|createElement\('ruby'\)|data-mgk-mandarin-tone/);
  assert.match(source, /new IntersectionObserver/);
  assert.match(source, /const parseLookAheadPx = Math\.round\(Math\.min\(180, Math\.max\(80,/);
  assert.match(source, /rootMargin: `\$\{parseLookAheadPx\}px 0px`/);
  assert.match(source, /\.smb-card\{[^}]*content-visibility:auto;contain-intrinsic-size:auto 120px/);
  assert.doesNotMatch(source, /pendingParseTargets|waitForMigakuSentence/);
  assert.doesNotMatch(source, /elements\.every\(/);
  assert.match(source, /let migakuLanguage = document\.getElementById\('MigakuShadowDom'\)/);
  assert.doesNotMatch(source, /getAttribute\('data-mgk-lang-selected'\) \|\| config\.targetLanguage/);
  assert.match(source, /attributeFilter: \['data-mgk-lang-selected'\]/);
  assert.match(source, /migakuDiscoveryObserver\.observe\(document\.documentElement, \{ childList: true, subtree: true \}\)/);
  assert.match(source, /migakuDiscoveryTimeout = window\.setTimeout/);
  assert.match(source, /ensureMigakuLanguageWatch\(\);/);
  assert.match(source, /second\.className = 'smb-secondary notranslate migaku-app'/);
  assert.match(source, /second\.setAttribute\('translate', 'no'\)/);
  assert.match(source, /subtitle\.textContent = showSecondary \? subtitle\.__stremioSecondaryText/);
  assert.match(source, /overlaySecondary\.textContent = showSecondary \? normalizeText\(active\?\.row\?\.secondary\)/);
  assert.match(source, /translation: requestTranslation/);
  assert.doesNotMatch(source, /prepareMigakuSentenceNode\(second,/);
  assert.match(source, /if \(config\.autoOpen\)/);
  assert.match(source, /const autoOpenRevision = \+\+panelVisibilityRevision/);
  assert.match(source, /requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => \{\s+if \(panelVisibilityRevision !== autoOpenRevision \|\| !panel\.isConnected\) return;\s+panel\.hidden = false/);
  assert.match(source, /transcriptButton\.setAttribute\('aria-label', 'Close subtitle browser'\);\s+setSplitLayout\(true\);\s+syncToolbarPosition\(\);\s+syncSubtitleOverlayPosition\(\);/);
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

test('waits for Migaku native parsing and does not synthesize token markup', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const prepareNativeMigakuCueNode =/);
  assert.match(source, /const hasNativeMigakuParse =/);
  assert.match(source, /const summarizeMigakuDomTokens =/);
  assert.match(source, /const awaitNativeMigakuParse =/);
  assert.match(source, /prepareNativeMigakuCueNode\(target, sentence, language\)/);
  assert.match(source, /new MutationObserver\(check\)/);
  assert.match(source, /summarizeMigakuDomTokens\(tokens\)/);
  assert.match(source, /const parseBatchSize = 4/);
  assert.match(source, /parseQueue\[0\]\.language === first\.language/);
  assert.match(source, /hasNativeMigakuParse\(target\)/);
  assert.doesNotMatch(source, /\.smb-target \.migaku-reading.*display:none!important/);
  assert.match(source, /migaku-token\.\-mgk-recommended \.migaku-surface/);
  assert.doesNotMatch(source, /migakuRelayRequest|EnhancedTokenProcessor_getEnhancedTokenMany|renderMigakuTokenResults|createElement\('ruby'\)|createElement\('rt'\)|setTokenData\(/);
});

test('keeps Return to current in visible toolbar only', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /toolbar\.append\(returnButton\)/);
  assert.match(source, /returnButton\.hidden = toolbar\.dataset\.visible !== 'true' \|\| panel\.hidden \|\| header\.hidden\s+\|\| !outOfSync/);
  assert.match(source, /const nearestCueAt = \(milliseconds\) =>/);
  assert.match(source, /playbackCue = next \|\| nearestCueAt\(time\)/);
  assert.match(source, /const scrollCurrent = \(\) => \{\s+const cue = playbackCue \|\| active;\s+if \(!cue \|\| panel\.hidden\) return;\s+const listBounds = list\.getBoundingClientRect\(\);/);
  assert.match(source, /if \(cueBounds\.top < listBounds\.top\) list\.scrollTop -= listBounds\.top - cueBounds\.top/);
  assert.match(source, /positionSettingsMenu\(\);\s+syncReturnButtonVisibility\(\);\s+if \(followPlayback && !panel\.hidden\) requestAnimationFrame\(scrollCurrent\)/);
  assert.match(source, /#stremio-migaku-player-toolbar \.smb-return\[hidden\]\{display:none\}/);
  assert.match(source, /returnButton\.innerHTML = '<svg viewBox="0 0 24 24"/);
  assert.match(source, /aria-label', 'Return subtitle browser to the current video cue'/);
  assert.match(source, /const cueCenter = cueBounds \? \(cueBounds\.top \+ cueBounds\.bottom\) \/ 2 : NaN/);
  assert.match(source, /const outOfSync = Boolean\(cue && !panel\.hidden && Number\.isFinite\(cueCenter\)\s+&& \(cueCenter < listBounds\.top \|\| cueCenter > listBounds\.bottom\)\)/);
  assert.match(source, /const scheduleReturnButtonVisibilitySync = \(\) => \{\s+if \(returnButtonSyncFrame\) return;\s+returnButtonSyncFrame = window\.requestAnimationFrame/);
  assert.match(source, /list\.addEventListener\('scroll', scheduleReturnButtonVisibilitySync, \{ passive: true \}\)/);
  assert.match(source, /if \(returnButtonSyncFrame\) window\.cancelAnimationFrame\(returnButtonSyncFrame\)/);
  assert.match(source, /else if \(playbackCue !== previousPlaybackCue\) syncReturnButtonVisibility\(\)/);
  assert.match(source, /syncReturnButtonVisibility\(\);\s+\};\s+const getRenderedVideoBounds/);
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
  assert.doesNotMatch(source, /toolbarButton\([^\n]*offset|\.smb-offset-control/);
});

test('labels subtitle sizing clearly, removes the text icon, and puts on-screen sizing first', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /makeSetting\('Subtitles', fontControls\)/);
  assert.match(source, /makeSetting\('Subtitle', overlayFontControls\)/);
  assert.match(source, /insertBefore\(overlayFontSetting, browserFontSetting\)/);
  assert.doesNotMatch(source, /fontLabel\.textContent = 'A'/);
  assert.match(source, /Math\.min\(180, \(subtitleFontSize/);
  assert.match(source, /Math\.min\(160, \(subtitleOverlayFontSize/);
});

test('groups large cue and timestamp controls in the right-side action stack', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /\.smb-actions\{display:flex;grid-column:2;grid-row:1;flex-direction:column;align-items:center;justify-self:end;gap:2px;width:128px/);
  assert.match(source, /\.smb-time\{display:flex;flex:0 0 auto;width:128px;min-width:128px;max-width:128px;flex-direction:column/);
  assert.match(source, /\.smb-time-jump\{display:grid;place-items:center;flex:0 0 auto;width:128px;min-width:128px;max-width:128px/);
  assert.match(source, /\.smb-time\{[^}]*font:750 28px\/1\.1/);
  assert.match(source, /\.smb-time-jump\{[^}]*white-space:nowrap;word-break:keep-all;overflow-wrap:normal/);
  assert.match(source, /data-layout-orientation="side"\] \.smb-actions\{grid-column:2;grid-row:1;justify-self:end/);
  assert.match(source, /data-layout-orientation="side"\] \.smb-time-jump\{flex-basis:auto;width:128px;min-width:128px;max-width:128px/);
  assert.doesNotMatch(source, /\.smb-time(?:-jump)?\{[^}]*flex(?:-basis)?:\s*0\s+0\s+128px/);
  assert.match(source, /data-narrow-side="true"\] \.smb-copy\{grid-column:1\/-1;grid-row:1/);
  assert.match(source, /data-narrow-side="true"\] \.smb-actions\{grid-column:2;grid-row:2;justify-self:end/);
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

test('allows test extension reload without refreshing the active Stremio stream', async () => {
  const source = await (await import('node:fs/promises')).readFile(new URL('../tools/reload-test-extension.mjs', import.meta.url), 'utf8');
  assert.match(source, /if \(args\.has\('reload-only'\)\)/);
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
  assert.match(source, /makeSetting\('Subtitle', overlayFontControls\)/);
  assert.match(source, /panel\.style\.setProperty\('--smb-target-font-size', `\$\{size\}px`\)/);
  assert.match(source, /\.smb-target \.migaku-token \.migaku-reading\{font-size:\.55em!important/);
  assert.doesNotMatch(source, /target\.querySelectorAll\([sS]{0,400}\.style\.setProperty/);
  assert.match(source, /syncBrowserCueFontSizes\(responsiveFontSize\)/);
  assert.ok(source.indexOf('const syncBrowserCueFontSizes =') < source.indexOf('if (elements.length)'),
    'layout and size controls need the font sync helper outside the parser-only block');
  assert.match(source, /overlayFontUp\.addEventListener\('click', \(\) => changeOverlaySubtitleFontSize\(2\)\)/);
  assert.match(source, /overlayFontAuto\.addEventListener\('click', resetOverlaySubtitleFontSize\)/);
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

test('uses a device-width viewport only for Stremio phone pages missing viewport metadata', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /document\.querySelector\('meta\[name="viewport"\]'\)/);
  assert.match(source, /Math\.min\(screenWidth, screenHeight\) <= 560/);
  assert.match(source, /window\.innerWidth > screenWidth \* 1\.05/);
  assert.match(source, /injectedViewportMeta\.content = 'width=device-width, initial-scale=1'/);
  assert.match(source, /injectedViewportMeta\?\.remove\(\)/);
});

test('clamps settings menu inside the mobile visual viewport and shows tap feedback', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const viewport = window\.visualViewport/);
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

test('positions dual-language overlay in scaled player coordinates with subtitle-style text', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /playerBounds\.width \/ playerRoot\.offsetWidth/);
  assert.match(source, /playerBounds\.height \/ playerRoot\.offsetHeight/);
  assert.match(source, /videoBounds\.left - playerBounds\.left \+ videoBounds\.width \/ 2\) \/ cssScaleX/);
  assert.match(source, /\(overlayBottom - playerBounds\.top\) \/ cssScaleY/);
  assert.match(source, /videoBounds\.height \* 0\.42, availableHeight\)\) \/ cssScaleY/);
  assert.match(source, /controlsBounds\.height < videoBounds\.height \* 0\.35/);
  assert.match(source, /controlsLayerHasBounds \? controlsBounds\.top : videoBounds\.bottom/);
  assert.match(source, /Math\.min\(72, Math\.max\(18,/);
  assert.match(source, /videoBounds\.height \* 0\.085/);
  assert.match(source, /Math\.max\(videoBounds\.top \+ overlayHeight \+ safeMargin, preferredBottom\)/);
  assert.doesNotMatch(source, /captionLaneGap/);
  assert.match(source, /\.smb-overlay-target \.migaku-ruby[^}]*font-size:inherit!important;line-height:inherit!important/);
  assert.match(source, /\.smb-overlay-target \.migaku-surface \*\{font-size:inherit!important;line-height:inherit!important\}/);
  assert.match(source, /\.smb-overlay-target \.migaku-surface \*/);
  assert.match(source, /attributeFilter: \['class'\], childList: true, characterData: true/);
  assert.match(source, /getPropertyPriority\('font-size'\) !== 'important'/);
  assert.match(source, /element\.style\.setProperty\('font-size', 'inherit', 'important'\)/);
  assert.match(source, /font:500 clamp\(18px,2\.5vw,40px\)\/1\.2 Arial,sans-serif[^}]*background:transparent;-webkit-text-stroke:1px #000/);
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

test('formats cue timestamps as minute and second values without milliseconds', () => {
  assert.equal(formatCueTimestamp(129_400), '02:09');
  assert.equal(formatCueTimestamp(133_800), '02:13');
  assert.equal(formatCueTimestamp(3_661_000), '61:01');
  assert.equal(formatCueTimestamp(-500), '00:00');
});
