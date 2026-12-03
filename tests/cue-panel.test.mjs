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
  pairSubtitleCues,
  prepareMigakuSentenceNode,
  resolveMigakuTargetToken,
  shouldSeekBeforeCueCapture,
  summarizeMigakuTokens,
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

test('serializes Migaku API parsing for visible cue rows and reuses one active on-screen subtitle node', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const prepareMigakuSentenceNode =/);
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
  assert.doesNotMatch(source, /parserLanguageMismatch|selected Stremio track/);
  assert.match(source, /const parseBatchSize = 8/);
  assert.match(source, /const parseRetryLimit = 2/);
  assert.match(source, /const parseBatchDelayMs = 40/);
  assert.match(source, /request\.retryCount < parseRetryLimit/);
  assert.match(source, /Migaku did not parse \$\{count\} subtitle cue/);
  assert.match(source, /target\.dataset\.smbMigakuParseState = 'ready'/);
  assert.match(source, /new IntersectionObserver/);
  assert.match(source, /const parseLookAheadPx = Math\.round\(Math\.min\(480, Math\.max\(120,/);
  assert.match(source, /rootMargin: `\$\{parseLookAheadPx\}px 0px`/);
  assert.match(source, /content-visibility:auto;contain-intrinsic-size:auto 120px/);
  assert.doesNotMatch(source, /pendingParseTargets|waitForMigakuSentence/);
  assert.doesNotMatch(source, /elements\.every\(/);
  assert.match(source, /let migakuLanguage = document\.getElementById\('MigakuShadowDom'\)/);
  assert.doesNotMatch(source, /getAttribute\('data-mgk-lang-selected'\) \|\| config\.targetLanguage/);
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

test('renders Migaku token surfaces without synthetic readings and keeps Return to current in visible toolbar only', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /token\.dataset\.mgkTermReading = readings\.join\(','\)/);
  assert.doesNotMatch(source, /token\.dataset\.mgkSurfaceReading/);
  assert.doesNotMatch(source, /createElement\('ruby'\)|createElement\('rt'\)/);
  assert.match(source, /\.smb-target \.migaku-reading.*display:none!important/);
  assert.match(source, /\.smb-overlay-target \.migaku-reading/);
  assert.match(source, /surfaceNode\.textContent = surface/);
  assert.match(source, /toolbar\.append\(returnButton\)/);
  assert.match(source, /returnButton\.hidden = toolbar\.dataset\.visible !== 'true' \|\| followPlayback \|\| !active/);
  assert.match(source, /#stremio-migaku-player-toolbar \.smb-return\[hidden\]\{display:none\}/);
  assert.doesNotMatch(source, /smb-follow/);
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
  assert.match(source, /fontDown\.addEventListener\('click', \(\) => changeSubtitleFontSize\(-2\)\)/);
  assert.match(source, /fontUp\.addEventListener\('click', \(\) => changeSubtitleFontSize\(2\)\)/);
  assert.match(source, /fontValue\.textContent = subtitleFontSize \+ 'px'/);
  assert.match(source, /cueListRefreshFrame = window\.requestAnimationFrame/);
  assert.match(source, /const refreshRecommendedWord = \(item\) =>/);
  assert.match(source, /if \(item\) refreshRecommendedWord\(item\)/);
  assert.match(source, /const originalControlsLayout = layoutBaseline\.get\(controlBarLayer\)/);
  assert.match(source, /for \(const property of \['top', 'bottom'\]\)/);
});

test('uses long press selection, bulk bookmarks, wide cue rows, and recommended-word highlight', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /holdTimer = window\.setTimeout/);
  assert.match(source, /cueItem\.selected = !cueItem\.selected/);
  assert.match(source, /\}, 520\);/);
  assert.match(source, /toolbarButton\('bookmark', 'Bookmark selected subtitles'/);
  assert.match(source, /for \(const item of selectedItems\) bookmarkedCueIds\.add\(item\.id\)/);
  assert.match(source, /grid-template-columns:minmax\(0,1fr\) 44px 62px/);
  assert.match(source, /data-smb-recommended-word=true/);
  assert.doesNotMatch(source, /className = 'smb-cue-select'|className = 'smb-bookmark'/);
});

test('clamps settings menu inside the mobile visual viewport and shows tap feedback', () => {
  const source = mountCuePanel.toString();
  assert.match(source, /const viewport = window\.visualViewport/);
  assert.match(source, /viewportLeft \+ viewportWidth - menuWidth - 8/);
  assert.match(source, /viewportTop \+ viewportHeight - menuHeight - 8/);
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
