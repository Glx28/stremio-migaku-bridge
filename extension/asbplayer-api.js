const ASB_CHANNEL = 'asbplayer-external-v1';
const TIMEOUT_MS = 8_000;

export function captureCompletionWaitMs(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 1_000;
  return Math.min(20_000, Math.max(1_000, endMs - startMs + 1_000));
}

export function getCueCaptureMismatch(result, expectedCueText) {
  if (result.trackNumber !== undefined && result.targetTrackNumber !== undefined
    && result.trackNumber !== result.targetTrackNumber) {
    return 'ASBPlayer captured a different subtitle track. Set its target track, then retry.';
  }
  const normalize = (text) => String(text || '').trim().replace(/\s+/g, ' ');
  if (result.cueText && normalize(result.cueText) !== normalize(expectedCueText)) {
    return 'ASBPlayer captured a different subtitle cue. Select the target cue in ASBPlayer, then retry.';
  }
  return '';
}

function send(port, method, params = {}) {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('ASBPlayer did not respond in time.')), TIMEOUT_MS);
    const onMessage = (message) => {
      if (message?.id !== id) return;
      if (message.error) finish(new Error(message.error.message || 'ASBPlayer request failed.'));
      else finish(null, message.result);
    };
    const onDisconnect = () => finish(new Error('ASBPlayer connection closed.'));
    function finish(error, result) {
      clearTimeout(timer);
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
      if (error) reject(error);
      else resolve(result);
    }
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(onDisconnect);
    try { port.postMessage({ jsonrpc: '2.0', id, method, params }); }
    catch (error) { finish(error); }
  });
}

function getExtensionId(value) {
  const id = String(value || '').trim();
  if (!/^[a-p]{32}$/.test(id)) throw new Error('Enter a valid ASBPlayer extension ID.');
  return id;
}

export async function checkStremioInAsb({ extensionId }) {
  return withApprovedAsbConnection(extensionId, async (send) => {
    const media = await getActiveStreamingMedia(send);
    const subtitles = await send('get-subtitles', { mediaId: media.id });
    const cues = Array.isArray(subtitles?.subtitles) ? subtitles.subtitles : [];
    const tracks = Array.isArray(media.loadedSubtitles) ? media.loadedSubtitles : [];
    return {
      title: String(media.title || 'Stremio stream').slice(0, 160),
      cueCount: cues.length,
      trackCount: tracks.length,
      hasCues: cues.some((cue) => typeof cue?.text === 'string' && cue.text.trim()),
    };
  });
}

export async function supportsAsbCaptureMedia({ extensionId, tabUrl }) {
  return withApprovedAsbConnection(extensionId, async (send) => {
    try {
      await send('get-mining-history', { limit: 1 });
      return true;
    } catch (error) {
      if (error.message === 'Method not found') return false;
      throw error;
    }
  }, tabUrl);
}

export async function loadSubtitleIntoAsb({ extensionId, file }) {
  const result = await loadSubtitlesIntoAsb({ extensionId, files: [file] });
  return { ...result, hasCues: result.trackCount === 1 && result.hasCues };
}

export async function loadSubtitlesIntoAsb({ extensionId, files }) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 2) {
    throw new Error('Select one target subtitle and optionally one secondary subtitle.');
  }
  const uniqueFiles = new Set(files.map((file) => file?.name));
  if (uniqueFiles.size !== files.length || files.some((file) => !file?.name || !file?.base64)) {
    throw new Error('Subtitle track names must be unique and contain subtitle data.');
  }
  return withApprovedAsbConnection(extensionId, async (send) => {
    const media = await getActiveStreamingMedia(send);
    const existing = Array.isArray(media.loadedSubtitles) ? media.loadedSubtitles : [];
    const loadedByName = new Map(existing
      .filter((track) => track?.fileName && Number.isInteger(track.trackNumber))
      .map((track) => [track.fileName, track]));
    const missingFiles = files.filter((file) => !loadedByName.has(file.name));
    if (missingFiles.length) {
      await send('load-subtitles', {
        mediaId: media.id,
        // ASBPlayer replaces the media's loaded track set on each load request.
        // Resend both selected tracks when either one is missing.
        files,
      });
    }

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tracks = await send('get-bound-media');
      const current = tracks?.media?.find((item) => item.id === media.id);
      const loadedTracks = files.map((file) => current?.loadedSubtitles?.find((item) => item.fileName === file.name));
      if (loadedTracks.every((item) => Number.isInteger(item?.trackNumber))) {
        const result = await send('get-subtitles', {
          mediaId: media.id, trackNumbers: loadedTracks.map((item) => item.trackNumber),
        });
        const cues = Array.isArray(result?.subtitles) ? result.subtitles : [];
        if (cues.some((cue) => typeof cue?.text === 'string' && cue.text.trim())) {
          const trackNumbers = loadedTracks.map((item) => item.trackNumber);
        let captureMediaSupported = false;
        try {
          await send('get-mining-history', { limit: 1 });
          captureMediaSupported = true;
        } catch (error) {
          if (error.message !== 'Method not found') throw error;
        }
          return { title: String(media.title || 'Stremio stream').slice(0, 160), cueCount: cues.length,
            trackCount: loadedTracks.length, hasCues: true, alreadyLoaded: missingFiles.length === 0,
            captureMediaSupported, trackNumbers, cues: cues.map((cue) => ({
              text: String(cue.text || ''), start: Number(cue.start), end: Number(cue.end), track: Number(cue.track),
            })).filter((cue) => cue.text.trim() && Number.isFinite(cue.start) && Number.isFinite(cue.end)),
          };
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return { title: String(media.title || 'Stremio stream').slice(0, 160), cueCount: 0,
      trackCount: 0, hasCues: false };
  });
}

export async function captureCurrentCueMedia({ extensionId, startMs, endMs, tabUrl }) {
  return withApprovedAsbConnection(extensionId, async (send) => {
    const media = await getActiveStreamingMedia(send);
    const tracks = Array.isArray(media.loadedSubtitles) ? media.loadedSubtitles : [];
    const targetTrack = tracks.find((track) => /^stremio-target-/i.test(track.fileName || '')) || tracks[0];
    if (!Number.isInteger(targetTrack?.trackNumber)) throw new Error('Load target subtitles into ASBPlayer first.');
    if (Number.isFinite(startMs)) {
      await send('seek-timestamp', { mediaId: media.id, timestamp: Math.max(0, startMs) / 1000 });
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    const cardId = crypto.randomUUID();
    const baseRequest = {
      mediaId: media.id,
      postMineAction: 0,
      fields: {},
    };
    let mined;
    let supportsCaptureVerification = true;
    try {
      mined = await send('mine-subtitle', {
        ...baseRequest,
        asbplayerCardId: cardId,
        forceCapture: ['audio', 'image'],
      });
    } catch (error) {
      if (!/invalid params|forceCapture|asbplayerCardId/i.test(error.message || '')) throw error;
      // v1.23 accepts mining but predates forced media capture and queryable history.
      supportsCaptureVerification = false;
      mined = await send('mine-subtitle', baseRequest);
    }
    if (mined?.published === false) throw new Error('ASBPlayer could not mine the active subtitle.');
    if (!supportsCaptureVerification) {
      const captureWaitMs = captureCompletionWaitMs(startMs, endMs);
      await new Promise((resolve) => setTimeout(resolve, captureWaitMs));
      return { published: true, historyAvailable: false, captureVerificationSupported: false, captureWaitMs };
    }

    for (let attempt = 0; attempt < 20; attempt += 1) {
      let history;
      try { history = await send('get-mining-history', { limit: 10 }); }
      catch {
        return { published: true, historyAvailable: false, captureVerificationSupported: false };
      }
      const match = (history?.cards || []).find((card) => card?.id === cardId);
      if (match && (match.audio?.base64 || match.image?.base64
        || match.audio?.error || match.image?.error)) {
        const audio = match.audio?.base64 ? {
          base64: match.audio.base64,
          extension: String(match.audio.extension || 'mp3').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp3',
        } : undefined;
        const image = match.image?.base64 ? {
          base64: match.image.base64,
          extension: String(match.image.extension || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png',
        } : undefined;
        return {
          published: true,
          historyAvailable: true,
          cueStartMs: match.subtitle?.start,
          cueText: match.subtitle?.text || '',
          trackNumber: match.subtitle?.track,
          targetTrackNumber: targetTrack.trackNumber,
          audioCaptured: Boolean(audio),
          imageCaptured: Boolean(image),
          media: audio || image ? { audio, image } : undefined,
          audioError: match.audio?.error || '',
          imageError: match.image?.error || '',
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    return { published: true, historyAvailable: true, audioCaptured: false, imageCaptured: false };
  }, tabUrl);
}

async function withApprovedAsbConnection(extensionId, operation, suppliedTabUrl) {
  const id = getExtensionId(extensionId);
  let tabUrl = suppliedTabUrl;
  if (!tabUrl) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabUrl = tab?.url;
  }
  let tabOrigin;
  try { tabOrigin = new URL(tabUrl).origin; } catch { tabOrigin = ''; }
  if (tabOrigin !== 'https://web.stremio.com') {
    throw new Error('Open the Stremio stream in the active tab, then retry.');
  }

  let port;
  try {
    port = chrome.runtime.connect(id, { name: ASB_CHANNEL });
  } catch {
    throw new Error('Could not connect to ASBPlayer. Install its browser extension and check the extension ID.');
  }

  try {
    const approval = await send(port, 'initialize', { name: 'Stremio Addon Bridge', version: '0.3.26' });
    if (approval?.state === 'pending') throw new Error('Approve Stremio Addon Bridge in the ASBPlayer popup, then check again.');
    if (approval?.state !== 'approved') throw new Error('ASBPlayer did not approve this extension connection.');

    return await operation((method, params) => send(port, method, params));
  } finally {
    port?.disconnect();
  }
}

async function getActiveStreamingMedia(send) {
  const bound = await send('get-bound-media');
  const media = (bound?.media || []).filter((item) => item.type === 'streaming' && item.active);
  if (media.length > 1) throw new Error('ASBPlayer sees multiple active streams. Close extra video players, then retry.');
  if (media.length !== 1) throw new Error('ASBPlayer does not see the active Stremio stream yet. Start playback, then retry.');
  return media[0];
}
