import { subtitleLanguageKey } from './subtitle-languages.js';

function trackIdentity(track) {
  const value = String(track?.id ?? track?.url ?? '');
  if (!value) return 'none';
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function legacyTrackPreference(track) {
  return `${subtitleLanguageKey(track)}::${String(track?.label || '').trim().toLowerCase()}`;
}

export function trackPreference(track) {
  return `track-v2::${legacyTrackPreference(track)}::${trackIdentity(track)}`;
}

export function resolveTrackPreference(tracks, preference) {
  if (!preference) return { index: -1, ambiguous: false };
  const matches = [];
  const match = preference.startsWith('track-v2::') ? trackPreference : legacyTrackPreference;
  for (let index = 0; index < (tracks || []).length; index += 1) {
    if (match(tracks[index]) === preference) matches.push(index);
  }
  return matches.length === 1
    ? { index: matches[0], ambiguous: false }
    : { index: -1, ambiguous: matches.length > 1 };
}
