import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
const serviceWorker = fs.readFileSync(path.join(root, 'extension/service-worker.js'), 'utf8');
const cuePanel = fs.readFileSync(path.join(root, 'extension/cue-panel.js'), 'utf8');
const popupSource = fs.readFileSync(path.join(root, 'extension/popup.js'), 'utf8');
const contentBridge = fs.readFileSync(path.join(root, 'extension/content-bridge.js'), 'utf8');
const offscreenSource = fs.readFileSync(path.join(root, 'extension/offscreen.js'), 'utf8');

test('manifest uses the popup, saved language preferences, and optional subtitle-host access', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.ok(fs.existsSync(path.join(root, 'extension', manifest.action.default_popup)));
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'tabCapture', 'offscreen']);
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert.equal(manifest.optional_permissions, undefined);
  assert.deepEqual(manifest.host_permissions, ['https://web.stremio.com/*', 'https://study.migaku.com/*']);
  assert.deepEqual(manifest.content_scripts, [{
    matches: ['https://web.stremio.com/*'],
    js: ['content-bridge.js'],
    run_at: 'document_start',
  }]);
  assert.deepEqual(manifest.background, { service_worker: 'service-worker.js', type: 'module' });
});

test('cleans Migaku parsing from app UI from document start while preserving Bridge subtitle targets', () => {
  assert.match(contentBridge, /new MutationObserver\(\(records\) =>/);
  assert.match(contentBridge, /migakuScopeObserver\.observe\(document/);
  assert.match(contentBridge, /\.smb-target,\.smb-overlay-target,#MigakuShadowDom/);
  assert.match(contentBridge, /group\.dataset\.smbIgnoreMigaku = 'true'/);
  assert.match(contentBridge, /restorePlainText\(group\)/);
  assert.match(contentBridge, /document\.addEventListener\('DOMContentLoaded', processExistingGroups/);
});

test('keeps popup header compact and omits redundant route explanation', () => {
  const popupHtml = fs.readFileSync(path.join(root, 'extension/popup.html'), 'utf8');
  const popupCss = fs.readFileSync(path.join(root, 'extension/popup.css'), 'utf8');
  assert.match(popupHtml, /class="brand-name">Stremio Migaku Bridge</);
  assert.doesNotMatch(popupHtml, /STREMIO \+ MIGAKU|Subtitle learning|destination-status/);
  assert.doesNotMatch(popupCss, /\.route\{/);
  assert.doesNotMatch(popupSource, /destination-status/);
});

test('keeps popup within narrow mobile viewports while retaining desktop width', () => {
  const popupCss = fs.readFileSync(path.join(root, 'extension/popup.css'), 'utf8');
  assert.match(popupCss, /body\{width:680px;min-width:680px/);
  assert.match(popupCss, /@media\(max-device-width:720px\)\{body\{width:min\(680px,100vw\);min-width:0;max-width:100vw\}/);
});

test('shows the click-pointer toolbar state until tab capture is ready', () => {
  assert.match(serviceWorker, /needed:\s*\{\s*'16': 'icons\/action-click-16\.png', '32': 'icons\/action-click-32\.png'\s*\}/);
  assert.match(serviceWorker, /needed: 'Click Stremio Migaku Bridge to enable recording'/);
  assert.match(serviceWorker, /if \(!isSupportedVideoPage\(tab\.url \|\| ''\)\) throw new Error\('Open a supported video stream first\.'\)/);
  assert.match(serviceWorker, /const isPlayer = tab && isSupportedVideoPage\(tab\.url \|\| ''\)/);
  assert.match(serviceWorker, /function isSupportedVideoSender\(sender\)/);
  assert.doesNotMatch(serviceWorker, /isStremioSender/);
  assert.match(serviceWorker, /ready: 'Sentence recording ready for this video'/);
  assert.match(popupSource, /!isSupportedVideoPage\(activeTab\.url \|\| ''\)/);
  assert.match(serviceWorker, /chrome\.action\.setIcon\(/);
  assert.match(serviceWorker, /status\.running \? 'ready' : 'needed'/);
  assert.ok(fs.existsSync(path.join(root, 'extension/icons/action-click-16.png')));
  assert.ok(fs.existsSync(path.join(root, 'extension/icons/action-click-32.png')));
});

test('connects Crunchyroll track and provider subtitle choices to the shared mining flow', () => {
  assert.match(popupSource, /initializeCrunchyroll\(\)/);
  assert.match(popupSource, /url\.hostname === 'www\.crunchyroll\.com'/);
  assert.match(popupSource, /readExposedTextTracks/);
  assert.match(popupSource, /searchJimakuSubtitles/);
  assert.match(popupSource, /searchSubdlSubtitles/);
  assert.match(popupSource, /downloadSubtitleCandidate/);
  assert.match(popupSource, /readUploadedSubtitleFile/);
  assert.match(popupSource, /virtualText: serializeTextTrackCuesToVtt\(track\.cues\)/);
  assert.match(popupSource, /if \(runtimeKind === 'stremio'\) await rememberSelectedTracks\(\)/);
  assert.match(serviceWorker, /isSupportedVideoOrigin\(sender\.tab\?\.url \|\| ''\)/);
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(fs.readFileSync(path.join(root, 'extension/popup.html'), 'utf8').includes('id="provider-tools"'));
});

test('defers provider subtitle download and host permission until Start learning', () => {
  const assignStart = popupSource.indexOf('async function assignProviderCandidate(role)');
  const assignEnd = popupSource.indexOf('\nasync function initializeStremio()', assignStart);
  const assign = popupSource.slice(assignStart, assignEnd);
  assert.match(assign, /providerCandidate: candidate/);
  assert.match(assign, /downloadPending: true/);
  assert.doesNotMatch(assign, /permissions\.request|downloadSubtitleCandidate/);

  const requestStart = popupSource.indexOf('async function requestSelectedAccess(');
  const requestEnd = popupSource.indexOf('\nasync function prepareSelectedTracks', requestStart);
  assert.match(popupSource.slice(requestStart, requestEnd), /subtitleCandidatePermissionOrigin\(track\.providerCandidate\)/);

  const loadStart = popupSource.indexOf('async function loadSelectedTracks(');
  const loadEnd = popupSource.indexOf('\nasync function initialize()', loadStart);
  const load = popupSource.slice(loadStart, loadEnd);
  assert.ok(load.indexOf('requestSelectedAccess(') < load.indexOf('downloadSubtitleCandidate('));
  assert.match(load, /await Promise\.all\(selected\.map\(async \(track, position\)/);
  assert.match(load, /virtualText: downloaded\.text/);
});

test('captures the selected frame first, then records padded cue audio from the lead-in through the tail', () => {
  const screenshotStart = serviceWorker.indexOf("type: 'offscreen-crop-screenshot'");
  const beginEnd = serviceWorker.indexOf("if (message?.type === 'start-cue-audio')");
  const audioStart = serviceWorker.indexOf("type: 'offscreen-start-cue-audio'");
  assert.ok(screenshotStart >= 0 && beginEnd > screenshotStart && audioStart > beginEnd);
  assert.match(serviceWorker, /audioStartMs > message\.startMs/);
  assert.match(serviceWorker, /audioEndMs < message\.endMs/);
  assert.match(serviceWorker, /frameMs: message\.startMs/);

  const captureSource = cuePanel.toString();
  assert.match(captureSource, /row\.audioWindow \|\| \{ startMs: row\.start, endMs: row\.end \}/);
  assert.match(captureSource, /audioWindow\.startMs \+ subtitleOffsetMs/);
  assert.match(captureSource, /audioWindow\.endMs \+ subtitleOffsetMs/);
  assert.match(captureSource, /let audioStartTime = audioStartMs \/ 1000/);
  assert.match(captureSource, /video\.currentTime \* 1000 < audioEndMs \+ 80/);
});

test('uses a Migaku-accepted recorder format and preserves asynchronous encoder failures', () => {
  const audioFormat = fs.readFileSync(path.join(root, 'extension/migaku-audio-format.js'), 'utf8');
  assert.match(audioFormat, /audio\/webm;codecs=opus/);
  assert.match(offscreenSource, /audioRecorder\.addEventListener\('error'/);
  assert.match(offscreenSource, /Stremio sentence audio recorder failed:/);
});

test('starts Migaku Memory loading after frame capture while cue audio is still pending', () => {
  const captureStart = serviceWorker.indexOf("if (message?.type === 'begin-cue-capture')");
  const warmCreator = serviceWorker.indexOf('warmMigakuMemoryTab(chrome)', captureStart);
  const audioStart = serviceWorker.indexOf("if (message?.type === 'start-cue-audio')");
  assert.ok(captureStart >= 0 && warmCreator > captureStart && audioStart > warmCreator);
  assert.match(serviceWorker, /void warmMigakuMemoryTab\(chrome\)\.catch\(\(\) => \{\}\)/);
});

test('checks Migaku queue before the Mine button starts sentence capture', () => {
  const mineStart = cuePanel.indexOf('cueItem.mineSentence = async');
  const mineEnd = cuePanel.indexOf("mine.addEventListener('click'", mineStart);
  const mineFlow = cuePanel.slice(mineStart, mineEnd);
  assert.ok(mineStart >= 0 && mineEnd > mineStart);
  assert.ok(mineFlow.indexOf("type: 'preflight-migaku-card'") < mineFlow.indexOf('requestCueCapture('));
  assert.match(mineFlow, /Card capture blocked before recording:/);
  assert.match(serviceWorker, /if \(message\?\.type === 'preflight-migaku-card'\)/);
  assert.match(serviceWorker, /preflightMigakuCard\(message\.card, chrome\)/);
});

test('keeps visible subtitle-browser controls large and wired to their actions', () => {
  assert.match(cuePanel, /#stremio-migaku-player-settings button\{[^}]*width:48px!important;height:48px!important;min-width:48px!important;min-height:48px!important/);
  assert.match(cuePanel, /#stremio-migaku-cue-browser \.smb-close,#stremio-migaku-cue-browser \.smb-more-settings\{[^}]*width:48px!important;height:48px!important/);
  assert.match(cuePanel, /#stremio-migaku-player-toolbar button\{width:48px;height:48px;min-width:48px;min-height:48px/);
  assert.doesNotMatch(cuePanel, /edge-restore|smb-hide-header|hideSubtitleBrowserHeader|Hide subtitle browser header/);
  assert.match(cuePanel, /\.smb-mine\{[^}]*width:44px;height:44px;min-width:44px;min-height:44px/);
  assert.match(cuePanel, /\.smb-time-jump\{[^}]*min-width:42px;min-height:30px;padding:0/);
  assert.match(cuePanel, /\.smb-time\{[^}]*font:600 13px/);
  assert.match(cuePanel, /orientationInput\.addEventListener\('change'/);
  assert.match(cuePanel, /\['auto', 'horizontal', 'vertical'\]/);
  assert.match(cuePanel, /fontDown\.addEventListener\('click', \(\) => \{ changeSubtitleFontSize\(-2\); refreshCueLineLayouts\(\); \}\)/);
  assert.match(cuePanel, /fontUp\.addEventListener\('click', \(\) => \{ changeSubtitleFontSize\(2\); refreshCueLineLayouts\(\); \}\)/);
  assert.match(cuePanel, /widthDown\.addEventListener\('click', \(\) => changePanelWidth\(-32\)\)/);
  assert.match(cuePanel, /widthUp\.addEventListener\('click', \(\) => changePanelWidth\(32\)\)/);
  assert.match(cuePanel, /heightDown\.addEventListener\('click', \(\) => changePanelHeight\(-5\)\)/);
  assert.match(cuePanel, /heightUp\.addEventListener\('click', \(\) => changePanelHeight\(5\)\)/);
  assert.match(cuePanel, /close\.addEventListener\('click'/);
  assert.match(cuePanel, /const closePanel = \(\) =>/);
});

test('provider key and assigned subtitle status have visible missing and success states', () => {
  const popupHtml = fs.readFileSync(path.join(root, 'extension/popup.html'), 'utf8');
  const popupCss = fs.readFileSync(path.join(root, 'extension/popup.css'), 'utf8');
  assert.match(popupHtml, /<section id="provider-keys"/);
  assert.doesNotMatch(popupHtml, /<details[^>]*provider-keys/);
  assert.match(popupHtml, /id="provider-key-action"[^>]*data-state="missing">Add Jimaku API key/);
  assert.match(popupHtml, /id="save-provider-keys"[^>]*>Save API keys/);
  assert.match(popupCss, /provider-key-field\[data-state="missing"\] input\{[^}]*border-color:#df526c/);
  assert.match(popupCss, /provider-key-field\[data-state="present"\] input\{[^}]*border-color:#3aa86c/);
  assert.match(popupCss, /#assign-provider-target\[data-assigned="true"\][^}]*background:#125a38/);
  assert.match(popupSource, /provider-key-action/);
  assert.match(popupSource, /savedProviderKeys = \{/);
  assert.match(popupSource, /updateProviderAssignmentButtons\(\)/);
  assert.match(popupSource, /const selectedValue = \$\(selectId\)\.value;\s*const index = selectedValue === '' \? -1 : Number\(selectedValue\);/);
});
