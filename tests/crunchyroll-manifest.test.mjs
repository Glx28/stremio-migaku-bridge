import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));

test('content bridge is available on Stremio and Crunchyroll watch pages only', () => {
  const bridge = manifest.content_scripts.find(({ js }) => js.includes('content-bridge.js'));
  assert.ok(bridge, 'content-bridge.js must remain registered');
  assert.deepEqual(bridge.matches, [
    'https://web.stremio.com/*',
    'https://www.crunchyroll.com/watch/*',
  ]);
});

test('Crunchyroll host access is limited to its HTTPS origin pattern', () => {
  const crunchyrollHosts = manifest.host_permissions.filter((pattern) => /crunchyroll/i.test(pattern));
  assert.deepEqual(crunchyrollHosts, ['https://www.crunchyroll.com/*']);
  assert.equal(manifest.host_permissions.includes('https://crunchyroll.com/*'), false);
  assert.equal(manifest.host_permissions.includes('https://*.crunchyroll.com/*'), false);
});
