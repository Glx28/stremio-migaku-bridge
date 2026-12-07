import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'extension');
const outputDir = path.join(root, 'dist');
const buildDir = path.join(outputDir, 'native');
const archive = path.join(outputDir, 'stremio-migaku-bridge-native.zip');
const releaseVersion = '0.0.6';

await fs.mkdir(outputDir, { recursive: true });
await fs.rm(buildDir, { recursive: true, force: true });
await fs.rm(archive, { force: true });
await fs.cp(sourceDir, buildDir, { recursive: true });

// Remove development-only and legacy integration payloads from the public build.
for (const file of ['asbplayer-api.js', 'service-worker-asb.js', 'variant.js']) {
  await fs.rm(path.join(buildDir, file), { force: true });
}
await fs.rm(path.join(buildDir, 'native-host'), { recursive: true, force: true });

const manifestPath = path.join(buildDir, 'manifest.json');
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
manifest.name = 'Stremio Migaku Bridge';
manifest.version = releaseVersion;
manifest.description = 'Browse Stremio subtitles and create Migaku sentence cards.';
manifest.action.default_title = 'Click Stremio Migaku Bridge to enable recording';
manifest.permissions = manifest.permissions.filter((permission) => !['debugger', 'nativeMessaging'].includes(permission));
assert.ok(manifest.permissions.includes('tabCapture'));
assert.ok(manifest.permissions.includes('offscreen'));
assert.ok(manifest.host_permissions.includes('https://study.migaku.com/*'));
assert.equal(manifest.key, undefined, 'Share package must not pin an extension ID.');
assert.equal(manifest.update_url, undefined, 'Share package must not use a private update service.');
await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

const walk = async (dir) => (await Promise.all((await fs.readdir(dir, { withFileTypes: true })).map(async (entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
}))).flat();
const files = await walk(buildDir);
for (const file of files) {
  const relative = path.relative(buildDir, file);
  assert.ok(!/^native-host(?:\/|$)/i.test(relative), `Unexpected helper in release package: ${relative}`);
  assert.ok(!/asbplayer/i.test(relative), `Unexpected legacy integration file: ${relative}`);
  if (!/\.(?:js|mjs|json|html|css|md|txt)$/i.test(file)) continue;
  const content = await fs.readFile(file, 'utf8');
  assert.ok(!/asbplayer/i.test(content), `Legacy integration reference in ${relative}`);
}

for (const required of [
  'offscreen.html',
  'service-worker.js',
  'content-bridge.js',
  'icons/action-click-16.png',
  'vendor/mediabunny-1.66.5.min.mjs',
  'vendor/mediabunny-1.66.5.worker.js',
  'vendor/MEDIABUNNY-LICENSE.txt',
]) assert.ok(await fs.stat(path.join(buildDir, required)), `Missing required release file: ${required}`);

const result = spawnSync('zip', ['-qr', archive, '.'], { cwd: buildDir, stdio: 'inherit' });
if (result.error || result.status !== 0) throw new Error('Could not package Native release.');

// Keep established install paths aligned with the 0.0.6 Native release.
for (const [alias, zipName] of [
  ['standalone', 'stremio-migaku-bridge-standalone.zip'],
  ['shareable-native', 'stremio-migaku-bridge-native-share.zip'],
]) {
  const aliasDir = path.join(outputDir, alias);
  const aliasZip = path.join(outputDir, zipName);
  await fs.rm(aliasDir, { recursive: true, force: true });
  await fs.cp(buildDir, aliasDir, { recursive: true });
  await fs.rm(aliasZip, { force: true });
  const aliasResult = spawnSync('zip', ['-qr', aliasZip, '.'], { cwd: aliasDir, stdio: 'inherit' });
  if (aliasResult.error || aliasResult.status !== 0) throw new Error(`Could not package Native alias: ${alias}`);
}

console.log([archive, path.join(outputDir, 'stremio-migaku-bridge-standalone.zip'),
  path.join(outputDir, 'stremio-migaku-bridge-native-share.zip')].join('\n'));
