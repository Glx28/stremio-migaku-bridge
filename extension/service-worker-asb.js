import { BUILD_VARIANT } from './variant.js';
import { captureCurrentCueMedia, getCueCaptureMismatch } from './asbplayer-api.js';

const MEDIA_KEY = 'latestCapturedCueMedia';
const CAPTURE_TAB_KEY = 'directCaptureTabId';

function isStremioSender(sender) {
  try { return new URL(sender.tab?.url || '').origin === 'https://web.stremio.com'; }
  catch { return false; }
}

async function ensureOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'BLOBS'],
    justification: 'Capture a selected Stremio cue in memory for Migaku sentence mining.',
  });
}

async function offscreenMessage(message) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
  if (!response?.ok) throw new Error(response?.error || 'The in-memory media capture could not complete.');
  return response;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'offscreen') return false;

  if (message?.type === 'tab-audio-capture-status') {
    void chrome.storage.session.get(CAPTURE_TAB_KEY).then(async (stored) => {
      const requestedTabId = Number.isInteger(message.tabId) ? message.tabId : sender.tab?.id;
      const running = Number.isInteger(requestedTabId) && stored[CAPTURE_TAB_KEY] === requestedTabId;
      sendResponse({ running });
    }).catch(() => sendResponse({ running: false }));
    return true;
  }

  if (message?.type === 'start-tab-audio-capture') {
    const extensionPopup = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('popup.html'));
    void (async () => {
      if (!extensionPopup || !Number.isInteger(message.tabId) || typeof message.streamId !== 'string') {
        throw new Error('Start the capture from the Stremio Addon Bridge popup.');
      }
      const tab = await chrome.tabs.get(message.tabId);
      if (new URL(tab.url).origin !== 'https://web.stremio.com') throw new Error('Open a Stremio stream first.');
      await offscreenMessage({ type: 'offscreen-start-tab-capture', streamId: message.streamId });
      await chrome.storage.session.set({ [CAPTURE_TAB_KEY]: message.tabId });
      sendResponse({ ok: true });
    })().catch((error) => sendResponse({ ok: false, error: error.message || 'Could not start tab audio capture.' }));
    return true;
  }

  if (message?.type === 'begin-cue-capture') {
    if (!isStremioSender(sender) || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Open a Stremio stream before mining a sentence.' });
      return false;
    }
    void (async () => {
      const stored = await chrome.storage.session.get(CAPTURE_TAB_KEY);
      if (stored[CAPTURE_TAB_KEY] !== sender.tab.id) {
        throw new Error('Audio capture is not active. Reopen the extension and click Start learning.');
      }
      let audioStarted = false;
      try {
        const screenshot = await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' });
        const image = await offscreenMessage({
          type: 'offscreen-crop-screenshot', screenshot, rect: message.videoRect,
        });
        await chrome.storage.session.set({ [`cue-image-${message.requestId}`]: image.base64 });
        // Finish frame processing before recording starts so screenshot work
        // does not become silence at the beginning of the sentence clip.
        await offscreenMessage({ type: 'offscreen-start-cue-audio', requestId: message.requestId });
        audioStarted = true;
        sendResponse({ ok: true, imageCaptured: true });
      } catch (error) {
        if (audioStarted) await offscreenMessage({ type: 'offscreen-stop-cue-audio', requestId: message.requestId }).catch(() => {});
        await chrome.storage.session.remove(`cue-image-${message.requestId}`).catch(() => {});
        throw error;
      }
    })().catch((error) => sendResponse({ ok: false, error: error.message || 'Could not capture the video frame.' }));
    return true;
  }

  if (message?.type === 'end-cue-capture') {
    if (!isStremioSender(sender) || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Open a Stremio stream before finishing cue capture.' });
      return false;
    }
    void (async () => {
      const [audio, stored] = await Promise.all([
        offscreenMessage({ type: 'offscreen-stop-cue-audio', requestId: message.requestId }),
        chrome.storage.session.get(`cue-image-${message.requestId}`),
      ]);
      const imageBase64 = stored[`cue-image-${message.requestId}`];
      await chrome.storage.session.remove(`cue-image-${message.requestId}`);
      if (!audio.base64 || !imageBase64) throw new Error('The cue capture did not produce both audio and image.');
      const mediaKey = crypto.randomUUID();
      await chrome.storage.session.set({ [MEDIA_KEY]: {
        mediaKey,
        createdAt: Date.now(),
        media: {
          audio: { base64: audio.base64, extension: audio.extension || 'webm' },
          image: { base64: imageBase64, extension: 'png' },
        },
      } });
      sendResponse({ ok: true, result: {
        published: true,
        historyAvailable: true,
        captureVerificationSupported: true,
        audioCaptured: true,
        imageCaptured: true,
        mediaKey,
      } });
    })().catch((error) => sendResponse({ ok: false, error: error.message || 'Could not finish cue capture.' }));
    return true;
  }

  if (message?.type === 'get-captured-cue-media') {
    if (!isStremioSender(sender) || typeof message.mediaKey !== 'string') {
      sendResponse({ ok: false, error: 'Captured media is available only from the Stremio tab.' });
      return false;
    }
    void chrome.storage.session.get(MEDIA_KEY).then(async (stored) => {
      const item = stored[MEDIA_KEY];
      if (!item || item.mediaKey !== message.mediaKey || Date.now() - item.createdAt > 10 * 60_000) {
        sendResponse({ ok: false, error: 'Captured media expired. Capture the cue again.' });
        return;
      }
      await chrome.storage.session.remove(MEDIA_KEY);
      sendResponse({ ok: true, media: item.media });
    }).catch(() => sendResponse({ ok: false, error: 'Could not read captured media from extension memory.' }));
    return true;
  }

  if (message?.type === 'capture-active-cue' && BUILD_VARIANT === 'asbplayer') {
    const requestId = String(message.requestId || '');
    const tabUrl = sender.tab?.url || '';
    if (!isStremioSender(sender) || !Number.isFinite(message.startMs)
      || !Number.isFinite(message.endMs) || message.endMs < message.startMs
      || typeof message.cueText !== 'string' || message.cueText.length > 5000) {
      sendResponse({ requestId, ok: false, error: 'Open a Stremio stream before capturing a cue.' });
      return false;
    }
    void (async () => {
      const { asbExtensionId } = await chrome.storage.local.get({
        asbExtensionId: 'hkledmpjpaehamkiehglnbelcpdflcab',
      });
      const result = await captureCurrentCueMedia({
        extensionId: asbExtensionId,
        startMs: message.startMs,
        endMs: message.endMs,
        tabUrl,
      });
      const mismatch = getCueCaptureMismatch(result, message.cueText);
      if (mismatch) throw new Error(mismatch);
      const response = { ...result };
      if (response.media) {
        const mediaKey = crypto.randomUUID();
        await chrome.storage.session.set({ [MEDIA_KEY]: { mediaKey, createdAt: Date.now(), media: response.media } });
        delete response.media;
        response.mediaKey = mediaKey;
      }
      sendResponse({ requestId, ok: true, result: response });
    })().catch((error) => sendResponse({
      requestId,
      ok: false,
      error: error.message || 'ASBPlayer could not capture this cue.',
    }));
    return true;
  }

  return false;
});
