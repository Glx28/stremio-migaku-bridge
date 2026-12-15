import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseSubtitleBrowserLayout,
  cueTimestampTarget,
  formatCueTimestamp,
  hasCapturePlaybackFinished,
  isMigakuRecommendedSentence,
  migakuTokenSurfaceText,
  migakuRecommendedFrequencyLimit,
  mountCuePanel,
  normalizeSubtitleWhitespace,
  removeBracketedSubtitleText,
  pairSubtitleCues,
  prepareMigakuSentenceNode,
  responsiveSubtitlePanelHeightPercent,
  resolveMigakuTargetToken,
  shouldSeekBeforeCueCapture,
  summarizeMigakuTokens,
} from '../extension/cue-panel.js';

test('source-based capture extracts a cue without seeking or disrupting player playback', () => {
  assert.equal(shouldSeekBeforeCueCapture('media-source'), false);
  assert.equal(shouldSeekBeforeCueCapture('tab'), true);
  assert.equal(shouldSeekBeforeCueCapture(undefined), true);
});

test('anchors Crunchyroll side panels to the player shell, outside the video layer', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /config\.platform === 'crunchyroll'[\s\S]*video\.closest\('#player-container'\)/);
  assert.match(source, /const videoLayer = video\.closest\('\[class\*="video-container"\]'\) \|\| video\.parentElement/);
});

test('restores the original playback time and state after tab-based capture', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const restorePlaybackAfterCapture = async \(video, wasPaused, activeVideo = video, originalTime = video\?\.currentTime\)/);
  assert.match(source, /const originalPlaybackTime = video\.currentTime/);
  assert.match(source, /restorePlaybackAfterCapture\(video, wasPaused, playerRoot\.querySelector\('video'\) \|\| video, originalPlaybackTime\)/);
  assert.match(source, /finally\s*\{\s*await restorePlaybackAfterCapture\(video, wasPaused, playerRoot\.querySelector\('video'\) \|\| video, originalPlaybackTime\);\s*\}/);
  assert.match(source, /const sendCaptureMessage = \(message\) => new Promise/);
  assert.match(source, /BRIDGE_MESSAGE_TIMEOUT/);
  assert.match(source, /Bridge did not respond to/);
});

test('shows a brief top-left card-created toast only after explicit save confirmation', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /if \(saved\.result\?\.saveConfirmed === true\) showCardCreatedToast\(\)/);
  assert.match(source, /<span>Card created<\/span>/);
  assert.match(source, /aria-live', 'polite'/);
  assert.match(source, /#stremio-migaku-card-created-toast\{position:absolute;z-index:5;top:max\(58px/);
  assert.match(source, /cardToastTimer = window\.setTimeout\(\(\) => \{[\s\S]{0,180}2_000\)/);
  assert.match(source, /clearTimeout\(cardToastTimer\)/);
});

test('falls back to the cue start when Stremio cannot seek into the audio pre-roll', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const seekDeadline = Date\.now\(\) \+ 2_500/);
  assert.match(source, /audioStartTime = targetTime/);
  assert.match(source, /const cueSeekDeadline = Date\.now\(\) \+ 5_000/);
  assert.match(source, /while \(video\.currentTime \* 1000 < audioEndMs \+ 80\)/);
});

test('returns injected DOM exceptions as an actionable mount result', () => {
  const previousDocument = globalThis.document;
  try {
    globalThis.document = {
      getElementById() { throw new Error('simulated DOM failure'); },
      querySelectorAll() { throw new Error('simulated DOM failure'); },
    };
    assert.deepEqual(mountCuePanel({ platform: 'stremio', rows: [] }), {
      ok: false,
      reason: 'Stremio panel mount failed: simulated DOM failure',
    });
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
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

test('normalizes subtitle line breaks so Migaku parses a wrapped cue as one sentence', () => {
  assert.equal(
    normalizeSubtitleWhitespace('Tu es bien idiote de voyager seule\nsans la moindre préparation.'),
    'Tu es bien idiote de voyager seule sans la moindre préparation.',
  );
});

test('removes balanced parenthesized and square-bracketed subtitle notes by default', () => {
  assert.equal(removeBracketedSubtitleText('Salut (rire), [musique] on y va.'), 'Salut, on y va.');
  assert.equal(removeBracketedSubtitleText('A ([nested]) B [outer (inner)] C'), 'A B C');
  assert.equal(removeBracketedSubtitleText('Keep [an unmatched note'), 'Keep [an unmatched note');
  const source = mountCuePanel.toString();
  assert.match(source, /const removeBracketedSubtitleText = \(text\) =>/);
  assert.doesNotMatch(source, /normalizeSubtitleWhitespace/);
  assert.match(source, /config\.removeBracketedSubtitleText !== false/);
  assert.match(source, /Remove bracketed subtitle text/);
  assert.match(source, /removeBracketedSubtitleText: removeBracketedText/);
  assert.match(source, /item\.row\.originalTarget/);
});

test('keeps one-line actions inline and uses one vertical start/end timestamp button for wrapped cues', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /className = 'smb-actions'/);
  assert.match(source, /\.smb-actions\{display:flex;flex:0 0 90px;align-items:center;justify-content:flex-end;gap:4px;width:90px;min-width:90px;box-sizing:border-box\}/);
  assert.match(source, /const lineTolerance = Math\.max\(4, fontSize \* 0\.45\)/);
  assert.match(source, /!lineTops\.some\(\(top\) => Math\.abs\(top - rect\.top\) <= lineTolerance\)/);
  assert.match(source, /rowLayout\.dataset\.multiline = String\(lineTops\.length > 1\)/);
  assert.match(source, /smb-row\[data-multiline=true\] \.smb-actions\{flex-direction:column/);
  assert.match(source, /panel\.dataset\.orientation = layout\.orientation/);
  assert.match(source, /smb-time\{display:flex;align-items:center[^}]*font:600 13px/);
  assert.match(source, /smb-time-jump\{[^}]*min-width:42px;min-height:30px;padding:0/);
  assert.match(source, /const makeTimestamp = \(startMilliseconds, endMilliseconds\) =>/);
  assert.match(source, /startTime\.textContent = formatTime\(startMilliseconds\)/);
  assert.match(source, /endTime\.textContent = formatTime\(endMilliseconds\)/);
  assert.match(source, /button\.append\(startTime, endTime\)/);
  assert.match(source, /\.smb-time-jump>span\{display:block;line-height:1;white-space:nowrap\}/);
  assert.match(source, /getCueTimestampTarget\(startMilliseconds, subtitleOffsetMs\)/);
  assert.match(source, /time\.append\(makeTimestamp\(row\.start, row\.end\)\)/);
  assert.doesNotMatch(source, /time\.append\(startTime, endTime\)/);
});

test('keeps apostrophe elisions unbroken in every Migaku language and subtitle surface', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const joinElisionTokens = \(root\) =>/);
  assert.match(source, /new Set\(\[\"'\", '’', 'ʼ', 'ʻ', '＇', '‘'\]\)/);
  assert.match(source, /group\.className = 'smb-elision'/);
  assert.match(source, /\.smb-target \.smb-elision[^}]*font-size:inherit!important;line-height:inherit!important/);
  assert.match(source, /joinElisionTokens\(target\)/);
  assert.match(source, /joinElisionTokens\(overlayTarget\)/);
  assert.match(source, /smb-target \.smb-elision[^}]*display:inline-block;white-space:nowrap/);
});

test('parses near-visible cues once and keeps their rendered layout stable offscreen', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /panel\.classList\.add\('migaku-app'\)/);
  assert.match(source, /const parseLookAheadPx = Math\.round\(Math\.min\(240, Math\.max\(120,/);
  assert.match(source, /const visibleCueItems = \(\) =>/);
  assert.match(source, /for \(const item of visibleCueItems\(\)\) void ensureMigakuTokens\(item\)\.catch\(\(\) => \{\}\)/);
  assert.doesNotMatch(source, /elements\.slice\(0, 12\)/);
  assert.match(source, /target\.classList\.add\('notranslate', 'migaku-app', '-mgk-ignored'\)/);
  assert.match(source, /target\.classList\.remove\('migaku-app', '-mgk-ignored'\)/);
  assert.match(source, /item\.target\.classList\.add\('migaku-app', '-mgk-ignored'\)/);
  assert.match(source, /cueLineResizeObserver\?\.observe\(item\.card\)/);
  assert.match(source, /cueLineResizeObserver\?\.unobserve\(item\.card\)/);
  assert.match(source, /target\.__smbMeasureCueLines\?\.\(\);\s*refreshCueList\(\)/);
  assert.doesNotMatch(source, /cueLineMutationObserver/);
  assert.match(source, /item\.target\.dataset\.smbMigakuParseState === 'ready'/);
  assert.doesNotMatch(source, /!entry\.isIntersecting[\s\S]{0,500}replaceChildren\(/);
  assert.doesNotMatch(source, /void ensureMigakuTokens\(active\)\.catch/);
  assert.match(source, /token\.dataset\.mgkGender = gender/);
});

test('defers Migaku relay parsing in background tabs and resumes after tab activation settles', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /if \(parseBatchInFlight \|\| !parseQueue\.length \|\| document\.visibilityState === 'hidden'\) return/);
  assert.match(source, /const resumeMigakuParseQueue = \(\) =>/);
  assert.match(source, /document\.addEventListener\('visibilitychange', resumeMigakuParseQueue\)/);
  assert.match(source, /setTimeout\(flushMigakuParseQueue, 300\)/);
  assert.match(source, /document\.removeEventListener\('visibilitychange', resumeMigakuParseQueue\)/);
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

test('summarizes Migaku token statuses without tokenizing or inferring word state', () => {
  const tokens = [
    { tokenData: { surface: '我', terms: [{ term: '我' }] }, wordInfo: { knownStatus: 'KNOWN' } },
    { tokenData: { surface: '猫', terms: [{ term: '猫' }] }, wordInfo: { knownStatus: 'UNKNOWN', tracked: true } },
    { tokenData: { surface: '猫', terms: [{ term: '猫' }] }, wordInfo: { knownStatus: 'UNKNOWN' } },
    { tokenData: { surface: '学习', terms: [{ term: '学习' }] }, wordInfo: { knownStatus: 'LEARNING' } },
    { tokenData: { surface: '!', terms: [] }, wordInfo: {} },
  ];
  assert.deepEqual(summarizeMigakuTokens(tokens), {
    unknownTerms: ['猫'], unknownCount: 1, tokenCount: 4, firstUnknownFrequency: null,
    firstUnknownHasCard: false, tracked: true, learning: true, allKnown: false, knownTokens: 4,
  });
  assert.equal(summarizeMigakuTokens([
    { tokenData: { surface: '知道', terms: [{ term: '知道' }] }, wordInfo: { knownStatus: 'KNOWN' } },
  ]).allKnown, true);
  assert.equal(summarizeMigakuTokens([
    { tokenData: { surface: '学习', terms: [{ term: '学习' }] }, wordInfo: { knownStatus: 'LEARNING' } },
  ]).allKnown, true);
});

test('matches Migaku recommended-sentence frequency and length thresholds', () => {
  assert.equal(migakuRecommendedFrequencyLimit(0), 1000);
  assert.equal(migakuRecommendedFrequencyLimit(750), 2750);
  assert.equal(migakuRecommendedFrequencyLimit(1500), 5100);
  assert.equal(migakuRecommendedFrequencyLimit(5000), 11666);
  assert.equal(migakuRecommendedFrequencyLimit(19999), 29999);
  assert.equal(migakuRecommendedFrequencyLimit(20000), Infinity);
  assert.equal(migakuRecommendedFrequencyLimit(NaN), null);
  const stats = { unknownCount: 1, tokenCount: 8, firstUnknownFrequency: 2000, firstUnknownHasCard: false };
  assert.equal(isMigakuRecommendedSentence('An appropriate subtitle sentence.', stats, 753), true);
  assert.equal(isMigakuRecommendedSentence('An appropriate subtitle sentence.', { ...stats, firstUnknownFrequency: 3000 }, 753), false);
  assert.equal(isMigakuRecommendedSentence('♪♫♬', stats, 753), false);
  assert.equal(isMigakuRecommendedSentence('An appropriate subtitle sentence.', { ...stats, firstUnknownHasCard: true }, 753), false);
  assert.equal(isMigakuRecommendedSentence('Short', { ...stats, tokenCount: 4 }, 753), false);
});

test('exposes lazy Migaku-status filters and local subtitle bookmark/selection controls', () => {
  const source = mountCuePanel.toString();
  for (const label of [
    'Show all', 'Recommended sentences', '1 Unknown word', 'Unique 1 Unknown', '1+ Unknown words',
    '2+ Unknown words', 'Tracked', 'Learning', 'All Known', 'Bookmarked',
    'Selected subtitles', 'Select filtered', 'Clear', 'Mine selected',
  ]) assert.ok(source.includes(label), `Missing subtitle-browser feature: ${label}`);
  assert.match(source, /Promise\.all\(elements\.map\(\(item\) => ensureMigakuTokens\(item\)/);
  assert.match(source, /chrome\.storage\.local\.set\(\{ \[bookmarkStorageKey\]: \[\.\.\.bookmarkedCueIds\] \}\)/);
  assert.match(source, /await item\.mineSentence\(null, true\)/);
  assert.match(source, /settleCueCapture\(\{ ok: status\.dataset\.tone === 'success'/);
  assert.doesNotMatch(source, /const visibleCount = filteredCueItems\(\)\.length/);
  assert.match(source, /info\.knownStatus/);
  assert.match(source, /WordListMgr_getKnownNumber/);
  assert.match(source, /const summarizeMigakuTokens = \(tokens\) =>/);
  assert.match(source, /const isMigakuRecommendedSentence = \(text, stats, knownWordCount\) =>/);
  assert.match(source, /request\.reject\(new Error\('Migaku returned no word tokens for this subtitle cue\.'\)\)/);
  assert.match(source, /const emptyRetries = \[\]/);
  assert.match(source, /parseQueue\.unshift\(\.\.\.emptyRetries\)/);
  assert.match(source, /request\.retryCount < parseRetryLimit/);
  assert.match(source, /parseFailures\.set\(target, message\)/);
  assert.doesNotMatch(source, /option\.disabled = true/);
  assert.doesNotMatch(source, /function tokenize|Intl\.Segmenter|segmenter\.segment/);
});

test('discards stale Migaku parse batches after language changes or panel cleanup', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /let parseGeneration = 0/);
  assert.match(source, /const generation = parseGeneration/);
  assert.match(source, /if \(generation !== parseGeneration\) return \[\]/);
  assert.match(source, /retryMigakuParsing = \(\) => \{\s*ensureMigakuLanguageWatch\(\);\s*parseGeneration \+= 1;/);
  assert.match(source, /cancelMigakuParser = \(\) => \{\s*parseGeneration \+= 1;/);
  assert.match(source, /Migaku language changed; subtitle parsing restarted\./);
});

test('keeps in-flight Migaku parse promises cached until settled', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const trimParseCache = \(\) => \{\s*if \(parseResults\.size <= 300\) return;/);
  assert.match(source, /if \(!entry\.settled\) continue/);
  assert.match(source, /cached = \{ promise: resultPromise, settled: false, generation: parseGeneration \}/);
  assert.match(source, /cached\.generation === parseGeneration\) trimParseCache\(\)/);
  assert.doesNotMatch(source, /parseResults\.delete\(parseResults\.keys\(\)\.next\(\)\.value\)/);
});

test('uses the visible Migaku word rather than its comma-separated dictionary terms', () => {
  const token = {
    textContent: 'amène(amɛn)',
    querySelector: (selector) => selector === '.migaku-surface' ? { textContent: 'amène' } : null,
  };
  assert.equal(migakuTokenSurfaceText(token), 'amène');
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

test('asks Migaku to parse using the selected learning track language', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /String\(config\.targetLanguage \|\| document\.getElementById\('MigakuShadowDom'\)/);
  assert.match(source, /config\.targetLanguage \|\| document\.getElementById\('MigakuShadowDom'\)\?\.getAttribute\('data-mgk-lang-selected'\) \|\| migakuLanguage/);
  assert.match(source, /Migaku remains responsible for parsing and all word metadata/);
});

test('serializes Migaku API parsing for visible cue rows and reuses one active on-screen subtitle node', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const prepareMigakuSentenceNode =/);
  assert.match(source, /'-mgk-processed', '-mgk-parsed-sentence', '-mgk-parsed-group'/);
  assert.match(source, /target\.classList\.toggle\('-mgk-has-unknowns', tokenStats\.unknownCount > 0\)/);
  assert.match(source, /uiHost\.append\(panel\)/);
  assert.match(source, /refreshOverlaySentence = \(sentence\) =>/);
  assert.match(source, /const nextTarget = document\.createElement\('span'\)/);
  assert.match(source, /refreshOverlaySentence\(cue\?\.row\?\.target \|\| ''\)/);
  assert.doesNotMatch(source, /overlaySeedContainer|overlaySeeds/);
  assert.match(source, /#stremio-migaku-cue-browser \.smb-target \*[^}]*overflow:visible!important/);
  assert.match(source, /#stremio-migaku-subtitle-overlay \.smb-overlay-target \*[^}]*overflow:visible!important/);
  assert.match(source, /smb-parser-alert/);
  assert.match(source, /Retry Migaku parse/);
  assert.match(source, /status\.dataset\.tone === 'error'/);
  assert.match(source, /retryMigakuParsing = \(\) =>/);
  assert.match(source, /EnhancedTokenProcessor_getEnhancedTokenMany/);
  assert.match(source, /MigakuBridgeRelay--Send/);
  assert.doesNotMatch(source, /Migaku language mismatch|config\.targetLanguage \|\| ''\)\s*;\s*if \(subtitleLanguage/);
  assert.match(source, /const language = String\(config\.targetLanguage \|\| document\.getElementById\('MigakuShadowDom'\)/);
  assert.match(source, /const parseBatchSize = 2/);
  assert.match(source, /const parseRetryLimit = 2/);
  assert.match(source, /const parseBatchDelayMs = 40/);
  assert.match(source, /request\.retryCount < parseRetryLimit/);
  assert.match(source, /Migaku did not parse \$\{count\} subtitle cue/);
  assert.match(source, /target\.dataset\.smbMigakuParseState = 'ready'/);
  assert.match(source, /new IntersectionObserver/);
  assert.match(source, /const parseLookAheadPx = Math\.round\(Math\.min\(240, Math\.max\(120,/);
  assert.match(source, /\(list\.clientHeight \|\| window\.visualViewport\?\.height \|\| window\.innerHeight \|\| 800\) \* 0\.16/);
  assert.match(source, /rootMargin: `\$\{parseLookAheadPx\}px 0px`/);
  assert.match(source, /content-visibility:auto;contain-intrinsic-size:auto 120px/);
  assert.doesNotMatch(source, /pendingParseTargets|waitForMigakuSentence/);
  assert.doesNotMatch(source, /elements\.every\(/);
  assert.match(source, /let migakuLanguage = String\(config\.targetLanguage \|\| document\.getElementById\('MigakuShadowDom'\)/);
  assert.match(source, /const selectedLanguage = String\(config\.targetLanguage \|\| host\?\.getAttribute\('data-mgk-lang-selected'\)/);
  assert.match(source, /attributeFilter: \['data-mgk-lang-selected'\]/);
  assert.match(source, /migakuDiscoveryObserver\.observe\(document\.documentElement, \{ childList: true, subtree: true \}\)/);
  assert.match(source, /migakuDiscoveryTimeout = window\.setTimeout/);
  assert.match(source, /ensureMigakuLanguageWatch\(\);/);
  assert.match(source, /second\.className = 'smb-secondary notranslate'/);
  assert.match(source, /second\.setAttribute\('translate', 'no'\)/);
  assert.match(source, /subtitle\.textContent = showSecondary \? subtitle\.__stremioSecondaryText/);
  assert.match(source, /overlaySecondary\.textContent = showSecondary \? normalizeText\(active\?\.row\?\.secondary\)/);
  assert.match(source, /translation: requestTranslation/);
  assert.doesNotMatch(source, /prepareMigakuSentenceNode\(second,/);
  assert.match(source, /if \(config\.autoOpen\)/);
});

test('renders Migaku readings and Mandarin tone metadata only for supported learning languages', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const supportsReadings = \['zh', 'cmn', 'yue', 'ja'\]\.includes\(languageBase\)/);
  assert.match(source, /if \(supportsReadings\) \{\s+token\.dataset\.mgkTermReading = readings\.join\(','\)/);
  assert.match(source, /if \(primaryTerm\.surfaceReading\) token\.dataset\.mgkSurfaceReading/);
  assert.match(source, /createElement\('ruby'\)|createElement\('rt'\)/);
  assert.match(source, /const toneAttribute = languageBase === 'yue' \? 'mgkCantoneseTone'/);
  assert.match(source, /span\.dataset\[toneAttribute\] = toneNumbers\[index\]/);
  assert.match(source, /token\.dataset\.mgkPitch\s*=\s*pitch\.replace\(/);
  assert.match(source, /surfaceNode\.className = `migaku-surface\$\{isChinese \? ' -mgk-cn-fragment' : ''\}`/);
  assert.match(source, /data-smb-hide-coloring=true\] \.smb-target \.migaku-token:not\(\[data-smb-recommended-word=true\]\) \*/);
  assert.match(source, /\.smb-target \.migaku-reading.*display:none!important/);
  assert.match(source, /\.smb-overlay-target \.migaku-reading/);
  assert.match(source, /else surfaceNode\.textContent = surface/);
});

test('keeps Return to current in visible toolbar only', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /toolbar\.append\(returnButton\)/);
  assert.match(source, /returnButton\.hidden = toolbar\.dataset\.visible !== 'true' \|\| panel\.hidden \|\| header\.hidden\s+\|\| followPlayback \|\| !\(playbackCue \|\| active\)/);
  assert.match(source, /positionSettingsMenu\(\);\s+syncReturnButtonVisibility\(\);\s+if \(followPlayback && !panel\.hidden\) requestAnimationFrame\(scrollCurrent\)/);
  assert.match(source, /const nearestCueAt = \(milliseconds\) =>/);
  assert.match(source, /playbackCue = next \|\| nearestCueAt\(time\)/);
  assert.match(source, /scrollCurrent = \(\) => \(playbackCue \|\| active\)\?\.card\.scrollIntoView\(\{ block: 'nearest', behavior: 'auto' \}\)/);
  assert.match(source, /if \(next !== active\) setActiveCue\(next\);\s+else if \(followPlayback && !next && playbackCue && playbackCue !== previousPlaybackCue\) scrollCurrent\(\)/);
  assert.match(source, /if \(followPlayback\) requestAnimationFrame\(\(\) => requestAnimationFrame\(scrollCurrent\)\)/);
  assert.match(source, /#stremio-migaku-player-toolbar \.smb-return\[hidden\]\{display:none\}/);
  assert.doesNotMatch(source, /smb-follow/);
});

test('does not add a toolbar control to hide the subtitle-browser header', () => {
  const source = mountCuePanel.toString();
  assert.doesNotMatch(source, /hideHeader|edgeRestore|hideSubtitleBrowserHeader|Hide subtitle browser header|Show subtitle browser header/);
  assert.match(source, /transcriptButton\.addEventListener\('click'/);
  assert.match(source, /const closePanel = \(\) =>/);
});

test('mobile panel uses letterbox area and viewport-relative subtitle sizes', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const letterboxSpaceBelow = Math\.max\(0, viewportHeight - renderedVideoHeight\)/);
  assert.match(source, /letterboxSpaceBelow - Math\.max\(48, viewportHeight \* 0\.06\)/);
  assert.match(source, /bounds\.width \* 0\.085/);
  assert.match(source, /const responsiveFontSize = preferredFontSize/);
  assert.doesNotMatch(source, /Math\.max\(20, Math\.min\(32, bounds\.width \* 0\.085\)\)/);
  assert.match(source, /--smb-secondary-font-size/);
  assert.match(source, /\.smb-target \.migaku-token,#stremio-migaku-cue-browser \.smb-target \.migaku-token \*\{font-size:inherit!important;line-height:inherit!important\}/);
  assert.match(source, /fontDown\.addEventListener\('click', \(\) => \{ changeSubtitleFontSize\(-2\); refreshCueLineLayouts\(\); \}\)/);
  assert.match(source, /fontUp\.addEventListener\('click', \(\) => \{ changeSubtitleFontSize\(2\); refreshCueLineLayouts\(\); \}\)/);
  assert.match(source, /fontValue\.textContent = subtitleFontSize \+ 'px'/);
  assert.match(source, /cueListRefreshFrame = window\.requestAnimationFrame/);
  assert.match(source, /const refreshRecommendedWord = \(item\) =>/);
  assert.match(source, /if \(item\) refreshRecommendedWord\(item\)/);
  assert.match(source, /const originalControlsLayout = layoutBaseline\.get\(controlBarLayer\)/);
  assert.match(source, /for \(const property of \['top', 'bottom'\]\)/);
});

test('lets full-cue audio finish at slow playback rates while retaining stall and hard limits', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const maxCaptureWallMs = 20 \* 60_000/);
  assert.match(source, /const captureStallAllowanceMs = 120_000/);
  assert.match(source, /const initialPlaybackGraceMs = 10_000/);
  assert.match(source, /audioEndMs - lastMediaTimeMs\) \/ currentPlaybackRate/);
  assert.match(source, /if \(playbackRate !== currentPlaybackRate\)/);
  assert.match(source, /window\.setTimeout\(resolve, 250\)/);
  assert.doesNotMatch(source, /Math\.min\(60_000, Math\.max\(12_000, \(audioEndMs - audioStartMs\) \* 4/);
});

test('uses long press selection, bulk bookmarks, wide cue rows, and recommended-word highlight', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /holdTimer = window\.setTimeout/);
  assert.match(source, /cueItem\.selected = !cueItem\.selected/);
  assert.match(source, /\}, 520\);/);
  assert.match(source, /toolbarButton\('bookmark', 'Bookmark selected subtitles'/);
  assert.match(source, /for \(const item of selectedItems\) bookmarkedCueIds\.add\(item\.id\)/);
  assert.match(source, /grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(source, /smb-row\[data-multiline=true\] \.smb-actions\{flex-direction:column/);
  assert.match(source, /data-smb-recommended-word=true/);
  assert.doesNotMatch(source, /className = 'smb-cue-select'|className = 'smb-bookmark'/);
});

test('hides Migaku IPA outside Chinese and Japanese even when Migaku injects readings late', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const readingsAllowed = \['zh', 'cmn', 'yue', 'ja'\]\.includes\(language\)/);
  assert.match(source, /root\.dataset\.smbHideReading = String\(!readingsAllowed \|\| prefs\?\.\[language\]\?\.\[surface\]\?\.reading === true\)/);
  assert.match(source, /data-smb-hide-reading=true\] \.smb-target \.migaku-reading/);
});

test('offers language-specific Migaku display controls independently for both subtitle surfaces', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /zh: \[\['Learning status', 'status'\], \['Pinyin', 'reading'\], \['Word translations', 'translation'\], \['Tone coloring', 'coloring'\]\]/);
  assert.match(source, /ja: \[\['Learning status', 'status'\], \['Furigana', 'reading'\], \['Word translations', 'translation'\], \['Pitch coloring', 'coloring'\]\]/);
  assert.match(source, /fr: \[\['Learning status', 'status'\], \['Word translations', 'translation'\], \['Gender coloring', 'coloring'\]\]/);
  assert.match(source, /displaySummary\.textContent = 'Migaku display'/);
  assert.match(source, /smb-display-settings\{[^}]*border-top:1px solid #584574;border-bottom:1px solid #584574/);
  assert.match(source, /smb-display-settings>summary:before\{content:'▶'/);
  assert.match(source, /smb-display-settings\[open\]>summary:before\{content:'▼'/);
  assert.match(source, /smb-display-settings>summary::-webkit-details-marker\{display:none\}/);
  assert.match(source, /header\.innerHTML = '<span>Display item<\/span><span>On-screen subtitle<\/span><span>Subtitle browser<\/span>'/);
  assert.match(source, /for \(const surface of \['overlay', 'browser'\]\)/);
  assert.match(source, /const next = \{ \.\.\.current, \[language\]: \{ \.\.\.\(current\[language\] \|\| \{\}\), \[surface\]: \{ \.\.\.\(current\[language\]\?\.\[surface\] \|\| \{\}\), \[feature\]: !input\.checked \} \} \}/);
  assert.match(source, /chrome\.storage\.local\.set\(\{ migakuDisplayIgnore: next \}\)/);
});

test('keeps Stremio focused during card creation by default and exposes an opt-in setting', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /openMigakuAfterCreate: false/);
  assert.match(source, /makeSetting\('Open Migaku after card creation', openMigakuAfterCreateInput, true\)/);
  assert.match(source, /openAfterCreate: \(await chrome\.storage\.local\.get\(\{ openMigakuAfterCreate: false \}\)\)\.openMigakuAfterCreate === true/);
});

test('clamps settings menu inside the mobile visual viewport and shows tap feedback', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const viewport = window\.visualViewport/);
  assert.match(source, /const rootRect = uiHost\.getBoundingClientRect\(\)/);
  assert.match(source, /const anchor = settingsMenu\.dataset\.anchor === 'browser' \? moreSettingsButton : settingsButton/);
  assert.match(source, /anchorRect\.left \+ anchorRect\.width \/ 2 - menuWidth \/ 2/);
  assert.match(source, /viewportLeft \+ viewportWidth - menuWidth - 8/);
  assert.match(source, /viewportTop \+ viewportHeight - 8/);
  assert.match(source, /overflow-y:auto;overscroll-behavior:contain/);
  assert.match(source, /settingsMenu\.style\.transform = 'none'/);
  assert.match(source, /settingsMenu\.style\.maxHeight = `\$\{maxHeight\}px`/);
  assert.match(source, /#stremio-migaku-player-settings button:active\{transform:scale\(/);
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
  assert.match(source, /Math\.min\(40, Math\.max\(12,/);
  assert.match(source, /videoBounds\.height \* 0\.065/);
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

test('uses a side rail in short landscape so panel controls leave room for cue rows', () => {
  const layout = chooseSubtitleBrowserLayout({
    width: 915, height: 412, videoWidth: 1920, videoHeight: 1080,
  });
  assert.equal(layout.orientation, 'side');
  assert.ok(layout.sideWidth >= 200);
  assert.match(mountCuePanel.toString(), /orientationMode === 'auto' && orientation === 'bottom'[\s\S]*viewportWidth > viewportHeight && viewportHeight <= 560[\s\S]*requestedBottomHeight < 180/);
});

test('uses a larger default subtitle panel in phone portrait and preserves explicit sizing', () => {
  assert.equal(responsiveSubtitlePanelHeightPercent({ width: 412, height: 915 }), 50);
  assert.equal(responsiveSubtitlePanelHeightPercent({ width: 915, height: 412 }), 30);
  assert.equal(responsiveSubtitlePanelHeightPercent({ width: 1440, height: 900 }), 30);
  assert.equal(responsiveSubtitlePanelHeightPercent({ width: 412, height: 915, storedHeight: 34 }), 34);
  assert.equal(responsiveSubtitlePanelHeightPercent({ width: 412, height: 915, storedHeight: 90 }), 65);
  const source = mountCuePanel.toString();
  assert.match(source, /const effectivePanelHeightPercent = hasCustomPanelHeight[\s\S]*viewportWidth <= 560 && viewportHeight > viewportWidth \? 50 : 30/);
  assert.match(source, /if \(!hasCustomPanelHeight\)[\s\S]*hasCustomPanelHeight = true/);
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

test('stacks the Bridge panel above Migaku in-page chrome while Migaku stays above the page', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /z-index:2147483647;pointer-events:none;overflow:visible;isolation:isolate/);
  assert.match(source, /migakuShadowHost\.style\.setProperty\('z-index', '2147483646', 'important'\)/);
  assert.doesNotMatch(source, /setProperty\('z-index', '2147483647', 'important'\)/);
  assert.match(source, /migakuShadowHost\.style\.setProperty\('overflow', 'visible', 'important'\)/);
});

test('retry Migaku parse clears stale parsed-sentence markers before re-parsing', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /item\.target\.classList\.remove\('-mgk-processed', '-mgk-parsed-sentence', '-mgk-parsed-group', '-mgk-has-unknowns', '-mgk-has-unknown-readings'\)/);
  assert.match(source, /item\.target\.classList\.add\('migaku-app', '-mgk-ignored'\)/);
});

test('normalizes Migaku language codes that use underscore separators', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const languageBase = \(language\) => \{/);
  assert.match(source, /replace\(\/_\/g, '-'\)/);
});

test('renders Migaku token metadata only from data Migaku supplies', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /if \(info\.tracked === true\) token\.setAttribute\('data-mgk-tracking', 'true'\)/);
  assert.match(source, /if \(info\.secondary\) token\.dataset\.mgkSecondary = String\(info\.secondary\)/);
  assert.match(source, /if \(Number\.isFinite\(entry\?\.frequency\)\) token\.dataset\.mgkFreq = String\(entry\.frequency\)/);
  assert.match(source, /if \(info\.freqStars\) token\.dataset\.mgkFreqStars = String\(info\.freqStars\)/);
  assert.match(source, /if \(data\.unrecognized === true\) token\.classList\.add\('-mgk-blacklisted'\)/);
  assert.doesNotMatch(source, /dataset\.mgkTracked = String/);
  assert.doesNotMatch(source, /dataset\.mgkHasCard = String/);
  assert.doesNotMatch(source, /dataset\.mgkFreq = String\(info\.freq/);
  assert.doesNotMatch(source, /freqStars \|\| 'none'/);
});

test('keeps responsive cue text size stable across panel open states', () => {
  const source = mountCuePanel.toString();
  const layoutStart = source.indexOf('const setSplitLayout = (opened) => {');
  assert.ok(layoutStart > -1);
  const closedBranch = source.indexOf('if (!opened) {', layoutStart);
  const autoFontSize = source.indexOf('const autoFontSize =', layoutStart);
  assert.ok(closedBranch > autoFontSize, 'responsive font sizing must run before the closed-panel branch');
  assert.match(source.slice(closedBranch, closedBranch + 700), /panel\.style\.cssText = responsiveTextStyle;/);
  assert.doesNotMatch(source.slice(layoutStart, layoutStart + 1200), /panel\.style\.cssText = ''/);
});
