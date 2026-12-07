import { execFile, spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function parseArguments(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!name?.startsWith('--') || !value || values.has(name)) {
      throw new Error(`Invalid watcher argument near ${name || 'end of arguments'}.`);
    }
    values.set(name, value);
  }
  const required = [
    '--expected-user-data-dir',
    '--expected-profile-directory',
    '--bridge-extension-id',
    '--debug-port',
  ];
  for (const name of required) if (!values.has(name)) throw new Error(`Missing ${name}.`);
  const debugPort = Number(values.get('--debug-port'));
  if (!Number.isInteger(debugPort) || debugPort < 1 || debugPort > 65535) {
    throw new Error('--debug-port must be a valid TCP port.');
  }
  return {
    expectedUserDataDir: values.get('--expected-user-data-dir'),
    expectedProfileDirectory: values.get('--expected-profile-directory'),
    bridgeExtensionId: values.get('--bridge-extension-id'),
    debugPort,
  };
}

export function isRelevantFileChange(watchedRoot, filename) {
  if (!filename) return watchedRoot === 'extension';
  const relative = String(filename).replaceAll('\\', '/');
  if (watchedRoot === 'package' && relative === 'package.json') return true;
  if (watchedRoot !== 'extension' || relative.split('/').some((part) => part.startsWith('.'))) return false;
  return !/(?:~|\.swp|\.tmp)$/i.test(relative);
}

async function run(command, args, options = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: projectRoot, stdio: 'inherit', ...options });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${signal || code}.`));
    });
  });
}

async function windowsPath(inputPath) {
  if (process.platform === 'win32') return inputPath;
  const { stdout } = await execFileAsync('wslpath', ['-w', inputPath]);
  return stdout.trim();
}

async function readVersion() {
  const [packageData, manifestData] = await Promise.all([
    readFile(path.join(projectRoot, 'package.json'), 'utf8').then(JSON.parse),
    readFile(path.join(projectRoot, 'extension', 'manifest.json'), 'utf8').then(JSON.parse),
  ]);
  if (packageData.version !== manifestData.version) {
    throw new Error('package.json and extension/manifest.json versions differ.');
  }
  return manifestData.version;
}

async function syncOnce(options) {
  const version = await readVersion();
  console.log(`[watch] Building and syncing Bridge ${version} to the guarded Chrome profile.`);
  await run('rtk', ['npm', 'run', 'package:share']);
  await run('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    await windowsPath(path.join(projectRoot, 'scripts', 'sync-test-extension.ps1')),
    '-SourceDir', await windowsPath(path.join(projectRoot, 'dist', 'shareable-native')),
    '-ExpectedUserDataDir', options.expectedUserDataDir,
    '-ExpectedProfileDirectory', options.expectedProfileDirectory,
    '-BridgeExtensionId', options.bridgeExtensionId,
    '-ExpectedVersion', version,
    '-DebugPort', String(options.debugPort),
  ]);
}

async function main(argv) {
  const options = parseArguments(argv);
  const watchers = [];
  let debounceTimer;
  let running = false;
  let changedDuringSync = false;
  const requestSync = (reason) => {
    console.log(`[watch] ${reason}; syncing after save settles.`);
    if (running) changedDuringSync = true;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { void syncLatest(); }, 600);
  };
  const syncLatest = async () => {
    if (running) { changedDuringSync = true; return; }
    running = true;
    try {
      do {
        changedDuringSync = false;
        await syncOnce(options);
      } while (changedDuringSync);
    } catch (error) {
      console.error(`[watch] Sync failed: ${error.message || error}`);
    } finally {
      running = false;
      if (changedDuringSync) requestSync('Source changed during sync');
    }
  };

  watchers.push(watch(path.join(projectRoot, 'extension'), { recursive: true }, (_event, filename) => {
    if (isRelevantFileChange('extension', filename?.toString())) requestSync(`Changed extension/${filename || 'source file'}`);
  }));
  watchers.push(watch(projectRoot, (_event, filename) => {
    if (isRelevantFileChange('package', filename?.toString())) requestSync('Changed package.json');
  }));

  const close = () => {
    clearTimeout(debounceTimer);
    watchers.forEach((watcher) => watcher.close());
    console.log('[watch] Stopped.');
    process.exit(0);
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  console.log('[watch] Watching extension/ and package.json. Source save → package build → guarded extension reload; refresh the Stremio tab to apply page scripts.');
  await syncLatest();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`[watch] ${error.message || error}`);
    process.exitCode = 1;
  });
}
