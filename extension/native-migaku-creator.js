const MIGAKU_MEMORY_URL = 'https://study.migaku.com/';

export async function pageCreateCard(card) {
  if (location.origin !== 'https://study.migaku.com') {
    throw new Error('Migaku Memory did not open on its official site.');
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
  const audio = toAsset(card.media.audio, 'stremio-sentence.webm', 'audio/webm');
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
        if (successPattern.test(line)) return finish({ saveConfirmed: true, confirmationText: line.slice(0, 240) });
        if (failurePattern.test(line)) return finish({ saveConfirmed: false, confirmationText: line.slice(0, 240) });
      }
    };
    const timeout = setTimeout(() => finish({ saveConfirmed: false, confirmationText: '' }), 45_000);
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

async function verifyPersistedCard(tabs, scripting, tabId, card) {
  try {
    await tabs.reload(tabId);
    await waitForTabLoad(tabs, tabId);
    const results = await scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: (targetWord, sentence) => new Promise((resolve) => {
        const normalize = (text) => String(text || '').replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();
        const expectedTarget = normalize(targetWord).toLocaleLowerCase();
        const expectedSentence = normalize(sentence);
        const deadline = Date.now() + 15_000;
        const inspect = () => {
          const item = [...document.querySelectorAll('.DyListItem')].find((candidate) => {
            const word = normalize(candidate.querySelector('.DyListItem__word')?.textContent);
            const text = normalize(candidate.innerText);
            return word.toLocaleLowerCase() === expectedTarget && text.includes(expectedSentence);
          });
          if (item) {
            resolve({ exists: true, targetWord, sentence: expectedSentence });
          } else if (Date.now() >= deadline) {
            resolve({ exists: false });
          } else {
            setTimeout(inspect, 250);
          }
        };
        inspect();
      }),
      args: [card.targetWord, card.sentence],
    });
    return results?.[0]?.result || { exists: false };
  } catch {
    return { exists: false };
  }
}

export async function createMigakuCard(card, browser = chrome) {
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
  if (tab?.id != null) {
    tab = await tabs.update(tab.id, { active: true });
  } else {
    tab = await tabs.create({ url: MIGAKU_MEMORY_URL, active: true });
  }
  if (tab?.id == null) throw new Error('Could not open Migaku Memory in this Chrome profile.');
  if (Number.isInteger(tab.windowId) && browser.windows?.update) {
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
  if (!result?.dispatched) throw new Error('Migaku Memory did not accept the sentence card handoff.');
  if (!result.saveConfirmed) {
    const persisted = await verifyPersistedCard(tabs, scripting, tab.id, card);
    if (persisted.exists) {
      return {
        ...result,
        saveConfirmed: true,
        confirmationText: 'Card found in Migaku Memory after reload.',
        persistenceVerified: true,
        status: 'card-save-confirmed',
        tabId: tab.id,
      };
    }
  }
  return { ...result, status: result.saveConfirmed ? 'card-save-confirmed' : 'save-confirmation-not-observed', tabId: tab.id };
}
