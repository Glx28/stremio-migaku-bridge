import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTrackPreference, trackPreference } from '../extension/subtitle-track-preferences.js';

const duplicateTracks = [
  { id: 'subtitlecat-a', language: 'zh-TW', label: 'Chinese · SubtitleCat · [ASS]' },
  { id: 'subtitlecat-b', language: 'zh-TW', label: 'Chinese · SubtitleCat · [ASS]' },
];

test('saved track preferences distinguish duplicate language and label tracks without storing URLs', () => {
  const first = trackPreference({ ...duplicateTracks[0], url: 'https://example.invalid/private?token=one' });
  const second = trackPreference({ ...duplicateTracks[1], url: 'https://example.invalid/private?token=two' });
  assert.notEqual(first, second);
  assert.equal(first.includes('example.invalid'), false);
  assert.deepEqual(resolveTrackPreference(duplicateTracks, first), { index: 0, ambiguous: false });
});

test('legacy duplicate preferences are reported ambiguous instead of choosing the first track', () => {
  assert.deepEqual(resolveTrackPreference(duplicateTracks,
    'chinese::chinese · subtitlecat · [ass]'), { index: -1, ambiguous: true });
});

test('legacy preferences still restore when only one track matches', () => {
  assert.deepEqual(resolveTrackPreference([duplicateTracks[0]],
    'chinese::chinese · subtitlecat · [ass]'), { index: 0, ambiguous: false });
});
