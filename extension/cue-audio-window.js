export const CUE_AUDIO_PRE_ROLL_MS = 4_000;
export const CUE_AUDIO_POST_ROLL_MS = 8_000;
export const MAX_CUE_AUDIO_MS = 90_000;
export const CUE_AUDIO_DURATION_TOLERANCE_MS = 250;
export const MAX_CUE_CAPTURE_WALL_MS = 20 * 60_000;
export const CUE_CAPTURE_INITIAL_GRACE_MS = 10_000;
export const CUE_CAPTURE_STALL_ALLOWANCE_MS = 120_000;

export function cueAudioCaptureWallBudget(captureStartMs, captureEndMs, playbackRate = 1) {
  if (![captureStartMs, captureEndMs, playbackRate].every(Number.isFinite)
    || captureStartMs < 0 || captureEndMs <= captureStartMs || playbackRate <= 0) {
    throw new Error('The selected subtitle cue has invalid capture timing.');
  }
  const expectedPlaybackMs = (captureEndMs - captureStartMs) / playbackRate;
  return {
    initialMs: Math.min(MAX_CUE_CAPTURE_WALL_MS,
      Math.max(12_000, Math.ceil(expectedPlaybackMs + CUE_CAPTURE_INITIAL_GRACE_MS))),
    hardLimitMs: Math.min(MAX_CUE_CAPTURE_WALL_MS,
      Math.max(12_000, Math.ceil(expectedPlaybackMs + CUE_CAPTURE_STALL_ALLOWANCE_MS))),
  };
}

export function cueAudioWindow(startMs, endMs, mediaDurationMs = null) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)
    || startMs < 0 || endMs <= startMs || endMs - startMs > MAX_CUE_AUDIO_MS) {
    throw new Error('The selected subtitle cue has invalid timing.');
  }
  // Container metadata is approximate. Use it to trim padding only when it
  // covers the requested cue; never shorten or reject the cue itself.
  const duration = Number.isFinite(mediaDurationMs) && mediaDurationMs >= endMs
    ? mediaDurationMs : null;

  let start = Math.max(0, startMs - CUE_AUDIO_PRE_ROLL_MS);
  let end = Math.min(duration ?? Infinity, endMs + CUE_AUDIO_POST_ROLL_MS);
  const cueDuration = endMs - startMs;
  if (end - start > MAX_CUE_AUDIO_MS) {
    let excess = end - start - MAX_CUE_AUDIO_MS;
    const postPadding = Math.max(0, end - endMs);
    const trimPost = Math.min(excess, postPadding);
    end -= trimPost;
    excess -= trimPost;
    const prePadding = Math.max(0, startMs - start);
    start += Math.min(excess, prePadding);
  }
  if (end - start < cueDuration) {
    throw new Error('The selected subtitle cue exceeds the supported media window.');
  }
  return { startMs: start, endMs: end };
}

export function hasCompleteCueAudio({ durationMs, captureStartMs, cueEndMs, playbackRate = 1 }) {
  if (![durationMs, captureStartMs, cueEndMs, playbackRate].every(Number.isFinite)
    || durationMs < 0 || captureStartMs < 0 || cueEndMs <= captureStartMs || playbackRate <= 0) return false;
  const requiredMs = (cueEndMs - captureStartMs) / playbackRate;
  return durationMs + CUE_AUDIO_DURATION_TOLERANCE_MS >= requiredMs;
}

