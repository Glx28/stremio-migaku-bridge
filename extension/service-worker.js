import { createMigakuCard } from './migaku-creator.js';
import { shouldUseSourceAudioFallback } from './capture-state.js';
import { cueAudioCaptureWallBudget, cueAudioWindow, hasCompleteCueAudio } from './cue-audio-window.js';

const MEDIA_KEY = 'latestCapturedCueMedia';
const CAPTURE_TAB_KEY = 'directCaptureTabId';
const CAPTURE_MODE_KEY = 'directCaptureMode';
const ACTION_ICONS = {
  idle: { '16': 'icons/icon-16.png', '32': 'icons/icon-32.png' },
  needed: { '16': 'icons/action-click-16.png', '32': 'icons/action-click-32.png' },
  ready: { '16': 'icons/icon-16.png', '32': 'icons/icon-32.png' },
};
const ACTION_TITLES = {
  idle: 'Open a Stremio or Crunchyroll video to enable recording',
  needed: 'Click Stremio Addon Bridge to enable recording',
  ready: 'Sentence recording ready for this video',
};

async function setActionState(state, tabId) {
  const target = Number.isInteger(tabId) ? { tabId } : {};
  await Promise.all([
    chrome.action.setIcon({ ...target, path: ACTION_ICONS[state] }),
    chrome.action.setTitle({ ...target, title: ACTION_TITLES[state] }),
    chrome.action.setBadgeText({ ...target, text: '' }),
  ]);
}

function cueCaptureModeKey(requestId) {
  return `cue-capture-mode-${requestId}`;
}

function cueExpectedAudioKey(requestId) {
  return `cue-expected-audio-${requestId}`;
}

function isCrunchyrollWatchUrl(value) {
  try {
    const url = new URL(value || '');
    return url.protocol === 'https:' && url.hostname === 'www.crunchyroll.com'
      && !url.username && !url.password
      && /^\/watch\/[^/]+(?:\/[^/]+)?\/?$/.test(url.pathname);
  }
  catch { return false; }
}

function isSupportedMediaUrl(value) {
  try {
    return new URL(value || '').origin === 'https://web.stremio.com' || isCrunchyrollWatchUrl(value);
  } catch { return false; }
}

function isStremioSender(sender) {
  try { return new URL(sender.tab?.url || '').origin === 'https://web.stremio.com'; }
  catch { return false; }
}

function isSupportedMediaSender(sender) {
  return Number.isInteger(sender?.tab?.id) && isSupportedMediaUrl(sender.tab.url);
}

function isSupportedCaptureTabUrl(value) {
  try {
    const url = new URL(value || '');
    return (url.origin === 'https://web.stremio.com' && url.href.includes('#/player/'))
      || isCrunchyrollWatchUrl(value);
  } catch { return false; }
}

async function seekVideoForCuePreRoll(tabId, expectedCueStartMs, captureStartMs) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: (expectedStartMs, captureStart) => new Promise((resolve) => {
      const visibleVideos = [...document.querySelectorAll('video')]
        .filter((video) => video.getBoundingClientRect().width > 0
          && video.getBoundingClientRect().height > 0
          && Math.abs(video.currentTime * 1000 - expectedStartMs) <= 2_000)
        .sort((a, b) => Math.abs(a.currentTime * 1000 - expectedStartMs)
          - Math.abs(b.currentTime * 1000 - expectedStartMs)
          || b.getBoundingClientRect().width * b.getBoundingClientRect().height
            - a.getBoundingClientRect().width * a.getBoundingClientRect().height);
      const [video] = visibleVideos;
      if (!video || !video.paused || video.seeking) {
        resolve({ ok: false, reason: 'Stremio video was not paused at the selected cue.' });
        return;
      }
      const targetSeconds = captureStart / 1000;
      if (Math.abs(video.currentTime - targetSeconds) < 0.04) {
        resolve({ ok: true, currentTimeMs: video.currentTime * 1000, playbackRate: video.playbackRate });
        return;
      }
      let timeout;
      const finish = (ok) => {
        clearTimeout(timeout);
        video.removeEventListener('seeked', onSeeked);
        resolve({ ok, currentTimeMs: video.currentTime * 1000, playbackRate: video.playbackRate });
      };
      const onSeeked = () => {
        if (!video.seeking && Math.abs(video.currentTime - targetSeconds) < 0.12) finish(true);
      };
      video.addEventListener('seeked', onSeeked);
      timeout = setTimeout(() => finish(false), 8_000);
      video.currentTime = targetSeconds;
      onSeeked();
    }),
    args: [expectedCueStartMs, captureStartMs],
  });
  const result = results?.[0]?.result;
  if (!result?.ok) throw new Error('Stremio could not seek to the audio pre-roll point. Retry the sentence capture.');
  return result;
}

async function ensureOffscreenDocument() {
  if (!chrome.offscreen?.createDocument) throw new Error('This browser does not support the required in-memory media processor.');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'BLOBS', 'WORKERS'],
    justification: 'Capture a selected Stremio cue in memory for Migaku sentence mining.',
  });
}

async function offscreenMessage(message) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
  if (!response?.ok) {
    const error = new Error(response?.error || 'The in-memory media capture could not complete.');
    if (response?.code) error.code = response.code;
    throw error;
  }
  return response;
}

async function tabCaptureStatus(tabId, stored) {
  const matchesTab = Number.isInteger(tabId) && stored[CAPTURE_TAB_KEY] === tabId;
  const mode = matchesTab ? stored[CAPTURE_MODE_KEY] || 'tab' : '';
  if (!matchesTab) return { running: false, mode: '' };
  if (mode === 'media-source') return { running: true, mode };
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (!contexts.length) return { running: false, mode: '' };
  const state = await chrome.runtime.sendMessage({
    target: 'offscreen', type: 'offscreen-tab-capture-status', tabId,
  }).catch(() => null);
  return state?.running ? { running: true, mode } : { running: false, mode: '' };
}

async function updateActionForTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!isSupportedCaptureTabUrl(tab.url)) {
      await setActionState('idle', tabId);
      return;
    }
    const stored = await chrome.storage.session.get([CAPTURE_TAB_KEY, CAPTURE_MODE_KEY]);
    const status = await tabCaptureStatus(tabId, stored);
    await setActionState(status.running ? 'ready' : 'needed', tabId);
  } catch { /* A tab can close while its toolbar state is being refreshed. */ }
}

chrome.tabs.onActivated.addListener(({ tabId }) => { void updateActionForTab(tabId); });
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.status === 'complete' || changeInfo.url)) void updateActionForTab(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.get(CAPTURE_TAB_KEY).then(async (stored) => {
    if (stored[CAPTURE_TAB_KEY] !== tabId) return;
    await chrome.storage.session.remove([CAPTURE_TAB_KEY, CAPTURE_MODE_KEY]);
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (activeTab?.id) await updateActionForTab(activeTab.id);
  }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
    if (tab?.id) return updateActionForTab(tab.id);
  });
});
chrome.runtime.onInstalled.addListener(() => {
  void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
    if (tab?.id) return updateActionForTab(tab.id);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'offscreen') return false;

  if (message?.type === 'tab-audio-capture-status') {
    void chrome.storage.session.get([CAPTURE_TAB_KEY, CAPTURE_MODE_KEY]).then(async (stored) => {
      const requestedTabId = Number.isInteger(message.tabId) ? message.tabId : sender.tab?.id;
      const status = await tabCaptureStatus(requestedTabId, stored);
      if (sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('popup.html'))
        && Number.isInteger(requestedTabId)) {
        const tab = await chrome.tabs.get(requestedTabId).catch(() => null);
        const isPlayer = tab && isSupportedCaptureTabUrl(tab.url);
        await setActionState(!isPlayer ? 'idle' : status.running ? 'ready' : 'needed', requestedTabId);
      }
      sendResponse(status);
    }).catch(() => sendResponse({ running: false, mode: '' }));
    return true;
  }

  if (message?.type === 'start-tab-audio-capture') {
    const extensionPopup = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('popup.html'));
    void (async () => {
      if (!extensionPopup || !Number.isInteger(message.tabId)
        || !['tab', 'media-source'].includes(message.mode)
        || (message.mode === 'tab' && typeof message.streamId !== 'string')) {
        throw new Error('Start capture from the Stremio Addon Bridge popup.');
      }
      const tab = await chrome.tabs.get(message.tabId);
      if (!isSupportedCaptureTabUrl(tab.url)) throw new Error('Open a Stremio or Crunchyroll video first.');
      const mode = message.mode === 'media-source' ? 'media-source' : 'tab';
      if (isCrunchyrollWatchUrl(tab.url) && mode !== 'tab') {
        throw new Error('Crunchyroll capture uses browser tab audio; direct media-source capture is unavailable.');
      }
      if (mode === 'tab') {
        if (typeof message.streamId !== 'string' || !chrome.tabCapture?.getMediaStreamId) {
          throw new Error('This browser does not support tab audio capture for this video.');
        }
        await offscreenMessage({ type: 'offscreen-start-tab-capture', streamId: message.streamId, tabId: message.tabId });
      } else if (!chrome.offscreen?.createDocument) {
        throw new Error('This browser does not support the required in-memory media processor.');
      }
      await chrome.storage.session.set({ [CAPTURE_TAB_KEY]: message.tabId, [CAPTURE_MODE_KEY]: mode });
      await setActionState('ready', message.tabId);
      sendResponse({ ok: true });
    })().catch((error) => sendResponse({ ok: false, error: error.message || 'Could not start tab audio capture.' }));
    return true;
  }

  if (message?.type === 'begin-cue-capture') {
    if (!isSupportedMediaSender(sender) || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Open a Stremio or Crunchyroll video before mining a sentence.' });
      return false;
    }
    void (async () => {
      const sourceKey = `cue-source-${message.requestId}`;
      const stored = await chrome.storage.session.get([CAPTURE_TAB_KEY, CAPTURE_MODE_KEY]);
      const activeCapture = await tabCaptureStatus(sender.tab.id, stored);
      if (!activeCapture.running) {
        await setActionState('needed', sender.tab.id);
        throw new Error('Audio capture is not active. Reopen the extension and click Start learning.');
      }
      const mode = stored[CAPTURE_MODE_KEY] || 'tab';
      let sourceCue = null;
      if (isStremioSender(sender) && typeof message.mediaSourceUrl === 'string' && message.mediaSourceUrl) {
        try {
          const source = new URL(message.mediaSourceUrl);
          if (['http:', 'https:'].includes(source.protocol) && !source.username && !source.password
            && Number.isFinite(message.startMs) && Number.isFinite(message.endMs)
            && message.startMs >= 0 && message.endMs > message.startMs
            && await chrome.permissions.contains({ origins: [`${source.origin}/*`] })) {
            sourceCue = { url: source.href, startMs: message.startMs, endMs: message.endMs };
          }
        } catch { /* Tab capture can still succeed without a direct-source fallback. */ }
      }
      if (mode === 'media-source') {
        if (!sourceCue) {
          let source;
          try { source = new URL(message.mediaSourceUrl); } catch { throw new Error('This stream does not expose a direct media URL for cue capture.'); }
          if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password) {
            throw new Error('This stream does not expose a supported direct media URL for cue capture.');
          }
          if (!Number.isFinite(message.startMs) || !Number.isFinite(message.endMs)
            || message.startMs < 0 || message.endMs <= message.startMs) {
            throw new Error('The selected subtitle cue has invalid timing.');
          }
          if (!await chrome.permissions.contains({ origins: [`${source.origin}/*`] })) {
          throw new Error('Allow access to this stream source, then load the subtitles again.');
          }
          sourceCue = { url: source.href, startMs: message.startMs, endMs: message.endMs };
        }
        await chrome.storage.session.set({ [`cue-source-${message.requestId}`]: sourceCue });
        sendResponse({ ok: true, imageCaptured: false, mode });
        return;
      }
      let audioStarted = false;
      try {
        const audioWindow = cueAudioWindow(message.startMs, message.endMs);
        const screenshot = await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' });
        const image = await offscreenMessage({
          type: 'offscreen-crop-screenshot', screenshot, rect: message.videoRect,
        });
        // Screenshot the exact cue frame first, then seek back so tab audio has
        // genuine spoken pre-roll instead of a silent delay before the cue.
        const seek = await seekVideoForCuePreRoll(sender.tab.id, message.startMs, audioWindow.startMs);
        await chrome.storage.session.set({ [cueExpectedAudioKey(message.requestId)]: {
          captureStartMs: audioWindow.startMs,
          cueEndMs: message.endMs,
          playbackRate: seek.playbackRate,
        } });
        await offscreenMessage({ type: 'offscreen-start-cue-audio', requestId: message.requestId });
        audioStarted = true;
        await chrome.storage.session.set({ [`cue-image-${message.requestId}`]: image.base64 });
        if (sourceCue) await chrome.storage.session.set({ [`cue-source-${message.requestId}`]: sourceCue });
        sendResponse({
          ok: true,
          imageCaptured: true,
          preRollMs: message.startMs - audioWindow.startMs,
          postRollMs: audioWindow.endMs - message.endMs,
          playbackRate: seek.playbackRate,
          ...cueAudioCaptureWallBudget(audioWindow.startMs, audioWindow.endMs, seek.playbackRate),
        });
      } catch (error) {
        if (audioStarted) await offscreenMessage({ type: 'offscreen-stop-cue-audio', requestId: message.requestId }).catch(() => {});
        await chrome.storage.session.remove([`cue-image-${message.requestId}`, cueExpectedAudioKey(message.requestId)]).catch(() => {});
        if (sourceCue) {
          await chrome.storage.session.set({
            [sourceKey]: sourceCue,
            [cueCaptureModeKey(message.requestId)]: 'media-source',
          });
          sendResponse({ ok: true, imageCaptured: false, mode: 'media-source' });
          return;
        }
        throw error;
      }
    })().catch((error) => sendResponse({ ok: false, error: error.message || 'Could not capture the video frame.' }));
    return true;
  }

  if (message?.type === 'end-cue-capture') {
    if (!isSupportedMediaSender(sender) || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Open a Stremio or Crunchyroll video before finishing cue capture.' });
      return false;
    }
    void (async () => {
      const imageKey = `cue-image-${message.requestId}`;
      const sourceKey = `cue-source-${message.requestId}`;
      const overrideModeKey = cueCaptureModeKey(message.requestId);
      const expectedAudioKey = cueExpectedAudioKey(message.requestId);
      const modeState = await chrome.storage.session.get([CAPTURE_MODE_KEY, overrideModeKey, expectedAudioKey]);
      const mode = modeState[overrideModeKey] || modeState[CAPTURE_MODE_KEY] || 'tab';
      let audio;
      let stored;
      if (mode === 'media-source') {
        stored = await chrome.storage.session.get(sourceKey);
        const sourceCue = stored[sourceKey];
        await chrome.storage.session.remove([sourceKey, imageKey, overrideModeKey, expectedAudioKey]).catch(() => {});
        if (!sourceCue) throw new Error('The selected cue source expired. Capture the sentence again.');
        const media = await offscreenMessage({
          type: 'offscreen-extract-source-cue', ...sourceCue,
        });
        audio = media.audio;
        stored = { [imageKey]: media.image.base64 };
      } else {
        try {
          stored = await chrome.storage.session.get([imageKey, sourceKey]);
          try {
            audio = await offscreenMessage({ type: 'offscreen-stop-cue-audio', requestId: message.requestId });
            const expected = modeState[expectedAudioKey];
            if (expected && !hasCompleteCueAudio({
              durationMs: audio.durationMs,
              captureStartMs: expected.captureStartMs,
              cueEndMs: expected.cueEndMs,
              playbackRate: expected.playbackRate,
            })) {
              const incomplete = new Error('Stremio audio capture ended before the complete sentence was recorded.');
              incomplete.code = 'AUDIO_CUE_INCOMPLETE';
              throw incomplete;
            }
          } catch (tabError) {
            const sourceCue = stored[sourceKey];
            if (!shouldUseSourceAudioFallback(tabError, sourceCue)) {
              throw tabError;
            }
            try {
              const extracted = await offscreenMessage({ type: 'offscreen-extract-source-cue', ...sourceCue });
              audio = extracted.audio;
              if (!stored[imageKey]) stored[imageKey] = extracted.image.base64;
            } catch (sourceError) {
              throw new Error(`Tab audio was incomplete or unavailable, and source audio fallback failed: ${sourceError.message || 'unsupported stream'}`);
            }
          }
        } finally {
          await chrome.storage.session.remove([imageKey, sourceKey, overrideModeKey, expectedAudioKey]).catch(() => {});
        }
      }
      const imageBase64 = stored[`cue-image-${message.requestId}`];
      if (!audio.base64 || !imageBase64) throw new Error('The cue capture did not produce both audio and image.');
      const mediaKey = crypto.randomUUID();
      await chrome.storage.session.set({ [MEDIA_KEY]: {
        mediaKey,
        createdAt: Date.now(),
        media: {
          audio: {
            base64: audio.base64,
            extension: audio.extension || 'webm',
            mimeType: audio.mimeType || (audio.extension === 'ogg' ? 'audio/ogg' : 'audio/webm'),
          },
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
    if (!isSupportedMediaSender(sender) || typeof message.mediaKey !== 'string') {
      sendResponse({ ok: false, error: 'Captured media is available only from a supported player tab.' });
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

  if (message?.type === 'create-migaku-card') {
    if (!isSupportedMediaSender(sender)) {
      sendResponse({ ok: false, error: 'Automatic Migaku card creation is available only from a supported player tab.' });
      return false;
    }
    void chrome.storage.local.get({ focusMigakuAfterCardCreation: false })
      .catch(() => ({ focusMigakuAfterCardCreation: false }))
      .then((settings) => createMigakuCard(message.card, chrome, {
        focusMigakuAfterCardCreation: settings.focusMigakuAfterCardCreation === true,
      }))
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || 'Migaku could not save the sentence card.' }));
    return true;
  }

  return false;
});
