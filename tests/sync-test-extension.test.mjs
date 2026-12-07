import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const script = await readFile(new URL('../scripts/sync-test-extension.ps1', import.meta.url), 'utf8');

test('test-extension sync is pinned to an explicitly identified, already-running Chrome profile', () => {
  for (const parameter of [
    'ExpectedUserDataDir', 'ExpectedProfileDirectory', 'BridgeExtensionId', 'ExpectedVersion',
  ]) assert.match(script, new RegExp(`\\[Parameter\\(Mandatory=\\$true\\)\\]\\[string\\]\\$${parameter}`));
  assert.match(script, /\[int\]\$DebugPort/);
  assert.match(script, /Get-NetTCPConnection -State Listen -LocalPort \$DebugPort/);
  assert.match(script, /ProcessId = \$\(\$listener\.OwningProcess\)/);
  assert.match(script, /Get-ArgumentValue \$arguments 'user-data-dir'/);
  assert.match(script, /Get-ArgumentValue \$arguments 'profile-directory'/);
  assert.match(script, /\$installed\.location -ne 'UNPACKED'/);
  assert.match(script, /candidate\.id === '\$BridgeExtensionId'/);
});

test('test-extension sync never launches Chrome or changes tabs and verifies backup and file hashes', () => {
  assert.match(script, /chrome:\/\/extensions\//);
  assert.match(script, /will not navigate or open tabs/);
  assert.match(script, /before-sync-/);
  assert.match(script, /Get-FileHash -LiteralPath \$file\.FullName -Algorithm SHA256/);
  assert.match(script, /#dev-reload-button/);
  assert.doesNotMatch(script, /Start-Process|Process\]::Start|--user-data-dir=/);
  assert.doesNotMatch(script, /C:\\Users\\nos|PlaywrightProfile|StremioMigakuPlaywright|dmeppfcidcpcocleneopiblmpnbokhep/);
});
