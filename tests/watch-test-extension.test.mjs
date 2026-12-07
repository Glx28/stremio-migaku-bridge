import test from 'node:test';
import assert from 'node:assert/strict';
import { isRelevantFileChange, parseArguments } from '../scripts/watch-test-extension.mjs';

test('requires explicit confirmed Chrome profile and Bridge guards', () => {
  assert.throws(() => parseArguments([]), /Missing --expected-user-data-dir/);
  assert.deepEqual(parseArguments([
    '--expected-user-data-dir', 'C:\\ChromeProfile',
    '--expected-profile-directory', 'Default',
    '--bridge-extension-id', 'khecndaoncnegnmgeeoelbpociflhobk',
    '--debug-port', '9225',
  ]), {
    expectedUserDataDir: 'C:\\ChromeProfile',
    expectedProfileDirectory: 'Default',
    bridgeExtensionId: 'khecndaoncnegnmgeeoelbpociflhobk',
    debugPort: 9225,
  });
});

test('rejects invalid ports and malformed argument pairs', () => {
  assert.throws(() => parseArguments([
    '--expected-user-data-dir', 'C:\\ChromeProfile',
    '--expected-profile-directory', 'Default',
    '--bridge-extension-id', 'khecndaoncnegnmgeeoelbpociflhobk',
    '--debug-port', '99999',
  ]), /valid TCP port/);
  assert.throws(() => parseArguments(['--expected-user-data-dir']), /Invalid watcher argument/);
});

test('watches runtime source and package version files only', () => {
  assert.equal(isRelevantFileChange('extension', 'cue-panel.js'), true);
  assert.equal(isRelevantFileChange('extension', 'vendor/module/index.js'), true);
  assert.equal(isRelevantFileChange('extension', '.cache/temp.js'), false);
  assert.equal(isRelevantFileChange('extension', 'popup.js.swp'), false);
  assert.equal(isRelevantFileChange('package', 'package.json'), true);
  assert.equal(isRelevantFileChange('package', 'dist/native/manifest.json'), false);
});
