function languageInfo(track) {
  const raw = String(track?.language || '').trim().replaceAll('_', '-');
  if (raw && !/^und(?:-|$)/i.test(raw)) {
    try {
      const code = new Intl.Locale(raw).language;
      const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
      if (name) return { key: name.toLocaleLowerCase(), label: name };
    } catch { /* Use Stremio's label for non-standard language tags. */ }
  }
  const label = String(track?.label || '').split(' · ')[0].trim();
  if (label) return { key: label.toLocaleLowerCase(), label };
  return { key: 'und', label: 'Unknown' };
}

const alpha2LanguageNames = (() => {
  const displayNames = new Intl.DisplayNames(['en'], { type: 'language' });
  const names = new Map();
  for (let first = 97; first <= 122; first += 1) {
    for (let second = 97; second <= 122; second += 1) {
      const code = String.fromCharCode(first, second);
      try {
        const name = displayNames.of(code)?.toLocaleLowerCase();
        if (name && name !== code && !names.has(name)) names.set(name, code);
      } catch { /* Skip reserved language subtags. */ }
    }
  }
  return names;
})();

export function migakuLanguageCode(track) {
  const raw = String(track?.language || '').trim().replaceAll('_', '-');
  let resolvedCode = '';
  try {
    if (raw && !/^und(?:-|$)/i.test(raw)) {
      resolvedCode = new Intl.Locale(raw).language;
      if (resolvedCode.length === 2) return resolvedCode;
      const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(resolvedCode)?.toLocaleLowerCase();
      const mapped = alpha2LanguageNames.get(name);
      if (mapped) return mapped;
    }
  } catch { /* Fall back to Stremio's human-readable track label. */ }
  const labelCode = alpha2LanguageNames.get(languageInfo(track).label.toLocaleLowerCase());
  return labelCode || resolvedCode || raw;
}

export function subtitleLanguageKey(track) {
  return languageInfo(track).key;
}

export function subtitleLanguageLabel(track) {
  return languageInfo(track).label;
}

// Older builds may have stored favorites as ISO codes or display labels.
// Resolve them against the current stream so those favorites still control
// language and track ordering after an upgrade.
export function normalizePinnedSubtitleLanguages(tracks, pinnedOrder = []) {
  const aliases = new Map();
  const available = new Set();
  for (const track of tracks || []) {
    const info = languageInfo(track);
    available.add(info.key);
    aliases.set(info.key, info.key);
    const raw = String(track?.language || '').trim().replaceAll('_', '-').toLocaleLowerCase();
    if (raw) aliases.set(raw, info.key);
    const label = String(track?.label || '').split(' · ')[0].trim().toLocaleLowerCase();
    if (label) aliases.set(label, info.key);
  }

  const normalized = [];
  for (const value of pinnedOrder || []) {
    const raw = String(value || '').trim().replaceAll('_', '-').toLocaleLowerCase();
    if (!raw) continue;
    let key = aliases.get(raw);
    if (!key) {
      const inferred = languageInfo({ language: raw, label: raw }).key;
      if (available.has(inferred)) key = inferred;
    }
    if (key && available.has(key) && !normalized.includes(key)) normalized.push(key);
  }
  return normalized;
}

export function inferSubtitleLanguages(tracks, pinnedOrder = []) {
  const groups = new Map();
  for (const track of tracks || []) {
    const { key, label } = languageInfo(track);
    if (!groups.has(key)) groups.set(key, { key, label, count: 0 });
    groups.get(key).count += 1;
  }
  const rank = new Map(pinnedOrder.map((key, index) => [key, index]));
  return [...groups.values()].sort((a, b) => {
    const aRank = rank.get(a.key) ?? Infinity;
    const bRank = rank.get(b.key) ?? Infinity;
    return aRank - bRank || a.label.localeCompare(b.label);
  });
}

export function pinnedSubtitleIndices(tracks, pinnedOrder = []) {
  const indices = [];
  for (const key of pinnedOrder) {
    const index = (tracks || []).findIndex((track) => languageInfo(track).key === key);
    if (index >= 0 && !indices.includes(index)) indices.push(index);
    if (indices.length === 2) break;
  }
  return indices;
}

export function orderSubtitleTrackIndices(tracks, pinnedOrder = []) {
  const rank = new Map(pinnedOrder.map((key, index) => [key, index]));
  return (tracks || []).map((track, index) => ({ track, index }))
    .sort((a, b) => {
      const aRank = rank.get(languageInfo(a.track).key) ?? Infinity;
      const bRank = rank.get(languageInfo(b.track).key) ?? Infinity;
      return aRank - bRank || a.index - b.index;
    })
    .map(({ index }) => index);
}
