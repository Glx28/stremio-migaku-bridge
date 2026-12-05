const MIGAKU_MEMORY_URL = 'https://study.migaku.com/';

export function newlyAddedMigakuCards(before, after) {
  const counts = new Map();
  for (const card of Array.isArray(before) ? before : []) {
    counts.set(card.signature, (counts.get(card.signature) || 0) + 1);
  }
  const added = [];
  for (const card of Array.isArray(after) ? after : []) {
    const remaining = counts.get(card.signature) || 0;
    if (remaining > 0) counts.set(card.signature, remaining - 1);
    else added.push(card);
  }
  return added;
}

export function readMigakuCardSnapshot(targetWord, sentence, previousCards = null, waitMs = 0) {
  const snapshot = () => {
  const normalize = (text) => String(text || '').replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();
  const expectedTarget = normalize(targetWord).toLocaleLowerCase();
  const expectedSentence = normalize(sentence);
  const mediaPath = (source) => {
    if (!source) return '';
    try {
      const url = new URL(source, location.href);
      return `${url.origin}${url.pathname}`;
    } catch { return String(source).slice(0, 500); }
  };
  return [...document.querySelectorAll('.DyListItem')].flatMap((item) => {
    const word = normalize(item.querySelector('.DyListItem__word')?.textContent);
    const text = normalize(item.innerText);
    if (word.toLocaleLowerCase() !== expectedTarget || !text.includes(expectedSentence)) return [];
    const audioElements = [...item.querySelectorAll('audio')];
    const imageElements = [...item.querySelectorAll('img')];
    const audioSources = audioElements.map((audio) => mediaPath(audio.currentSrc || audio.src
      || audio.querySelector('source[src]')?.src || audio.getAttribute('src')
      || audio.querySelector('source[src]')?.getAttribute('src'))).filter(Boolean).sort();
    const imageSources = imageElements.map((image) => mediaPath(image.currentSrc || image.src
      || image.getAttribute('src'))).filter(Boolean).sort();
    const cardId = item.dataset.cardId || item.dataset.id || item.querySelector('[data-card-id]')?.dataset.cardId || '';
    const signature = cardId || JSON.stringify({
      target: expectedTarget,
      sentence: expectedSentence,
      audioSources,
      imageSources,
      audioCount: audioElements.length,
      imageCount: imageElements.length,
    });
    const audioVerified = audioElements.some((audio) => {
      const source = audio.currentSrc || audio.src || audio.querySelector('source[src]')?.src
        || audio.getAttribute('src') || audio.querySelector('source[src]')?.getAttribute('src') || '';
      return Boolean(source && audio.readyState >= 2);
    });
    const imageVerified = imageElements.some((image) =>
      Boolean(image.currentSrc || image.src || image.getAttribute('src'))
      && image.complete && image.naturalWidth > 0);
    return [{ signature, audioVerified, imageVerified }];
  });
  };
  if (!Array.isArray(previousCards)) return snapshot();
  return new Promise((resolve) => {
    const counts = new Map();
    for (const card of previousCards) counts.set(card.signature, (counts.get(card.signature) || 0) + 1);
    const deadline = Date.now() + Math.max(0, waitMs);
    const inspect = () => {
      const remaining = new Map(counts);
      const added = [];
      for (const card of snapshot()) {
        const count = remaining.get(card.signature) || 0;
        if (count > 0) remaining.set(card.signature, count - 1);
        else added.push(card);
      }
      if (added.some((card) => card.audioVerified && card.imageVerified) || Date.now() >= deadline) resolve(added);
      else setTimeout(inspect, 250);
    };
    inspect();
  });
}

export async function pageCreateCard(card) {
  if (location.origin !== 'https://study.migaku.com') {
    throw new Error('Migaku Memory did not open on its official site.');
  }
  const path = String(location.pathname || '').replace(/\/+$/, '') || '/';
  const passwordField = document.querySelector?.('input[type="password"]');
  if (/^\/login(?:\/|$)/i.test(path)
    || (passwordField && /\b(?:log|sign)\s*in\b/i.test(document.body?.innerText || ''))) {
    throw new Error('Sign in to Migaku Memory in this browser profile, then retry card creation.');
  }
  if (document.title !== 'Migaku Memory') {
    throw new Error('Migaku Memory is not ready or this profile is not signed in.');
  }

  const toAsset = (asset, name, fallbackType) => {
    const type = asset.mimeType || fallbackType;
    if (!type || typeof asset.base64 !== 'string' || !asset.base64) {
      throw new Error(`Migaku could not read the captured ${name} asset.`);
    }
    return {
      id: crypto.randomUUID(),
      src: `data:${type};base64,${asset.base64}`,
      title: name,
      alt: '',
    };
  };

  // Migaku's CardFormUpload accepts external assets as { id, src, title };
  // it fetches these URLs into Files before its own upload/save workflow.
  const audioExtension = card.media.audio.extension === 'ogg' ? 'ogg' : 'webm';
  const audioType = card.media.audio.mimeType || (audioExtension === 'ogg' ? 'audio/ogg' : 'audio/webm');
  const audio = toAsset(card.media.audio, `stremio-sentence.${audioExtension}`, audioType);
  const image = toAsset(card.media.image, 'stremio-screenshot.png', 'image/png');
  const fields = {
    targetWord: card.targetWord,
    sentence: card.sentence,
    sentenceAudio: [audio],
    images: [image],
  };
  if (typeof card.translation === 'string' && card.translation.trim()) {
    fields.translation = card.translation.trim();
  }

  const before = new Set((document.body?.innerText || '').split('\n').map((line) => line.trim()).filter(Boolean));
  const outcome = new Promise((resolve) => {
    const successPattern = /\b(card|karte|carte)\b.{0,80}\b(added|created|saved|opprettet|lagret|créée|ajoutée)\b|\b(added|created|saved|opprettet|lagret|créée|ajoutée)\b.{0,80}\b(card|karte|carte)\b/i;
    const failurePattern = /\b(card|karte|carte)\b.{0,80}\b(failed|error|rejected|feil|échec)\b/i;
    let observer;
    const finish = (result) => {
      clearTimeout(timeout);
      observer?.disconnect();
      resolve(result);
    };
    const inspect = () => {
      for (const line of (document.body?.innerText || '').split('\n').map((item) => item.trim()).filter(Boolean)) {
        if (before.has(line)) continue;
        if (successPattern.test(line)) return finish({ submissionAcknowledged: true, confirmationText: line.slice(0, 240) });
        if (failurePattern.test(line)) return finish({ submissionAcknowledged: false, confirmationText: line.slice(0, 240) });
      }
    };
    const timeout = setTimeout(() => finish({ submissionAcknowledged: false, confirmationText: '' }), 45_000);
    observer = new MutationObserver(inspect);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  // Migaku Memory's own dictionary-send event opens its Card Create UI and
  // processes autoCreate through the same form/save path as Migaku's app.
  window.dispatchEvent(new CustomEvent('MIGAKU_APP_SRS::DICTIONARY_SEND_CARD', {
    detail: {
      autoCreate: true,
      isFromVideo: true,
      isFromBrowser: false,
      isFromOcr: false,
      targetWord: card.targetWord,
      sentence: card.sentence,
      translation: fields.translation || '',
      fields,
      selectedFields: fields,
    },
  }));

  const confirmation = await outcome;
  return {
    dispatched: true,
    targetWord: card.targetWord,
    sentence: card.sentence,
    translation: fields.translation || '',
    ...confirmation,
  };
}

function isMigakuMemoryLoginPage() {
  if (location.origin !== 'https://study.migaku.com') return false;
  const path = String(location.pathname || '').replace(/\/+$/, '') || '/';
  if (/^\/login(?:\/|$)/i.test(path)) return true;
  const passwordField = document.querySelector?.('input[type="password"]');
  return Boolean(passwordField && /\b(?:log|sign)\s*in\b/i.test(document.body?.innerText || ''));
}

async function waitForTabLoad(tabs, tabId) {
  const current = await tabs.get(tabId);
  if (current.status === 'complete') return;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Migaku Memory did not finish loading.')), 30_000);
    const onUpdated = (updatedId, changeInfo) => {
      if (updatedId === tabId && changeInfo.status === 'complete') finish();
    };
    const finish = (error) => {
      clearTimeout(timeout);
      tabs.onUpdated.removeListener(onUpdated);
      if (error) reject(error);
      else resolve();
    };
    tabs.onUpdated.addListener(onUpdated);
  });
}

function isMigakuMemoryAppReady() {
  const app = document.querySelector('#app');
  return location.origin === 'https://study.migaku.com'
    && document.title === 'Migaku Memory'
    && document.readyState === 'complete'
    && !!app?.childElementCount
    && (document.body?.innerText || '').trim().length >= 40;
}

async function waitForMigakuMemoryApp(scripting, tabId) {
  const deadline = Date.now() + 25_000;
  let consecutiveReadyChecks = 0;
  do {
    const results = await scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: isMigakuMemoryAppReady,
    });
    consecutiveReadyChecks = results?.[0]?.result === true ? consecutiveReadyChecks + 1 : 0;
    if (consecutiveReadyChecks >= 2) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  throw new Error('Migaku Memory opened, but its card workflow did not finish initializing.');
}

async function verifyPersistedCard(tabs, scripting, tabId, card, beforeCards) {
  try {
    await tabs.reload(tabId);
    await waitForTabLoad(tabs, tabId);
    const results = await scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: readMigakuCardSnapshot,
      args: [card.targetWord, card.sentence, beforeCards, 15_000],
    });
    const addedCards = newlyAddedMigakuCards(beforeCards, results?.[0]?.result);
    const audioVerified = addedCards.some((item) => item.audioVerified);
    const imageVerified = addedCards.some((item) => item.imageVerified);
    const mediaVerified = addedCards.some((item) => item.audioVerified && item.imageVerified);
    return {
      exists: addedCards.length > 0,
      targetWord: card.targetWord,
      sentence: card.sentence,
      audioVerified,
      imageVerified,
      mediaVerified,
    };
  } catch {
    return { exists: false };
  }
}

export async function createMigakuCard(card, browser = chrome, options = {}) {
  if (!card?.targetWord || !card?.sentence || !card?.media?.audio?.base64 || !card?.media?.image?.base64) {
    throw new Error('The selected word, exact sentence, cue audio, and screenshot are all required.');
  }
  const tabs = browser.tabs;
  const scripting = browser.scripting;
  if (!tabs?.query || !tabs?.create || !scripting?.executeScript) {
    throw new Error('This browser cannot open Migaku Memory from the extension.');
  }

  const matching = await tabs.query({ url: `${MIGAKU_MEMORY_URL}*` });
  let tab = matching.find((candidate) => candidate.url?.startsWith(MIGAKU_MEMORY_URL));
  const focusMigaku = options.focusMigakuAfterCardCreation === true;
  if (tab?.id == null) {
    tab = await tabs.create({ url: MIGAKU_MEMORY_URL, active: focusMigaku });
  } else if (focusMigaku) {
    tab = await tabs.update(tab.id, { active: true });
  }
  if (tab?.id == null) throw new Error('Could not open Migaku Memory in this Chrome profile.');
  if (focusMigaku && Number.isInteger(tab.windowId) && browser.windows?.update) {
    try { await browser.windows.update(tab.windowId, { focused: true }); } catch { /* Some mobile browsers do not expose desktop window focus. */ }
  }
  await waitForTabLoad(tabs, tab.id);
  const loginResults = await scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    func: isMigakuMemoryLoginPage,
  });
  if (loginResults?.[0]?.result === true) {
    throw new Error('Sign in to Migaku Memory in this browser profile, then retry card creation.');
  }
  await waitForMigakuMemoryApp(scripting, tab.id);

  let beforeCards;
  try {
    const results = await scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: readMigakuCardSnapshot,
      args: [card.targetWord, card.sentence],
    });
    beforeCards = results?.[0]?.result;
    if (!Array.isArray(beforeCards)) throw new Error('Migaku Memory returned no card snapshot.');
  } catch (error) {
    throw new Error(`Could not establish the pre-submit Migaku card state: ${error?.message || error}`);
  }

  let results;
  try {
    results = await scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: pageCreateCard,
      args: [card],
    });
  } catch (error) {
    throw new Error(`Migaku Memory rejected the automatic card handoff: ${error?.message || error}`);
  }
  const result = results?.[0]?.result;
  if (!result?.dispatched) throw new Error('Migaku Memory did not accept the sentence card handoff.');
  const persisted = await verifyPersistedCard(tabs, scripting, tab.id, card, beforeCards);
  const saveConfirmed = persisted.exists === true;
  return {
    ...result,
    saveConfirmed,
    persistenceVerified: saveConfirmed,
    mediaPersistenceVerified: persisted.mediaVerified === true,
    audioPersistenceVerified: persisted.audioVerified === true,
    imagePersistenceVerified: persisted.imageVerified === true,
    confirmationText: saveConfirmed
      ? persisted.mediaVerified
        ? 'Card and media verified in Migaku Memory after reload.'
        : 'Card found in Migaku Memory after reload; media attachments were not verified.'
      : result.confirmationText || 'Migaku submission was not found in Memory after reload.',
    status: persisted.mediaVerified
      ? 'card-and-media-persisted'
      : saveConfirmed ? 'card-persisted-media-unverified'
        : result.submissionAcknowledged ? 'submission-acknowledged-not-persisted' : 'submission-not-confirmed',
    tabId: tab.id,
  };
}
