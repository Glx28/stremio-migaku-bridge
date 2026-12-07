import test from 'node:test';
import assert from 'node:assert/strict';
import { readExposedTextTracks, serializeTextTrackCuesToVtt } from '../extension/crunchyroll-captions.js';

function withDocument(document, run) {
  const original = globalThis.document;
  globalThis.document = document;
  try { return run(); }
  finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
}

test('Crunchyroll search metadata uses the anime catalog title and localized episode labels', () => {
  const seriesAnchor = {
    textContent: 'The Apothecary Diaries',
    getAttribute: () => '/fr/series/G3KHEVDJ7/the-apothecary-diaries',
  };
  const metadata = withDocument({
    title: 'The Apothecary Diaries - Season 1 - Episode 3 - Watch on Crunchyroll',
    querySelectorAll: () => [seriesAnchor],
    querySelector: (selector) => selector === 'h1'
      ? { textContent: 'Épisode 3 : La consultation' }
      : selector === 'meta[property="og:title"]'
        ? { content: 'The Apothecary Diaries | Season 1 | Episode 3 | Watch on Crunchyroll' }
        : null,
  }, () => readExposedTextTracks({ textTracks: [] }));

  assert.equal(metadata.searchTitle, 'Kusuriya no Hitorigoto');
  assert.deepEqual(metadata.searchAliases, ['The Apothecary Diaries']);
  assert.equal(metadata.searchSeason, 1);
  assert.equal(metadata.searchEpisode, 3);
  assert.doesNotMatch(metadata.searchTitle, /watch on crunchyroll/i);
});

test('Crunchyroll metadata recognizes the localized French season and episode labels', () => {
  const metadata = withDocument({
    title: 'Saison 2 | Épisode 14 | Regarder sur Crunchyroll',
    querySelectorAll: () => [{
      textContent: 'Une autre série',
      getAttribute: () => '/fr/series/ABC123/une-autre-serie',
    }],
    querySelector: (selector) => selector === 'h1'
      ? { textContent: 'Épisode 14 : Le retour' }
      : selector === 'meta[property="og:title"]'
        ? { content: 'Saison 2 - Épisode 14 - Regarder sur Crunchyroll' }
        : null,
  }, () => readExposedTextTracks({ textTracks: [] }));

  assert.equal(metadata.searchTitle, 'Une autre série');
  assert.equal(metadata.searchSeason, 2);
  assert.equal(metadata.searchEpisode, 14);
});

test('Crunchyroll exposes sorted, deduplicated text cues as VTT', () => {
  const metadata = withDocument({
    title: 'A video',
    querySelectorAll: () => [],
    querySelector: () => null,
  }, () => readExposedTextTracks({ textTracks: [{
    id: 'fr-1', language: 'fr-FR', label: 'French', mode: 'showing',
    cues: [
      { startTime: 2, endTime: 3, text: 'Bonjour<br>tout le monde' },
      { startTime: 1, endTime: 2, text: 'Salut &amp; merci' },
      { startTime: 2, endTime: 3, text: 'Bonjour<br>tout le monde' },
    ],
  }] }));

  assert.equal(metadata.available, true);
  assert.equal(metadata.tracks[0].language, 'fr-FR');
  assert.equal(metadata.tracks[0].active, true);
  assert.deepEqual(metadata.tracks[0].cues, [
    { start: 1, end: 2, text: 'Salut & merci' },
    { start: 2, end: 3, text: 'Bonjour tout le monde' },
  ]);
  assert.match(serializeTextTrackCuesToVtt(metadata.tracks[0].cues), /00:00:01\.000 --> 00:00:02\.000/);
});
