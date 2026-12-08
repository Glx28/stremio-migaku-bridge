import { migakuAudioExtension, migakuAudioMimeType } from './migaku-audio-format.js';

const MIGAKU_MEMORY_URL = 'https://study.migaku.com/';

// Start loading Migaku's own application while the cue audio is recording.
// This only opens an inactive tab; card creation still uses Migaku's native
// Memory event and save flow after capture has completed.
export async function warmMigakuMemoryTab(browser = chrome) {
  const tabs = browser.tabs;
  if (!tabs?.query || !tabs?.create) return { warmed: false };
  const matching = await tabs.query({ url: `${MIGAKU_MEMORY_URL}*` });
  const existing = matching.find((candidate) => candidate.url?.startsWith(MIGAKU_MEMORY_URL));
  if (existing?.id != null) return { warmed: true, tabId: existing.id, reused: true };
  const tab = await tabs.create({ url: MIGAKU_MEMORY_URL, active: false });
  return tab?.id == null
    ? { warmed: false }
    : { warmed: true, tabId: tab.id, reused: false };
}

export function migakuMemoryCardPreflightPage(targetWord, sentence) {
  if (location.origin !== 'https://study.migaku.com' || document.title !== 'Migaku Memory') {
    return { ready: false, error: 'Migaku Memory is not ready.' };
  }
  const bodyText = document.body?.innerText || '';
  const passwordInput = document.querySelector?.('input[type="password"]');
  if ((passwordInput && (!passwordInput.getClientRects || passwordInput.getClientRects().length > 0))
    || /log in to your migaku account/i.test(bodyText)) {
    return { ready: false, error: 'Sign in to Migaku Memory in this Chrome profile before creating cards.' };
  }
  const normalize = (text) => String(text || '').replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();
  const hasCardFormText = (form) =>
    [...(form.querySelectorAll?.('input,textarea,[contenteditable="true"]') || [])].some((field) => {
      if (String(field.tagName || '').toUpperCase() === 'INPUT'
        && ['button', 'checkbox', 'file', 'hidden', 'radio', 'reset', 'submit']
          .includes(String(field.type || 'text').toLowerCase())) return false;
      return normalize(field.value ?? field.innerText ?? field.textContent);
    });
  const roots = [document, document.getElementById?.('MigakuShadowDom')?.shadowRoot].filter(Boolean);
  const cardItems = roots.flatMap((root) => [...(root.querySelectorAll?.('.DyListItem') || [])]);
  const expectedWord = normalize(targetWord).toLocaleLowerCase();
  const expectedSentence = normalize(sentence);
  const existingCard = cardItems.some((item) =>
    normalize(item.querySelector?.('.DyListItem__word')?.textContent).toLocaleLowerCase() === expectedWord
      && normalize(item.innerText).includes(expectedSentence));
  if (existingCard) return { ready: false, error: 'This exact sentence is already in Migaku Memory; no duplicate card was sent.' };

  const hasUnfinishedForm = roots.flatMap((root) => [...(root.querySelectorAll?.('.UiCardForm') || [])])
    .some((form) => hasCardFormText(form));
  if (hasUnfinishedForm) return { ready: false, error: 'Migaku has an unfinished card form. Finish it before capturing another card.' };

  const pendingCount = roots.flatMap((root) => [...(root.querySelectorAll?.('.CardFormQueue__tabs button') || [])])
    .map((button) => button.textContent.match(/pending\s*\(\s*(\d+)\s*\)/i)?.[1])
    .map(Number)
    .find((count) => Number.isFinite(count) && count > 0) || 0;
  if (pendingCount > 0) {
    return {
      ready: false,
      error: `Migaku has ${pendingCount} pending card item${pendingCount === 1 ? '' : 's'}. Resolve it before capturing another card.`,
    };
  }
  return { ready: true };
}

export async function preflightMigakuCard(card, browser = chrome) {
  if (!card?.targetWord || !card?.sentence) {
    throw new Error('A parsed target word and exact sentence are required before capture.');
  }
  const tabs = browser.tabs;
  const scripting = browser.scripting;
  if (!tabs?.query || !tabs?.create || !scripting?.executeScript) {
    throw new Error('This browser cannot check Migaku Memory before capture.');
  }
  const matching = await tabs.query({ url: `${MIGAKU_MEMORY_URL}*` });
  let tab = matching.find((candidate) => candidate.url?.startsWith(MIGAKU_MEMORY_URL));
  if (tab?.id == null) tab = await tabs.create({ url: MIGAKU_MEMORY_URL, active: false });
  if (tab?.id == null) throw new Error('Could not open Migaku Memory for its pre-capture check.');
  await waitForTabLoad(tabs, tab.id);
  await waitForMigakuMemoryApp(scripting, tab.id);
  const results = await scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    func: migakuMemoryCardPreflightPage,
    args: [card.targetWord, card.sentence],
  });
  const frameResult = results?.[0]?.result;
  if (frameResult?.ready !== true) {
    if (typeof frameResult?.error === 'string' && frameResult.error) throw new Error(frameResult.error);
    const keys = frameResult && typeof frameResult === 'object' ? Object.keys(frameResult).slice(0, 6).join(', ') : '';
    const detail = results?.length
      ? frameResult === undefined ? 'the page returned no result'
        : `the page returned ${frameResult === null ? 'null' : typeof frameResult}${keys ? ` with keys ${keys}` : ''} and ready=${String(frameResult?.ready)}`
      : 'Chrome returned no frame result';
    throw new Error(`Migaku Memory preflight failed: ${detail}.`);
  }
  return { ready: true, tabId: tab.id };
}

export async function pageCreateCard(card) {
  if (location.origin !== 'https://study.migaku.com') {
    throw new Error('Migaku Memory did not open on its official site.');
  }
  const initialBodyText = document.body?.innerText || '';
  const passwordInput = document.querySelector?.('input[type="password"]');
  if ((passwordInput && (!passwordInput.getClientRects || passwordInput.getClientRects().length > 0))
    || /log in to your migaku account/i.test(initialBodyText)) {
    throw new Error('Sign in to Migaku Memory in this Chrome profile before creating cards.');
  }
  if (document.title !== 'Migaku Memory') {
    throw new Error('Migaku Memory is not ready or this profile is not signed in.');
  }
  const normalizeCardText = (text) => String(text || '').replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();
  const hasCardFormText = (form) =>
    [...(form.querySelectorAll?.('input,textarea,[contenteditable="true"]') || [])].some((field) => {
      if (String(field.tagName || '').toUpperCase() === 'INPUT'
        && ['button', 'checkbox', 'file', 'hidden', 'radio', 'reset', 'submit']
          .includes(String(field.type || 'text').toLowerCase())) return false;
      return normalizeCardText(field.value ?? field.innerText ?? field.textContent);
    });

  // chrome.scripting serializes this function into Migaku's page realm, so it
  // cannot call the module helpers imported by the extension service worker.
  const extensionForMimeType = (mimeType) => {
    if (typeof mimeType !== 'string') return '';
    if (mimeType.startsWith('audio/webm')) return 'webm';
    if (mimeType.startsWith('audio/mp4')) return 'm4a';
    if (mimeType.startsWith('audio/ogg')) return 'ogg';
    return '';
  };
  const mimeTypeForExtension = (extension) => extension === 'webm'
    ? 'audio/webm'
    : extension === 'm4a' ? 'audio/mp4' : extension === 'ogg' ? 'audio/ogg' : '';
  const audioExtension = ['webm', 'm4a', 'ogg'].includes(card.media.audio.extension)
    ? card.media.audio.extension
    : extensionForMimeType(card.media.audio.mimeType);
  const declaredAudioExtension = extensionForMimeType(card.media.audio.mimeType);
  if (!audioExtension
    || (card.media.audio.extension && card.media.audio.extension !== audioExtension)
    || (card.media.audio.mimeType && declaredAudioExtension !== audioExtension)) {
    throw new Error('The captured sentence audio format is not compatible with Migaku. Capture it again.');
  }
  // Preserve the codec during capture/validation, but upload the container
  // MIME type Migaku's media API expects (for example, audio/mp4).
  const audioMimeType = mimeTypeForExtension(audioExtension);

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
  const audio = toAsset(
    { ...card.media.audio, mimeType: audioMimeType },
    `stremio-sentence.${audioExtension}`,
    mimeTypeForExtension(audioExtension),
  );
  const image = toAsset(card.media.image, 'stremio-screenshot.png', 'image/png');
  const fields = {
    targetWord: card.targetWord,
    sentence: card.sentence,
    // Migaku serializes these fields positionally for CardMgr.add. Omitted
    // text fields become null, which Migaku rejects (definitions is index 3).
    definitions: '',
    exampleSentences: '',
    notes: '',
    sentenceAudio: [audio],
    wordAudio: [],
    images: [image],
  };
  if (typeof card.translation === 'string' && card.translation.trim()) {
    fields.translation = card.translation.trim();
  }
  const selectedFields = {
    targetWord: fields.targetWord,
    sentence: fields.sentence,
    sentenceAudio: fields.sentenceAudio,
    wordAudio: fields.wordAudio,
    images: fields.images,
  };
  if (fields.translation) selectedFields.translation = fields.translation;

  const before = new Set(initialBodyText.split('\n').map((line) => line.trim()).filter(Boolean));
  const matchesCardItem = (item) => {
    const word = normalizeCardText(item.querySelector?.('.DyListItem__word')?.textContent).toLocaleLowerCase();
    const text = normalizeCardText(item.innerText);
    return word === normalizeCardText(card.targetWord).toLocaleLowerCase()
      && text.includes(normalizeCardText(card.sentence));
  };
  const roots = [document, document.getElementById?.('MigakuShadowDom')?.shadowRoot].filter(Boolean);
  const cardItems = () => roots.flatMap((root) => [...(root.querySelectorAll?.('.DyListItem') || [])]);
  const existingMatches = cardItems().filter(matchesCardItem).length;
  if (existingMatches > 0) {
    return { dispatched: false, error: 'This exact sentence is already in Migaku Memory; no duplicate card was sent.' };
  }
  const findForms = () => roots.flatMap((root) => [...(root.querySelectorAll?.('.UiCardForm') || [])]);
  const existingFormHasData = findForms().some((form) => hasCardFormText(form));
  if (existingFormHasData) {
    return { dispatched: false, error: 'Migaku has an unfinished card form. Finish it before sending another card.' };
  }
  const pendingQueueCount = roots.flatMap((root) => [...(root.querySelectorAll?.('.CardFormQueue__tabs button') || [])])
    .map((button) => button.textContent.match(/pending\s*\(\s*(\d+)\s*\)/i)?.[1])
    .map(Number)
    .find((count) => Number.isFinite(count) && count > 0) || 0;
  if (pendingQueueCount > 0) {
    return {
      dispatched: false,
      error: `Migaku has ${pendingQueueCount} pending card item${pendingQueueCount === 1 ? '' : 's'}. Resolve it before sending another card.`,
    };
  }

  const generationWarning = { text: '' };
  let finishOutcome;
  let outcomeSettled = false;
  const outcome = new Promise((resolve) => {
    const successPattern = /\b(card|karte|carte)\b.{0,80}\b(added|created|saved|opprettet|lagret|créée|ajoutée)\b|\b(added|created|saved|opprettet|lagret|créée|ajoutée)\b.{0,80}\b(card|karte|carte)\b/i;
    const failurePattern = /\b(card|karte|carte)\b.{0,80}\b(failed|error|rejected|feil|échec)\b/i;
    let observer;
    const finish = (result) => {
      outcomeSettled = true;
      clearTimeout(timeout);
      observer?.disconnect();
      resolve({ ...result, generationWarning: generationWarning.text });
    };
    finishOutcome = finish;
    const inspectText = (text) => {
      for (const line of String(text || '').split('\n').map((item) => item.trim()).filter(Boolean)) {
        if (/some fields failed to generate|fields? failed to generate/i.test(line)) {
          // Migaku can reuse the same generic toast text on every attempt. A
          // newly-added toast node is fresh evidence even if its wording was
          // already present on the page before this handoff.
          generationWarning.text = line.slice(0, 240);
          continue;
        }
        if (before.has(line)) continue;
        if (/\bqueue\b/i.test(line)) continue;
        if (successPattern.test(line)) return finish({ saveConfirmed: true, confirmationText: line.slice(0, 240) });
        if (failurePattern.test(line)) return finish({ saveConfirmed: false, confirmationText: line.slice(0, 240) });
      }
    };
    const inspectToast = (node) => {
      const element = node?.nodeType === 1 ? node : node?.parentElement;
      const toast = element?.matches?.('.UiToast__textContainer')
        ? element
        : element?.closest?.('.UiToast__textContainer') || element?.querySelector?.('.UiToast__textContainer');
      if (toast) inspectText(toast.textContent);
    };
    const inspectAddedCard = (node) => {
      if (!node || node.nodeType !== 1) return;
      const candidates = new Set();
      if (node.matches?.('.DyListItem')) candidates.add(node);
      const parentItem = node.closest?.('.DyListItem');
      if (parentItem) candidates.add(parentItem);
      for (const item of node.querySelectorAll?.('.DyListItem') || []) candidates.add(item);
      for (const item of candidates) {
        if (!matchesCardItem(item)) continue;
        const currentMatches = cardItems().filter(matchesCardItem).length;
        if (currentMatches > existingMatches) {
          finish({ saveConfirmed: true, confirmationText: 'Card appeared in Migaku Memory.' });
          return;
        }
      }
    };
    const timeout = setTimeout(() => finish({
      saveConfirmed: false,
      confirmationText: generationWarning.text || 'Migaku has not confirmed the save yet. Check Memory before retrying.',
    }), 300_000);
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes || []) {
          inspectToast(node);
          inspectAddedCard(node);
        }
        if (mutation.type === 'characterData') {
          inspectToast(mutation.target);
          inspectAddedCard(mutation.target?.parentElement);
        }
        if (mutation.type === 'childList') {
          const target = mutation.target;
          inspectToast(target);
          const item = target?.matches?.('.DyListItem') ? target : target?.closest?.('.DyListItem');
          if (item) inspectAddedCard(item);
        }
      }
    });
    const mutationRoots = [
      document.body,
      document.getElementById?.('MigakuShadowDom')?.shadowRoot,
    ].filter(Boolean);
    for (const root of new Set(mutationRoots)) {
      observer.observe(root, { subtree: true, childList: true, characterData: true });
    }
  });

  // Keep Migaku's form and media upload workflow. Its autoCreate mode aborts
  // the save when any optional prefill generator fails, so submit the verified
  // form through Migaku's own Save button after generation/upload settles.
  window.dispatchEvent(new CustomEvent('MIGAKU_APP_SRS::DICTIONARY_SEND_CARD', {
    detail: {
      autoCreate: false,
      isFromVideo: false,
      isVideoCard: true,
      isFromBrowser: false,
      isFromOcr: false,
      targetWord: card.targetWord,
      sentence: card.sentence,
      translation: fields.translation || '',
      fields,
      selectedFields,
    },
  }));

  const getFieldValue = (form, name) => {
    const field = form.querySelector(`[aria-label^="ID:CardFormSyntax.${name}."]`);
    if (!field) return '';
    const editor = field.matches?.('input,textarea,[contenteditable="true"]')
      ? field
      : field.querySelector?.('input,textarea,[contenteditable="true"]');
    return normalizeCardText(editor?.value ?? editor?.innerText ?? editor?.textContent
      ?? field.value ?? field.innerText ?? field.textContent);
  };
  const cardFormError = { text: '' };
  let audioFilenameSeen = false;
  const waitForMigakuForm = async () => {
    const deadline = Date.now() + 85_000;
    while (!outcomeSettled && Date.now() < deadline) {
      const form = findForms().find((candidate) => !candidate.getClientRects || candidate.getClientRects().length > 0);
      if (form) {
        const targetWord = getFieldValue(form, 'targetWord');
        const sentence = getFieldValue(form, 'sentence');
        if (targetWord && sentence) {
          if (targetWord.toLocaleLowerCase() !== normalizeCardText(card.targetWord).toLocaleLowerCase()
            || sentence !== normalizeCardText(card.sentence)) {
            cardFormError.text = 'Migaku did not preserve the selected word and exact sentence. No card was saved.';
            return false;
          }
          const audioUploadInput = form.querySelector('#upload-sentence-audio');
          const imageUploadInput = form.querySelector('#upload-images');
          const audioItems = audioUploadInput?.closest('.CardFormUpload__control')
            ?.querySelector('.CardFormUpload__draggable')?.querySelectorAll('.UiDraggable__item') || [];
          const imageItems = imageUploadInput?.closest('.CardFormUpload__control')
            ?.querySelector('.CardFormUpload__draggable')?.querySelectorAll('.UiDraggable__item') || [];
          const audioItem = [...audioItems].find((item) =>
            ['stremio-sentence', `stremio-sentence.${audioExtension}`].includes(item.getAttribute?.('aria-label'))
            || ['stremio-sentence', `stremio-sentence.${audioExtension}`].some((label) => item.textContent?.includes(label)));
          audioFilenameSeen ||= !!audioItem;
          const audioPlayer = audioItem?.querySelector?.('.UiAudio__button');
          // Migaku's Vue component state lives in its extension isolated world;
          // MAIN-world injection cannot read __vueParentComponent or trust a
          // fake asset model. Its preview player can report a load error even
          // when the uploaded audio is attached and later persists in Memory.
          // Use the visible upload row, loaded screenshot, and enabled form
          // controls as readiness signals; require Migaku's save confirmation.
          const audioReady = !!audioItem && !!audioPlayer;
          const imageReady = [...imageItems].some((item) => {
            const imageElement = item.querySelector?.('img');
            return (['stremio-screenshot', 'stremio-screenshot.png'].includes(item.getAttribute?.('aria-label'))
              || ['stremio-screenshot', 'stremio-screenshot.png'].some((label) => item.textContent?.includes(label)))
              && imageElement?.complete === true && imageElement.naturalWidth > 0;
          });
          // Migaku can render an asset row while its upload component still
          // reports busy. Its file inputs are disabled for that whole window;
          // submitting then is rejected by UiCardForm and is not retried.
          const submit = form.querySelector('button[type="submit"]');
          if (audioReady && imageReady
            && audioUploadInput && !audioUploadInput.disabled
            && imageUploadInput && !imageUploadInput.disabled
            && submit && !submit.disabled) {
            submit.click();
            return true;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  };

  if (!await waitForMigakuForm()) {
    const result = {
      saveConfirmed: false,
      confirmationText: cardFormError.text || generationWarning.text
        || (audioFilenameSeen
          ? 'Migaku did not confirm the sentence-audio upload. No card was saved; close the draft before retrying.'
          : 'Migaku did not present the exact sentence, audio, and screenshot. No save action was taken.'),
    };
    finishOutcome(result);
  }

  const confirmation = await outcome;
  return {
    dispatched: true,
    targetWord: card.targetWord,
    sentence: card.sentence,
    translation: fields.translation || '',
    ...confirmation,
  };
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

function migakuMemoryPageState() {
  if (location.origin !== 'https://study.migaku.com' || document.title !== 'Migaku Memory') return 'loading';
  const bodyText = document.body?.innerText || '';
  const passwordInput = document.querySelector?.('input[type="password"]');
  if ((passwordInput && (!passwordInput.getClientRects || passwordInput.getClientRects().length > 0))
    || /log in to your migaku account/i.test(bodyText)) return 'login';
  const app = document.querySelector('#app');
  return document.readyState === 'complete' && !!app?.childElementCount && bodyText.trim().length >= 40
    ? 'ready' : 'loading';
}

async function waitForMigakuMemoryApp(scripting, tabId) {
  const deadline = Date.now() + 25_000;
  let consecutiveReadyChecks = 0;
  do {
    const results = await scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: migakuMemoryPageState,
    });
    const state = results?.[0]?.result;
    if (state === 'login') {
      throw new Error('Sign in to Migaku Memory in this Chrome profile before creating cards.');
    }
    consecutiveReadyChecks = state === 'ready' ? consecutiveReadyChecks + 1 : 0;
    if (consecutiveReadyChecks >= 2) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  throw new Error('Migaku Memory opened, but its card workflow did not finish initializing.');
}

export async function createMigakuCard(card, browser = chrome, { openAfterCreate = false } = {}) {
  if (!card?.targetWord || !card?.sentence || !card?.media?.audio?.base64 || !card?.media?.image?.base64) {
    throw new Error('The selected word, exact sentence, cue audio, and screenshot are all required.');
  }
  const audioExtension = ['webm', 'm4a', 'ogg'].includes(card.media.audio.extension)
    ? card.media.audio.extension
    : migakuAudioExtension(card.media.audio.mimeType);
  const declaredAudioExtension = migakuAudioExtension(card.media.audio.mimeType);
  if (!audioExtension
    || (card.media.audio.extension && card.media.audio.extension !== audioExtension)
    || (card.media.audio.mimeType && declaredAudioExtension !== audioExtension)) {
    throw new Error('The captured sentence audio format is not compatible with Migaku. Capture it again.');
  }
  const tabs = browser.tabs;
  const scripting = browser.scripting;
  if (!tabs?.query || !tabs?.create || !scripting?.executeScript) {
    throw new Error('This browser cannot open Migaku Memory from the extension.');
  }

  const matching = await tabs.query({ url: `${MIGAKU_MEMORY_URL}*` });
  let tab = matching.find((candidate) => candidate.url?.startsWith(MIGAKU_MEMORY_URL));
  if (tab?.id != null) {
    if (openAfterCreate) tab = await tabs.update(tab.id, { active: true });
  } else {
    tab = await tabs.create({ url: MIGAKU_MEMORY_URL, active: openAfterCreate });
  }
  if (tab?.id == null) throw new Error('Could not open Migaku Memory in this Chrome profile.');
  if (openAfterCreate && Number.isInteger(tab.windowId) && browser.windows?.update) {
    try { await browser.windows.update(tab.windowId, { focused: true }); } catch { /* Some mobile browsers do not expose desktop window focus. */ }
  }
  await waitForTabLoad(tabs, tab.id);
  await waitForMigakuMemoryApp(scripting, tab.id);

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
  if (!result?.dispatched) {
    if (typeof result?.error === 'string' && result.error) throw new Error(result.error);
    try {
      const diagnostic = await scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: migakuMemoryCardPreflightPage,
        args: [card.targetWord, card.sentence],
      });
      const error = diagnostic?.[0]?.result?.error;
      if (typeof error === 'string' && error) throw new Error(error);
    } catch (error) {
      if (error?.message && !/Migaku Memory did not accept/.test(error.message)) throw error;
    }
    throw new Error('Migaku Memory did not accept the sentence card handoff; Chrome returned no completed handoff result.');
  }
  // Migaku may still be processing its one-click queue after the observer
  // window expires. Reloading Memory here can interrupt that work and erase
  // the only visible failure/queue evidence. Leave the page intact and fail
  // closed until Migaku itself confirms the new card.
  return { ...result, status: result.saveConfirmed ? 'card-save-confirmed' : 'save-confirmation-not-observed', tabId: tab.id };
}
