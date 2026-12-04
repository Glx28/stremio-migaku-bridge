/**
 * Test-only condensed-audio interval planning.
 * `eligible` must come from Migaku; this module does not classify subtitle text.
 */
export function buildCondensedAudioPlan(cues, {
  durationMs = Infinity,
  paddingBeforeMs = 200,
  paddingAfterMs = 200,
  mergeGapMs = 250,
} = {}) {
  if (!Array.isArray(cues)) throw new TypeError('Subtitle cues must be an array.');
  for (const [name, value] of Object.entries({ durationMs, paddingBeforeMs, paddingAfterMs, mergeGapMs })) {
    if (value !== Infinity && (!Number.isFinite(value) || value < 0)) {
      throw new RangeError(`${name} must be nonnegative.`);
    }
  }

  const selected = cues.filter((cue) => cue?.eligible === true
    && typeof cue.text === 'string' && cue.text.trim()
    && Number.isFinite(cue.startMs) && Number.isFinite(cue.endMs)
    && cue.startMs >= 0 && cue.endMs > cue.startMs)
    .sort((left, right) => left.startMs - right.startMs);
  const pieces = [];

  for (const cue of selected) {
    const startMs = Math.max(0, cue.startMs - paddingBeforeMs);
    const endMs = Math.min(durationMs, cue.endMs + paddingAfterMs);
    if (endMs <= startMs) continue;
    const previous = pieces.at(-1);
    if (previous && (cue.startMs - previous.lastCueEndMs <= mergeGapMs || startMs <= previous.endMs)) {
      previous.endMs = Math.max(previous.endMs, endMs);
      previous.lastCueEndMs = Math.max(previous.lastCueEndMs, cue.endMs);
      previous.cueIds.push(cue.id);
    } else {
      pieces.push({ startMs, endMs, lastCueEndMs: cue.endMs, cueIds: [cue.id] });
    }
  }

  return pieces.map(({ startMs, endMs, cueIds }) => ({ startMs, endMs, cueIds }));
}
