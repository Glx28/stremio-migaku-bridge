import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
const serviceWorker = fs.readFileSync(path.join(root, 'extension/service-worker.js'), 'utf8');
const cuePanel = fs.readFileSync(path.join(root, 'extension/cue-panel.js'), 'utf8');

test('manifest uses the popup, saved language preferences, and optional subtitle-host access', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.ok(fs.existsSync(path.join(root, 'extension', manifest.action.default_popup)));
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'tabCapture', 'offscreen']);
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert.equal(manifest.optional_permissions, undefined);
  assert.deepEqual(manifest.host_permissions, [
    'https://web.stremio.com/*',
    'https://study.migaku.com/*',
    'https://www.crunchyroll.com/*',
  ]);
  assert.deepEqual(manifest.content_scripts, [{
    matches: ['https://web.stremio.com/*', 'https://www.crunchyroll.com/watch/*'],
    js: ['content-bridge.js'],
    run_at: 'document_idle',
  }]);
  assert.deepEqual(manifest.background, { service_worker: 'service-worker.js', type: 'module' });
});

test('shows the click-pointer toolbar state until tab capture is ready', () => {
  assert.match(serviceWorker, /needed:\s*\{\s*'16': 'icons\/action-click-16\.png', '32': 'icons\/action-click-32\.png'\s*\}/);
  assert.match(serviceWorker, /needed: 'Click Stremio Addon Bridge to enable recording'/);
  assert.match(serviceWorker, /ready: 'Sentence recording ready for this video'/);
  assert.match(serviceWorker, /chrome\.action\.setIcon\(/);
  assert.match(serviceWorker, /status\.running \? 'ready' : 'needed'/);
  assert.ok(fs.existsSync(path.join(root, 'extension/icons/action-click-16.png')));
  assert.ok(fs.existsSync(path.join(root, 'extension/icons/action-click-32.png')));
});

test('keeps visible subtitle-browser controls large and wired to their actions', () => {
  assert.match(cuePanel, /#stremio-migaku-player-settings button\{[^}]*width:48px!important;height:48px!important;min-width:48px!important;min-height:48px!important/);
  assert.match(cuePanel, /#stremio-migaku-cue-browser \.smb-close,#stremio-migaku-cue-browser \.smb-hide-header,#stremio-migaku-cue-browser \.smb-more-settings\{[^}]*width:48px!important;height:48px!important/);
  assert.match(cuePanel, /#stremio-migaku-player-toolbar button\{width:48px;height:48px;min-width:48px;min-height:48px/);
  assert.match(cuePanel, /#stremio-migaku-edge-restore\{[^}]*width:56px;height:56px;min-width:56px;min-height:56px/);
  assert.match(cuePanel, /\.smb-mine\{[^}]*width:48px;height:48px;min-width:48px;min-height:48px/);
  assert.match(cuePanel, /\.smb-time-jump\{[^}]*min-width:128px;max-width:128px;min-height:30px/);
  assert.match(cuePanel, /orientationInput\.addEventListener\('change'/);
  assert.match(cuePanel, /\['auto', 'horizontal', 'vertical'\]/);
  assert.match(cuePanel, /fontDown\.addEventListener\('click', \(\) => changeSubtitleFontSize\(-2\)\)/);
  assert.match(cuePanel, /fontUp\.addEventListener\('click', \(\) => changeSubtitleFontSize\(2\)\)/);
  assert.match(cuePanel, /widthDown\.addEventListener\('click', \(\) => changePanelWidth\(-32\)\)/);
  assert.match(cuePanel, /widthUp\.addEventListener\('click', \(\) => changePanelWidth\(32\)\)/);
  assert.match(cuePanel, /heightDown\.addEventListener\('click', \(\) => changePanelHeight\(-5\)\)/);
  assert.match(cuePanel, /heightUp\.addEventListener\('click', \(\) => changePanelHeight\(5\)\)/);
  assert.match(cuePanel, /close\.addEventListener\('click'/);
  assert.match(cuePanel, /hideHeader\.addEventListener\('click'/);
  assert.match(cuePanel, /edgeRestore\.addEventListener\('click'/);
  assert.match(cuePanel, /const closePanel = \(\) =>/);
  assert.match(cuePanel, /const hideSubtitleBrowserHeader = \(\) =>/);
});
