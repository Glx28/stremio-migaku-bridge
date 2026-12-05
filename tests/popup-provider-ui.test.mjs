import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../extension/popup.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/popup.css', import.meta.url), 'utf8');
const js = readFileSync(new URL('../extension/popup.js', import.meta.url), 'utf8');

test('provider picker labels unavailable APIs instead of presenting an empty API option', () => {
  assert.match(html, /Jimaku · API not configured/);
  assert.match(html, /SubDL · API not configured/);
  assert.match(js, /function updateProviderReadiness\(\)/);
  assert.match(js, /\$\{name\} · \$\{configured \? 'Configured' : 'API not configured'\}/);
  assert.match(js, /\$\{provider\} API not configured\. Add its key under Provider API keys\./);
});

test('API subtitle candidates can be assigned explicitly to either subtitle slot', () => {
  assert.match(html, /id="target-track"/);
  assert.match(html, /id="secondary-track"/);
  assert.match(js, /new Option\('API target empty', 'api_target_empty'\)/);
  assert.match(js, /new Option\('API second empty', 'api_second_empty'\)/);
  assert.match(js, /target\.textContent = 'Assign target'/);
  assert.match(js, /secondary\.textContent = 'Assign second'/);
  assert.match(js, /addProviderResult\(candidate, 'target'\)/);
  assert.match(js, /addProviderResult\(candidate, 'secondary'\)/);
  assert.match(js, /subtitle assigned as the \$\{slot\}/);
  assert.match(js, /providerCandidate: candidate/);
  assert.match(js, /track\.providerCandidate\s*\?\s*downloadSubtitleCandidate/);
  assert.match(js, /if \(crunch\) \{\s*permissionApi = \{ request: \(\{ origins: requested \}\) => chrome\.permissions\.contains\(\{ origins: requested \}\) \}/);
  assert.match(css, /\.provider-result-actions\{display:grid;grid-template-columns:1fr 1fr/);
});

test('panel mount selects layout appropriate to the current page type', () => {
  assert.match(js, /layoutMode: activeSource === 'crunchyroll' \? 'video-adjacent' : 'player-overlay'/);
});

test('Crunchyroll provider searches use anime alias first, then display-title fallback', () => {
  assert.match(js, /snapshot\.searchTitle \|\| ''/);
  assert.match(js, /searchAliases\s*\|\|\s*\[\]/);
  assert.match(js, /for \(const searchTerm of searchTerms\)/);
  assert.match(js, /\|\| \(crunchEpisode \? '' : stremioState\?\.title \|\| ''\)/);
  assert.match(js, /const crunchEpisode = activeSource === 'crunchyroll' \? stremioState : null/);
  assert.match(js, /season: crunchEpisode\.searchSeason/);
  assert.match(js, /episode: crunchEpisode\.searchEpisode/);
  assert.match(js, /\.\.\.\(crunchEpisode \? \{ type: 'tv', \.\.\.episodeFilters \} : \{\}\)/);
  assert.match(js, /searchJimakuSubtitles\(\{ query: searchTerm, apiKey: key, \.\.\.episodeFilters \}\)/);
  assert.match(js, /languages: \$\('subdl-languages'\)\.value/);
});

test('touch popup keeps a usable minimum width without exceeding a narrow viewport', () => {
  assert.match(css, /@media\(max-width:430px\) and \(pointer:coarse\)[\s\S]*?body\{min-width:min\(390px,100vw\);max-width:100vw/);
});
