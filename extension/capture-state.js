export function isReusableTabAudioCapture({
  requestedTabId,
  capturedTabId,
  audioTrackReadyState,
  audioContextState,
}) {
  return Number.isInteger(requestedTabId)
    && requestedTabId === capturedTabId
    && audioTrackReadyState === 'live'
    && audioContextState === 'running';
}

export function selectCaptureMode({ tabCaptureAvailable, nativeBuild }) {
  if (tabCaptureAvailable) return 'tab';
  return nativeBuild ? 'media-source' : null;
}

export function shouldUseSourceAudioFallback(error, hasSourceCue) {
  return Boolean(hasSourceCue)
    && /^(?:TAB_AUDIO|AUDIO)_/.test(String(error?.code || ''));
}

export async function restorePlaybackAfterCapture(video, wasPaused, activeVideo = video, originalTime = video?.currentTime) {
  // Stremio can replace its <video> node while seeking a selected cue. Restore
  // the current player element when available, not only the element captured
  // when the subtitle panel first mounted.
  const target = activeVideo || video;
  if (!target) return;
  if (Number.isFinite(originalTime) && Number.isFinite(target.currentTime)
    && Math.abs(target.currentTime - originalTime) > 0.08) {
    if (!target.paused) target.pause();
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        target.removeEventListener?.('seeked', finish);
        resolve();
      };
      const timeout = setTimeout(finish, 1500);
      target.addEventListener?.('seeked', finish, { once: true });
      try {
        target.currentTime = originalTime;
        if (!target.seeking && Math.abs(target.currentTime - originalTime) <= 0.08) finish();
      } catch { finish(); }
    });
  }
  if (wasPaused) {
    if (!target.paused) target.pause();
    return;
  }
  if (target.paused && typeof target.play === 'function') await target.play().catch(() => {});
}

export function isSupportedVideoOrigin(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://web.stremio.com'
      || url.hostname === 'crunchyroll.com'
      || url.hostname.endsWith('.crunchyroll.com');
  } catch { return false; }
}

export function isSupportedVideoPage(value) {
  try {
    const url = new URL(value);
    if (url.origin === 'https://web.stremio.com') return url.hash.includes('/player/');
    return (url.hostname === 'crunchyroll.com' || url.hostname.endsWith('.crunchyroll.com'))
      && /^\/(?:[a-z]{2,3}\/)?watch\//i.test(url.pathname);
  } catch { return false; }
}
