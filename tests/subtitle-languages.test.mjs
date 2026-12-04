import test from 'node:test';
import assert from 'node:assert/strict';
import { inferSubtitleLanguages, migakuLanguageCode, normalizePinnedSubtitleLanguages, orderSubtitleTrackIndices, pinnedSubtitleIndices } from '../extension/subtitle-languages.js';

test('shows only languages reported by the active Stremio stream', () => {
  const tracks = [
    { language: 'no', label: 'Norsk · Addon A' },
    { language: 'en', label: 'English · Addon B' },
    { language: 'fr', label: 'French · Addon C' },
    { language: 'en', label: 'English · Addon D' },
  ];
  const languages = inferSubtitleLanguages(tracks);
  assert.deepEqual(new Set(languages.map((language) => language.label)), new Set(['Norwegian', 'English', 'French']));
  assert.equal(languages.length, 3);
  assert.deepEqual(languages.map((language) => language.count).sort(), [1, 1, 2]);
});

test('uses browser language data for any Stremio language code and deduplicates equivalent labels', () => {
  const tracks = [
    { language: 'en', label: 'English · Addon A' },
    { language: 'eng', label: 'English · Addon B' },
    { language: 'jpn', label: 'Japanese · Addon C' },
  ];
  const languages = inferSubtitleLanguages(tracks);
  assert.deepEqual(new Set(languages.map((language) => language.label)), new Set(['English', 'Japanese']));
  assert.equal(languages.length, 2);
});

test('maps three-letter Stremio subtitle codes to Migaku language codes', () => {
  assert.equal(migakuLanguageCode({ language: 'fre', label: 'French · provider' }), 'fr');
  assert.equal(migakuLanguageCode({ language: 'eng', label: 'English · provider' }), 'en');
  assert.equal(migakuLanguageCode({ language: 'fr', label: 'French · provider' }), 'fr');
});

test('pins order only languages present in Stremio results', () => {
  const tracks = [
    { language: 'no', label: 'Norsk · Addon A' },
    { language: 'en', label: 'English · Addon B' },
    { language: 'fr', label: 'French · Addon C' },
  ];
  const languages = inferSubtitleLanguages(tracks, ['french', 'english', 'japanese']);
  assert.deepEqual(languages.map((language) => language.label), ['French', 'English', 'Norwegian']);
  assert.equal(languages.some((language) => language.label === 'Japanese'), false);
  assert.deepEqual(pinnedSubtitleIndices(tracks, ['french', 'english', 'japanese']), [2, 1]);
});

test('puts favorited language tracks first while retaining source order within each language', () => {
  const tracks = [
    { language: 'fr', label: 'French · Addon A' },
    { language: 'en', label: 'English · Addon B' },
    { language: 'zh', label: 'Chinese · Addon C' },
    { language: 'zh', label: 'Chinese · Addon D' },
    { language: 'ja', label: 'Japanese · Addon E' },
  ];
  assert.deepEqual(orderSubtitleTrackIndices(tracks, ['chinese']), [2, 3, 0, 1, 4]);
  assert.deepEqual(orderSubtitleTrackIndices(tracks, ['chinese', 'english']), [2, 3, 1, 0, 4]);
  assert.deepEqual(orderSubtitleTrackIndices(tracks, ['english', 'chinese']), [1, 2, 3, 0, 4]);
});

test('restores favorites saved as language codes and sorts Chinese, then English, then remaining tracks', () => {
  const tracks = [
    { language: 'fr', label: 'French · Addon A' },
    { language: 'en', label: 'English · Addon B' },
    { language: 'zh-CN', label: 'Chinese · Addon C' },
    { language: 'zh-Hans', label: 'Chinese · Addon D' },
    { language: 'ja', label: 'Japanese · Addon E' },
  ];
  const favorites = normalizePinnedSubtitleLanguages(tracks, ['zh', 'en']);
  assert.deepEqual(favorites, ['chinese', 'english']);
  assert.deepEqual(inferSubtitleLanguages(tracks, favorites).map(({ key }) => key), [
    'chinese', 'english', 'french', 'japanese',
  ]);
  assert.deepEqual(orderSubtitleTrackIndices(tracks, favorites), [2, 3, 1, 0, 4]);
});
