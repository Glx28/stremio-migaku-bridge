import { createMigakuCard, preflightMigakuCard, warmMigakuMemoryTab } from './migaku-creator.js';
import { isSupportedVideoOrigin, isSupportedVideoPage, shouldUseSourceAudioFallback } from './capture-state.js';
import { withTimeout } from './media-validation.js';

const MEDIA_KEY = 'latestCapturedCueMedia';
const CAPTURE_TAB_KEY = 'directCaptureTabId';
const CAPTURE_MODE_KEY = 'directCaptureMode';
const ACTION_ICONS = {
  idle: { '16': 'icons/icon-16.png', '32': 'icons/icon-32.png' },
  needed: { '16': 'icons/action-click-16.png', '32': 'icons/action-click-32.png' },
  ready: { '16': 'icons/icon-16.png', '32': 'icons/icon-32.png' },
};
const ACTION_TITLES = {
  idle: 'Open a supported video to enable recording',
  needed: 'Click Stremio Migaku Bridge to enable recording',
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

function isSupportedVideoSender(sender) {
  return isSupportedVideoOrigin(sender.tab?.url || '');
}

async function ensureOffscreenDocument() {
  if (!chrome.offscreen?.createDocument) throw new Error('This browser does not support the required in-memory media processor.');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'BLOBS', 'WORKERS'],
    justification: 'Capture a selected video cue in memory for Migaku sentence mining.',
  });
}

async function offscreenMessage(message) {
  await ensureOffscreenDocument();
  const timeoutMs = message.type === 'offscreen-extract-source-cue' ? 120_000
    : message.type === 'offscreen-stop-cue-audio' ? 35_000 : 15_000;
  const response = await withTimeout(
    chrome.runtime.sendMessage({ ...message, target: 'offscreen' }),
    timeoutMs,
    () => {
      const error = new Error('The in-memory media processor did not respond in time.');
      error.code = message.type === 'offscreen-stop-cue-audio' ? 'TAB_AUDIO_STOP_TIMEOUT' : 'OFFSCREEN_RESPONSE_TIMEOUT';
      return error;
    },
  );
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
    if (!isSupportedVideoPage(tab.url || '')) {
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
        const isPlayer = tab && isSupportedVideoPage(tab.url || '');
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
        throw new Error('Start capture from the Stremio Migaku Bridge popup.');
      }
      const tab = await chrome.tabs.get(message.tabId);
      if (!isSupportedVideoPage(tab.url || '')) throw new Error('Open a supported video stream first.');
      const mode = message.mode === 'media-source' ? 'media-source' : 'tab';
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
    if (!isSupportedVideoSender(sender) || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Open a supported video page before mining a sentence.' });
      return false;
    }
    void (async () => {
      const sourceKey = `cue-source-${message.requestId}`;
      const audioStartMs = Number.isFinite(message.audioStartMs) ? message.audioStartMs : message.startMs;
      const audioEndMs = Number.isFinite(message.audioEndMs) ? message.audioEndMs : message.endMs;
      if (!Number.isFinite(message.startMs) || !Number.isFinite(message.endMs)
        || message.startMs < 0 || message.endMs <= message.startMs
        || !Number.isFinite(audioStartMs) || !Number.isFinite(audioEndMs)
        || audioStartMs < 0 || audioStartMs > message.startMs
        || audioEndMs < message.endMs || audioEndMs <= audioStartMs
        || audioEndMs - audioStartMs > 90_000) {
        throw new Error('The selected subtitle cue has invalid capture timing.');
      }
      const stored = await chrome.storage.session.get([CAPTURE_TAB_KEY, CAPTURE_MODE_KEY]);
      const activeCapture = await tabCaptureStatus(sender.tab.id, stored);
      if (!activeCapture.running) {
        await setActionState('needed', sender.tab.id);
        throw new Error('Audio capture is not active. Reopen the extension and click Start learning.');
      }
      const mode = stored[CAPTURE_MODE_KEY] || 'tab';
      let sourceCue = null;
      if (typeof message.mediaSourceUrl === 'string' && message.mediaSourceUrl) {
        try {
          const source = new URL(message.mediaSourceUrl);
          if (['http:', 'https:'].includes(source.protocol) && !source.username && !source.password
            && Number.isFinite(message.startMs) && Number.isFinite(message.endMs)
            && message.startMs >= 0 && message.endMs > message.startMs
            && await chrome.permissions.contains({ origins: [`${source.origin}/*`] })) {
            sourceCue = { url: source.href, startMs: audioStartMs, endMs: audioEndMs, frameMs: message.startMs };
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
          sourceCue = { url: source.href, startMs: audioStartMs, endMs: audioEndMs, frameMs: message.startMs };
        }
        await chrome.storage.session.set({ [`cue-source-${message.requestId}`]: sourceCue });
        void warmMigakuMemoryTab(chrome).catch(() => {});
        sendResponse({ ok: true, imageCaptured: false, mode });
        return;
      }
      try {
        const screenshot = await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' });
        const image = await offscreenMessage({
          type: 'offscreen-crop-screenshot', screenshot, rect: message.videoRect,
        });
        await chrome.storage.session.set({ [`cue-image-${message.requestId}`]: image.base64 });
        if (sourceCue) await chrome.storage.session.set({ [`cue-source-${message.requestId}`]: sourceCue });
        void warmMigakuMemoryTab(chrome).catch(() => {});
        sendResponse({ ok: true, imageCaptured: true });
      } catch (error) {
        await chrome.storage.session.remove(`cue-image-${message.requestId}`).catch(() => {});
        if (sourceCue) {
          await chrome.storage.session.set({
            [sourceKey]: sourceCue,
            [cueCaptureModeKey(message.requestId)]: 'media-source',
          });
          void warmMigakuMemoryTab(chrome).catch(() => {});
          sendResponse({ ok: true, imageCaptured: false, mode: 'media-source' });
          return;
        }
        throw error;
      }
    })().catch((error) => sendResponse({ ok: false, error: error.message || 'Could not capture the video frame.' }));
    return true;
  }

  if (message?.type === 'start-cue-audio') {
    if (!isSupportedVideoSender(sender) || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Open a supported video page before recording a sentence.' });
      return false;
    }
    void (async () => {
      const imageKey = `cue-image-${message.requestId}`;
      const sourceKey = `cue-source-${message.requestId}`;
      const stored = await chrome.storage.session.get([CAPTURE_TAB_KEY, CAPTURE_MODE_KEY, imageKey, sourceKey]);
      if (stored[CAPTURE_MODE_KEY] === 'media-source' || !stored[imageKey]) {
        throw new Error('The screenshot must be captured before sentence audio recording starts.');
      }
      if (!(await tabCaptureStatus(sender.tab.id, stored)).running) {
        throw new Error('Stremio audio capture stopped before this sentence could be recorded.');
      }
      await offscreenMessage({ type: 'offscreen-start-cue-audio', requestId: message.requestId });
      sendResponse({ ok: true });
    })().catch(async (error) => {
      await chrome.storage.session.remove([`cue-image-${message.requestId}`, `cue-source-${message.requestId}`]).catch(() => {});
      sendResponse({ ok: false, error: error.message || 'Could not start sentence audio recording.' });
    });
    return true;
  }

  if (message?.type === 'cancel-cue-capture') {
    if (!isSupportedVideoSender(sender) || typeof message.requestId !== 'string') return false;
    void chrome.storage.session.remove([
      `cue-image-${message.requestId}`, `cue-source-${message.requestId}`, cueCaptureModeKey(message.requestId),
    ]).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === 'end-cue-capture') {
    if (!isSupportedVideoSender(sender) || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Open a supported video page before finishing cue capture.' });
      return false;
    }
    void (async () => {
      const imageKey = `cue-image-${message.requestId}`;
      const sourceKey = `cue-source-${message.requestId}`;
      const overrideModeKey = cueCaptureModeKey(message.requestId);
      const modeState = await chrome.storage.session.get([CAPTURE_MODE_KEY, overrideModeKey]);
      const mode = modeState[overrideModeKey] || modeState[CAPTURE_MODE_KEY] || 'tab';
      let audio;
      let stored;
      if (mode === 'media-source') {
        stored = await chrome.storage.session.get(sourceKey);
        const sourceCue = stored[sourceKey];
        await chrome.storage.session.remove([sourceKey, imageKey, overrideModeKey]).catch(() => {});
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
              throw new Error(`Tab audio was silent, and source audio fallback failed: ${sourceError.message || 'unsupported stream'}`);
            }
          }
        } finally {
          await chrome.storage.session.remove([imageKey, sourceKey, overrideModeKey]).catch(() => {});
        }
      }
      const imageBase64 = stored[`cue-image-${message.requestId}`];
      if (!audio.base64 || !imageBase64) throw new Error('The cue capture did not produce both audio and image.');
      const mediaKey = crypto.randomUUID();
      await chrome.storage.session.set({ [MEDIA_KEY]: {
        mediaKey,
        createdAt: Date.now(),
        media: {
          audio: { base64: audio.base64, extension: audio.extension || 'm4a', mimeType: audio.mimeType || 'audio/mp4' },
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
    if (!isSupportedVideoSender(sender) || typeof message.mediaKey !== 'string') {
      sendResponse({ ok: false, error: 'Captured media is available only from a supported video tab.' });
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
    if (!isSupportedVideoSender(sender)) {
      sendResponse({ ok: false, error: 'Automatic Migaku card creation is available only from a supported video page.' });
      return false;
    }
    void createMigakuCard(message.card, chrome, { openAfterCreate: message.openAfterCreate === true })
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || 'Migaku could not save the sentence card.' }));
    return true;
  }

  if (message?.type === 'preflight-migaku-card') {
    if (!isSupportedVideoSender(sender)) {
      sendResponse({ ok: false, error: 'Migaku card checks are available only from a supported video page.' });
      return false;
    }
    void preflightMigakuCard(message.card, chrome)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || 'Migaku is not ready for a sentence card.' }));
    return true;
  }

  return false;
});
