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
