/*
 * Subtitle/audio alignment primitives. ASR and TTS engines are adapters supplied
 * separately. Times are milliseconds. Results are suggestions only: callers
 * must never alter subtitle timestamps unless an explicit apply action follows
 * a high-confidence multi-anchor result.
 */

const supportedLanguage = (language) => String(language || '').toLowerCase().split('-')[0];

/** Normalize recognition text without translating or guessing word boundaries. */
export function normalizeSyncText(text, language = '') {
  const lang = supportedLanguage(language);
  let value = String(text || '').normalize('NFKC');
  try { value = value.toLocaleLowerCase(lang || undefined); }
  catch { value = value.toLowerCase(); }
  // Accents vary in French ASR output; keep letters, but compare their base forms.
  if (lang === 'fr') value = value.normalize('NFD').replace(/\p{M}+/gu, '');
  // Ignore spacing and punctuation for CJK; ASR engines differ in both.
  if (lang === 'zh' || lang === 'ja') return value.replace(/[\p{P}\p{Z}\s\p{S}]+/gu, '');
  return value.replace(/[\p{P}\p{Z}\s]+/gu, '');
}

const unitsFor = (text, language) => {
  const normalized = normalizeSyncText(text, language);
  const lang = supportedLanguage(language);
  if (lang === 'zh' || lang === 'ja') return [...normalized];
  return normalized.match(/[\p{L}\p{N}]+/gu) || [];
};

/** Group consecutive cues into short, information-rich speech anchors. */
export function groupDenseSubtitleCues(cues, {
  language = '', maxBreakMs = 450, maxDurationMs = 18_000,
  maxCues = 10, minCues = 3, minUnits = 8,
} = {}) {
  if (!Array.isArray(cues)) return [];
  const sorted = cues.map((cue, index) => ({ ...cue, _index: index }))
    .filter((cue) => Number.isFinite(cue?.start) && Number.isFinite(cue?.end)
      && cue.end > cue.start && String(cue.text || '').trim())
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const groups = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    const startMs = current[0].start;
    const endMs = current.at(-1).end;
    const text = current.map((cue) => String(cue.text).trim()).join(' ');
    if (current.length >= minCues && unitsFor(text, language).length >= minUnits) {
      groups.push({
        id: `sync:${startMs}:${endMs}:${groups.length}`,
        startMs, endMs, text, cueCount: current.length,
        cueIndexes: current.map((cue) => cue._index),
      });
    }
    current = [];
  };
  for (const cue of sorted) {
    const previous = current.at(-1);
    const gapMs = previous ? cue.start - previous.end : 0;
    const tooLong = previous && (cue.end - current[0].start > maxDurationMs || current.length >= maxCues);
    if (current.length && (gapMs > maxBreakMs || tooLong)) flush();
    current.push(cue);
  }
  flush();
  return groups;
}

function diceSimilarity(a, b) {
  if (!a.length || !b.length) return 0;
  if (a.length < 4 || b.length < 4) {
    const right = new Map();
    for (const unit of b) right.set(unit, (right.get(unit) || 0) + 1);
    let common = 0;
    for (const unit of a) {
      const count = right.get(unit) || 0;
      if (count > 0) {
        common += 1;
        right.set(unit, count - 1);
      }
    }
    return (2 * common) / (a.length + b.length);
  }
  const grams = (units) => {
    const result = new Map();
    for (let i = 0; i <= units.length - 3; i += 1) {
      const gram = units.slice(i, i + 3).join('');
      result.set(gram, (result.get(gram) || 0) + 1);
    }
    return result;
  };
  const left = grams(a);
  const right = grams(b);
  let common = 0;
  for (const [gram, count] of left) common += Math.min(count, right.get(gram) || 0);
  return (2 * common) / (a.length - 2 + b.length - 2);
}

/** Score one subtitle anchor against one timestamped ASR segment. */
export function scoreSyncText(subtitleText, transcriptText, language = '') {
  const subtitle = unitsFor(subtitleText, language);
  const transcript = unitsFor(transcriptText, language);
  if (!subtitle.length || !transcript.length) return 0;
  const overlap = diceSimilarity(subtitle, transcript);
  const lengthRatio = Math.min(subtitle.length, transcript.length) / Math.max(subtitle.length, transcript.length);
  // Penalize a short accidental overlap in a long transcript segment.
  return Math.max(0, Math.min(1, overlap * Math.sqrt(lengthRatio)));
}

/** Match each dense cue group to its best timestamped recognition segment. */
export function matchSubtitleGroups(groups, transcriptSegments, {
  language = '', minTextScore = 0.72,
} = {}) {
  if (!Array.isArray(groups) || !Array.isArray(transcriptSegments)) return [];
  const candidates = [];
  for (const group of groups) {
    let best = null;
    for (const segment of transcriptSegments) {
      if (!Number.isFinite(segment?.startMs) || !Number.isFinite(segment?.endMs)
        || segment.endMs <= segment.startMs) continue;
      const textScore = scoreSyncText(group.text, segment.text, language);
      if (!best || textScore > best.textScore) best = { group, segment, textScore };
    }
    if (best && best.textScore >= minTextScore) {
      candidates.push({
        groupId: group.id,
        subtitleStartMs: group.startMs,
        subtitleEndMs: group.endMs,
        transcriptStartMs: best.segment.startMs,
        transcriptEndMs: best.segment.endMs,
        transcriptText: best.segment.text,
        textScore: best.textScore,
        offsetMs: best.segment.startMs - group.startMs,
      });
    }
  }
  // One ASR segment cannot independently validate multiple distant subtitle groups.
  candidates.sort((a, b) => b.textScore - a.textScore);
  const selected = [];
  for (const candidate of candidates) {
    if (selected.some((match) => Math.abs(match.transcriptStartMs - candidate.transcriptStartMs) < 1500)) continue;
    selected.push(candidate);
  }
  return selected.sort((a, b) => a.subtitleStartMs - b.subtitleStartMs);
}

const median = (values) => {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
};

/** Estimate one global offset robustly; weak or inconsistent evidence is not actionable. */
export function estimateSubtitleOffset(matches, {
  minMatches = 3, maxDeviationMs = 1200, minAverageTextScore = 0.82,
} = {}) {
  const valid = (Array.isArray(matches) ? matches : []).filter((match) => Number.isFinite(match?.offsetMs)
    && Number.isFinite(match?.textScore) && match.textScore >= 0.72);
  const roughOffsetMs = median(valid.map((match) => match.offsetMs));
  if (roughOffsetMs === null) return { status: 'insufficient-evidence', canAutoApply: false, matchCount: 0 };
  const inliers = valid.filter((match) => Math.abs(match.offsetMs - roughOffsetMs) <= maxDeviationMs);
  const offsetMs = median(inliers.map((match) => match.offsetMs));
  const medianAbsoluteDeviationMs = median(inliers.map((match) => Math.abs(match.offsetMs - offsetMs)));
  const averageTextScore = inliers.length
    ? inliers.reduce((sum, match) => sum + match.textScore, 0) / inliers.length : 0;
  const canAutoApply = inliers.length >= minMatches
    && averageTextScore >= minAverageTextScore
    && medianAbsoluteDeviationMs <= maxDeviationMs / 2;
  return {
    status: canAutoApply ? 'high-confidence-offset' : 'review-needed',
    canAutoApply,
    offsetMs,
    matchCount: inliers.length,
    rejectedCount: valid.length - inliers.length,
    averageTextScore,
    medianAbsoluteDeviationMs,
    matches: inliers,
  };
}

/**
 * Plan bounded recognition work. Quick checks dense groups near current cue times
 * and only searches a local range. Extensive scans the source in reusable chunks
 * so a multi-minute/global offset can be found. ASR adapters should process these
 * windows sequentially and cache each recognized result.
 */
export function planSubtitleSync(groups, mediaDurationMs, {
  mode = 'quick', currentTimeMs = null, localRadiusMs = 45_000,
  quickAnchors = 1, audioWindowMs = 20_000, extensiveStrideMs = 15_000,
  maxWindows = 1000,
} = {}) {
  if (!Array.isArray(groups) || !Number.isFinite(mediaDurationMs) || mediaDurationMs <= 0) {
    return { mode, windows: [], selectedGroupIds: [] };
  }
  const validGroups = groups.filter((group) => Number.isFinite(group?.startMs)
      && Number.isFinite(group?.endMs) && group.endMs > group.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (mode === 'quick') {
    const center = Number.isFinite(currentTimeMs)
      ? Math.max(0, Math.min(mediaDurationMs, currentTimeMs)) : null;
    const radius = Math.max(0, localRadiusMs);
    const distanceToGroup = (group) => center === null || center >= group.startMs && center <= group.endMs
      ? 0 : center < group.startMs ? group.startMs - center : center - group.endMs;
    const ranked = [...validGroups].sort((a, b) => {
      const score = (group) => group.cueCount * 2 + Math.min(String(group.text || '').length, 80) / 20;
      if (center === null) return score(b) - score(a) || a.startMs - b.startMs;
      return distanceToGroup(a) - distanceToGroup(b) || score(b) - score(a);
    });
    const selected = [];
    for (const group of ranked) {
      if (center !== null && distanceToGroup(group) > radius) continue;
      if (selected.every((item) => Math.abs(item.startMs - group.startMs) >= 20_000)) selected.push(group);
      if (selected.length >= Math.max(1, Math.floor(quickAnchors))) break;
    }
    const windows = selected.map((group) => {
      const anchor = group.startMs;
      const from = Math.max(0, anchor - radius);
      return {
        startMs: from,
        endMs: Math.min(mediaDurationMs, anchor + radius
          + Math.max(audioWindowMs, group.endMs - group.startMs + 2500)),
        anchorGroupId: group.id,
        searchRadiusMs: radius,
      };
    });
    return {
      mode: 'quick', windows, selectedGroupIds: selected.map((group) => group.id),
      localOnly: true, reason: windows.length ? '' : 'no-dense-anchor-near-playhead',
    };
  }
  const size = Math.max(5000, audioWindowMs);
  const stride = Math.min(size, Math.max(5000, extensiveStrideMs));
  const windowLimit = Number.isFinite(maxWindows)
    ? Math.max(1, Math.min(1000, Math.floor(maxWindows))) : 1000;
  const windows = [];
  for (let startMs = 0; startMs < mediaDurationMs && windows.length < windowLimit; startMs += stride) {
    windows.push({ startMs, endMs: Math.min(mediaDurationMs, startMs + size), anchorGroupId: null });
  }
  return {
    mode: 'extensive', windows,
    selectedGroupIds: validGroups.map((group) => group.id),
    localOnly: false,
    truncated: Math.ceil(mediaDurationMs / stride) > windows.length,
  };
}

/**
 * Run the deterministic analysis stage after an ASR adapter has produced
 * timestamped transcript segments. This does not perform ASR, synthesize speech,
 * or modify cue times; callers must present a separate explicit apply action.
 */
export function analyzeSubtitleSync(cues, transcriptSegments, {
  language = '', grouping = {}, matching = {}, offset = {},
} = {}) {
  const groups = groupDenseSubtitleCues(cues, { language, ...grouping });
  if (!groups.length) {
    return { status: 'no-dense-cues', language, groups, matches: [], estimate: null, canApply: false };
  }
  if (!Array.isArray(transcriptSegments) || !transcriptSegments.length) {
    return { status: 'no-transcript', language, groups, matches: [], estimate: null, canApply: false };
  }
  const matches = matchSubtitleGroups(groups, transcriptSegments, { language, ...matching });
  const estimate = estimateSubtitleOffset(matches, offset);
  return {
    status: estimate.status,
    language,
    groups,
    matches,
    estimate,
    // Candidate only. The owner must invoke an explicit cue-offset action.
    canApply: estimate.canAutoApply,
  };
}

