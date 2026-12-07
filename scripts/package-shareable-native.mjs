import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = path.join(root, 'dist', 'native');
const shareDir = path.join(root, 'dist', 'shareable-native');
const archive = path.join(root, 'dist', 'stremio-migaku-bridge-native-share.zip');
const manifest = JSON.parse(await fs.readFile(path.join(buildDir, 'manifest.json'), 'utf8'));

assert.equal(manifest.name, 'Stremio Migaku Bridge');
assert.equal(manifest.version, '0.0.6', 'Share package must use release version 0.0.6.');
assert.ok(!manifest.permissions.includes('nativeMessaging'));
assert.ok(!manifest.permissions.includes('debugger'));
assert.equal(manifest.key, undefined, 'Share package must not pin a personal extension ID.');
assert.equal(manifest.update_url, undefined, 'Share package must not point to a private update service.');
assert.ok(await fs.stat(path.join(buildDir, 'icons', 'action-click-16.png')));
await fs.rm(shareDir, { recursive: true, force: true });
await fs.rm(archive, { force: true });
await fs.cp(buildDir, shareDir, { recursive: true });
await fs.copyFile(path.join(root, 'distribution', 'README.md'), path.join(shareDir, 'README.md'));

const forbidden = [
  /[A-Z]:\\Users\\[^\\]+\\AppData\\Local\\StremioMigakuBridge/i,
  /\/home\/nos\//i,
  /PlaywrightProfile/i,
  /bbhpldblikplmfpbjoihfdlceaabacnn/i,
  /dmeppfcidcpcocleneopiblmpnbokhep/i,
  /179619\d{6,}/,
];
const walk = async (dir) => (await Promise.all((await fs.readdir(dir, { withFileTypes: true })).map(async (entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
}))).flat();
const files = await walk(shareDir);
for (const file of files) {
  const relative = path.relative(shareDir, file);
  assert.ok(!relative.startsWith('native-host/'), `Unexpected helper in share package: ${relative}`);
  assert.ok(!/asbplayer/i.test(relative), `Legacy integration file in share package: ${relative}`);
  if (!/\.(?:js|mjs|json|html|css|md|txt)$/i.test(file)) continue;
  const content = await fs.readFile(file, 'utf8');
  assert.ok(!/asbplayer/i.test(content), `Legacy integration reference in ${relative}`);
  for (const pattern of forbidden) assert.ok(!pattern.test(content), `Personal data marker in ${relative}: ${pattern}`);
}

const result = spawnSync('zip', ['-qr', archive, '.'], { cwd: shareDir, stdio: 'inherit' });
if (result.error || result.status !== 0) throw new Error('Could not package shareable Native build.');
console.log(archive);
