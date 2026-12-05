#!/usr/bin/env node
// Sync extension source into an already-loaded unpacked folder and reload it in-place.
// Test-only. It never opens a browser profile or modifies extension storage.
import { cp, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  if (!process.argv[index].startsWith('--')) continue;
  const key = process.argv[index].slice(2);
  args.set(key, process.argv[index + 1]?.startsWith('--') ? 'true' : process.argv[++index]);
}

const toolDir = dirname(fileURLToPath(import.meta.url));
const projectDir = dirname(toolDir);
const source = resolve(args.get('source') || join(projectDir, 'extension'));
const destination = args.get('destination');
const endpoint = String(args.get('cdp') || 'http://127.0.0.1:9225').replace(/\/$/, '');
const extensionId = String(args.get('extension-id') || '');
const watching = args.has('watch');
const pollMs = Math.max(500, Number(args.get('poll-ms')) || 1000);
const debounceMs = Math.max(500, Number(args.get('debounce-ms')) || 1200);

if (!destination) throw new Error('Pass the existing unpacked folder with --destination.');
if (!/^[a-p]{32}$/.test(extensionId)) throw new Error('Pass the installed unpacked extension ID with --extension-id.');
if (!/^https?:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) throw new Error('CDP must use a loopback endpoint, such as http://127.0.0.1:9225.');

const initialManifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
if (initialManifest.name !== 'Stremio Migaku Bridge') throw new Error('Source folder is not the Stremio Migaku Bridge extension.');
const target = resolve(destination);
if (source.toLowerCase() === target.toLowerCase()) throw new Error('Source and destination must be different folders.');

async function sourceSnapshot() {
  const records = [];
  const visit = async (directory, prefix = '') => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? join(prefix, entry.name) : entry.name;
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) await visit(fullPath, relative);
      else if (entry.isFile()) {
        const details = await stat(fullPath);
        records.push(`${relative}:${details.size}:${details.mtimeMs}`);
      }
    }
  };
  await visit(source);
  return records.sort().join('\n');
}

function reloadInCurrentChrome() {
  const helper = join(toolDir, 'reload-test-extension.mjs');
  const result = spawnSync(process.execPath, [helper, '--cdp', endpoint, '--extension-id', extensionId, '--reload-only'], {
    cwd: projectDir,
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || 'Chrome extension reload failed.').trim());
  return result.stdout.trim();
}

async function syncAndReload() {
  const sourceManifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
  if (sourceManifest.name !== 'Stremio Migaku Bridge') throw new Error('Source folder is not the Stremio Migaku Bridge extension.');
  const before = await sourceSnapshot();
  await cp(source, target, { recursive: true, force: true });
  const after = await sourceSnapshot();
  if (before !== after) throw new Error('Source changed while syncing; wait for edits to finish and retry.');
  const targetManifest = JSON.parse(await readFile(join(target, 'manifest.json'), 'utf8'));
  if (targetManifest.version !== sourceManifest.version) throw new Error('Synced manifest version does not match source.');
  const reloaded = reloadInCurrentChrome();
  process.stdout.write(`${JSON.stringify({ synced: true, version: targetManifest.version, files: before ? before.split('\n').length : 0, extensionReload: reloaded })}\n`);
}

await syncAndReload();
if (watching) {
  let previous = await sourceSnapshot();
  process.stdout.write(`Watching ${source}; polling every ${pollMs} ms. Ctrl+C exits.\n`);
  while (true) {
    await new Promise((resolveSleep) => setTimeout(resolveSleep, pollMs));
    const current = await sourceSnapshot();
    if (current === previous) continue;
    await new Promise((resolveSleep) => setTimeout(resolveSleep, debounceMs));
    const stable = await sourceSnapshot();
    if (stable !== current) continue;
    previous = stable;
    await syncAndReload();
    previous = await sourceSnapshot();
  }
}
