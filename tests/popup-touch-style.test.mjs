import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../extension/popup.css', import.meta.url), 'utf8');

test('coarse-pointer popup controls stay within narrow viewports and have thumb-sized targets', () => {
  assert.match(css, /@media\(max-width:430px\) and \(pointer:coarse\)/);
  assert.match(css, /body\{min-width:0;max-width:100vw;max-height:100dvh/);
  assert.match(css, /\.language-choice,\.language-toggle,\.pin-toggle\{min-height:44px\}/);
  assert.match(css, /select,input\{min-height:44px\}/);
  assert.match(css, /\.source-actions button,\.provider-result button\{min-height:44px/);
  assert.match(css, /\.source-tools>summary,\.provider-keys>summary,\.advanced summary\{display:flex;min-height:44px/);
  assert.match(css, /\.language-toggle:active,\.pin-toggle:active,[\s\S]*?transform:scale\(\.97\)/);
});
