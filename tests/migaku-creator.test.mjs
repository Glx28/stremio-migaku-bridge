import test from 'node:test';
import assert from 'node:assert/strict';
import { createMigakuCard, preflightMigakuCard, warmMigakuMemoryTab } from '../extension/migaku-creator.js';
import { migakuMemoryCardPreflightPage, pageCreateCard } from '../extension/native-migaku-creator.js';

const card = {
  targetWord: 'moindre',
  sentence: 'Tu es bien idiote de voyager seule sans la moindre préparation.',
  translation: 'You are quite an idiot to travel alone without the slightest preparation.',
  media: {
    audio: { base64: 'YXVkaW8=', extension: 'm4a', mimeType: 'audio/mp4;codecs=mp4a.40.2' },
    image: { base64: 'aW1hZ2U=', extension: 'png' },
  },
};

// Chrome serializes injected functions; module imports are unavailable in the
// destination page. Execute the same serialized function in tests to catch
// accidental dependencies on extension-module globals.
const runInjectedPageCreateCard = new Function(`return (${pageCreateCard.toString()})`)();
const runInjectedPreflight = new Function(`return (${migakuMemoryCardPreflightPage.toString()})`)();

const fakeMigakuToast = (text) => ({
  nodeType: 1,
  textContent: text,
  matches(selector) { return selector === '.UiToast__textContainer'; },
  closest(selector) { return selector === '.UiToast__textContainer' ? this : null; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
});

function fakeReadyMigakuForm(onSave, { withAudio = true, withImage = true, audioError = false } = {}) {
  const field = (value) => ({ value, matches(selector) { return /input|textarea|contenteditable/.test(selector); } });
  const target = field(card.targetWord);
  const sentence = field(card.sentence);
  const audioButton = { title: audioError ? 'Audio was unable to load, click to retry' : 'Play audio' };
  const audioItem = {
    getAttribute(name) { return name === 'aria-label' ? 'stremio-sentence' : null; },
    textContent: '',
    querySelector(selector) { return selector === '.UiAudio__button' ? audioButton : null; },
  };
  const imageElement = { complete: true, naturalWidth: 800 };
  const imageItem = {
    getAttribute(name) { return name === 'aria-label' ? 'stremio-screenshot' : null; },
    textContent: '',
    querySelector(selector) { return selector === 'img' ? imageElement : null; },
  };
  const audio = { children: [1], querySelectorAll(selector) { return selector === '.UiDraggable__item' && withAudio ? [audioItem] : []; } };
  const image = { children: [1], querySelectorAll(selector) { return selector === '.UiDraggable__item' && withImage ? [imageItem] : []; } };
  const audioControl = { querySelector(selector) { return selector === '.CardFormUpload__draggable' ? audio : null; } };
  const imageControl = { querySelector(selector) { return selector === '.CardFormUpload__draggable' ? image : null; } };
  const audioInput = { disabled: false };
  const imageInput = { disabled: false };
  audioInput.closest = (selector) => selector === '.CardFormUpload__control' ? audioControl : null;
  imageInput.closest = (selector) => selector === '.CardFormUpload__control' ? imageControl : null;
  const submit = { disabled: false, click: onSave };
  return {
    getClientRects() { return [1]; },
    uploadInputs: { audio: audioInput, image: imageInput },
    querySelector(selector) {
      if (selector.startsWith('[aria-label^="ID:CardFormSyntax.targetWord.')) return target;
      if (selector.startsWith('[aria-label^="ID:CardFormSyntax.sentence.')) return sentence;
      if (selector === '#upload-sentence-audio') return audioInput;
      if (selector === '#upload-images') return imageInput;
      if (selector === 'button[type="submit"]') return submit;
      return null;
    },
    querySelectorAll() { return [target, sentence]; },
  };
}

function fakeReadyMigakuFormWithPendingUpload(onSave, enableUploads) {
  const form = fakeReadyMigakuForm(onSave);
  const { audio: audioInput, image: imageInput } = form.uploadInputs;
  audioInput.disabled = true;
  enableUploads(audioInput, imageInput);
  return form;
}

function fakeChrome({ pageResult = { dispatched: true }, preflightResult = { ready: true }, existingTab = true, memoryPageState = 'ready' } = {}) {
  const calls = [];
  const tab = { id: 17, windowId: 5, url: 'https://study.migaku.com/', status: 'complete' };
  const browser = {
    tabs: {
      async query(query) { calls.push(['query', query]); return existingTab ? [tab] : []; },
      async get(id) { calls.push(['get', id]); return tab; },
      async update(id, options) { calls.push(['update', id, options]); return tab; },
      async create(options) { calls.push(['create', options]); return { ...tab, active: options.active }; },
      async reload(id) { calls.push(['reload', id]); },
      onUpdated: { addListener() {}, removeListener() {} },
    },
    windows: { async update(id, options) { calls.push(['focus', id, options]); } },
    scripting: {
      async executeScript(options) {
        calls.push(['executeScript', options]);
        if (options.func.name === 'migakuMemoryPageState') return [{ result: memoryPageState }];
        if (options.func.name === 'migakuMemoryCardPreflightPage') return [{ result: preflightResult }];
        return [{ result: pageResult }];
      },
    },
  };
  return { browser, calls };
}

test('checks Migaku queue and duplicate state before capture without dispatching a card', async () => {
  const { browser, calls } = fakeChrome();
  const result = await preflightMigakuCard(card, browser);
  const executions = calls.filter(([name]) => name === 'executeScript');
  assert.equal(result.ready, true);
  assert.equal(executions.at(-1)[1].func.name, 'migakuMemoryCardPreflightPage');
  assert.deepEqual(executions.at(-1)[1].args, [card.targetWord, card.sentence]);
  assert.equal(calls.some(([name, options]) => name === 'executeScript' && options.args?.[0] === card), false);
});

test('reports when Chrome injection returns no Migaku readiness result', async () => {
  const { browser } = fakeChrome({ preflightResult: null });
  await assert.rejects(preflightMigakuCard(card, browser), /Migaku Memory preflight failed: the page returned null and ready=undefined/);
});

test('returns Migaku pending-queue reason from the preflight result', async () => {
  const { browser } = fakeChrome({
    preflightResult: { ready: false, error: 'Migaku has 1 pending card item. Resolve it before capturing another card.' },
  });
  await assert.rejects(preflightMigakuCard(card, browser), /Migaku has 1 pending card item.*before capturing another card/);
});

test('pre-capture Migaku check refuses a pending queue before any capture can start', async () => {
  const original = { location: globalThis.location, document: globalThis.document };
  const shadowRoot = {
    querySelectorAll(selector) {
      return selector === '.CardFormQueue__tabs button' ? [{ textContent: 'PENDING (1)' }] : [];
    },
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
  };
  try {
    assert.deepEqual(runInjectedPreflight(card.targetWord, card.sentence), {
      ready: false,
      error: 'Migaku has 1 pending card item. Resolve it before capturing another card.',
    });
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
  }
});

test('pre-capture Migaku check refuses a hidden unfinished card form', async () => {
  const original = { location: globalThis.location, document: globalThis.document };
  const fields = [
    { value: 'Remets' },
    { value: 'Remets-toi au taf et laisse-nous avancer.' },
  ];
  const hiddenForm = {
    getClientRects() { return []; },
    querySelectorAll(selector) {
      return selector === 'input,textarea,[contenteditable="true"]' ? fields : [];
    },
  };
  const shadowRoot = {
    querySelectorAll(selector) { return selector === '.UiCardForm' ? [hiddenForm] : []; },
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
  };
  try {
    assert.deepEqual(runInjectedPreflight(card.targetWord, card.sentence), {
      ready: false,
      error: 'Migaku has an unfinished card form. Finish it before capturing another card.',
    });
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
  }
});

test('pre-capture Migaku check ignores hidden form checkbox defaults', async () => {
  const original = { location: globalThis.location, document: globalThis.document };
  const fields = [
    { tagName: 'INPUT', type: 'checkbox', value: 'on', checked: false },
    { tagName: 'INPUT', type: 'checkbox', value: 'on', checked: true },
    { tagName: 'INPUT', type: 'file', value: '' },
    { tagName: 'INPUT', type: 'text', value: '' },
  ];
  const hiddenForm = {
    getClientRects() { return []; },
    querySelectorAll(selector) {
      return selector === 'input,textarea,[contenteditable="true"]' ? fields : [];
    },
  };
  const shadowRoot = {
    querySelectorAll(selector) { return selector === '.UiCardForm' ? [hiddenForm] : []; },
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
  };
  try {
    assert.deepEqual(runInjectedPreflight(card.targetWord, card.sentence), { ready: true });
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
  }
});

test('card handoff ignores Migaku hidden form checkbox defaults', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  const fields = [
    { tagName: 'INPUT', type: 'checkbox', value: 'on', checked: false },
    { tagName: 'INPUT', type: 'checkbox', value: 'on', checked: true },
    { tagName: 'INPUT', type: 'file', value: '' },
    { tagName: 'INPUT', type: 'text', value: '' },
  ];
  const hiddenForm = {
    getClientRects() { return []; },
    querySelectorAll(selector) {
      return selector === 'input,textarea,[contenteditable="true"]' ? fields : [];
    },
  };
  const shadowRoot = {
    querySelectorAll(selector) {
      if (selector === '.UiCardForm') return [hiddenForm];
      return [];
    },
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  globalThis.window = {
    dispatchEvent() {
      globalThis.MutationObserver.last.callback([{
        type: 'childList', target: shadowRoot, addedNodes: [fakeMigakuToast('New card added to Mining')],
      }]);
    },
  };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.dispatched, true);
    assert.equal(result.saveConfirmed, true);
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('one-button handoff uses Migaku Memory in the background by default', async () => {
  const { browser, calls } = fakeChrome();
  const result = await createMigakuCard(card, browser);
  const executions = calls.filter(([name]) => name === 'executeScript');
  const handoff = executions.find(([, options]) => options.args?.[0] === card)[1];
  assert.equal(executions.length, 3);
  assert.equal(executions[0][1].func.name, 'migakuMemoryPageState');
  assert.equal(executions[1][1].func.name, 'migakuMemoryPageState');
  assert.equal(handoff.target.tabId, 17);
  assert.equal(handoff.world, 'MAIN');
  assert.deepEqual(handoff.args, [card]);
  assert.equal(calls.some(([name]) => name === 'focus'), false);
  assert.equal(calls.some(([name]) => name === 'update'), false);
  assert.equal(result.status, 'save-confirmation-not-observed');
  assert.equal(result.tabId, 17);
});

test('creates a background Migaku tab when needed without changing the current Stremio tab', async () => {
  const { browser, calls } = fakeChrome({ existingTab: false });
  await createMigakuCard(card, browser);
  assert.deepEqual(calls.find(([name]) => name === 'create').slice(1), [{ url: 'https://study.migaku.com/', active: false }]);
  assert.equal(calls.some(([name]) => name === 'focus' || name === 'update'), false);
});

test('warms Migaku Memory in an inactive tab so loading overlaps cue capture', async () => {
  const { browser, calls } = fakeChrome({ existingTab: false });
  const result = await warmMigakuMemoryTab(browser);
  assert.deepEqual(result, { warmed: true, tabId: 17, reused: false });
  assert.deepEqual(calls.find(([name]) => name === 'create').slice(1), [{ url: 'https://study.migaku.com/', active: false }]);
  assert.equal(calls.some(([name]) => name === 'focus' || name === 'update'), false);
});

test('reuses an existing Migaku Memory tab when warming the card workflow', async () => {
  const { browser, calls } = fakeChrome();
  const result = await warmMigakuMemoryTab(browser);
  assert.deepEqual(result, { warmed: true, tabId: 17, reused: true });
  assert.equal(calls.some(([name]) => name === 'create'), false);
});

test('optional Open Migaku setting activates the Memory tab after mining', async () => {
  const { browser, calls } = fakeChrome();
  await createMigakuCard(card, browser, { openAfterCreate: true });
  assert.deepEqual(calls.find(([name]) => name === 'update').slice(1), [17, { active: true }]);
  assert.deepEqual(calls.find(([name]) => name === 'focus').slice(1), [5, { focused: true }]);
});

test('waits for the Migaku Memory application to mount before dispatching the card event', async () => {
  const { browser, calls } = fakeChrome();
  await createMigakuCard(card, browser);
  const executions = calls.filter(([name]) => name === 'executeScript');
  assert.equal(executions[0][1].func.name, 'migakuMemoryPageState');
  assert.equal(executions[1][1].func.name, 'migakuMemoryPageState');
  assert.equal(executions[2][1].args?.[0], card);
});

test('fails immediately on the Migaku login page without dispatching a card', async () => {
  const { browser, calls } = fakeChrome({ memoryPageState: 'login' });
  await assert.rejects(
    createMigakuCard(card, browser),
    /Sign in to Migaku Memory in this Chrome profile before creating cards/,
  );
  const executions = calls.filter(([name]) => name === 'executeScript');
  assert.equal(executions.length, 1, 'login detection must stop before card event injection');
  assert.equal(executions[0][1].func.name, 'migakuMemoryPageState');
  assert.equal(executions.some(([, options]) => options.args?.[0] === card), false);
  assert.equal(calls.some(([name]) => name === 'reload'), false);
});

test('card handoff rejects missing cue media before opening Migaku', async () => {
  const { browser, calls } = fakeChrome();
  await assert.rejects(createMigakuCard({ ...card, media: { audio: card.media.audio } }, browser), /exact sentence, cue audio, and screenshot/);
  assert.equal(calls.length, 0);
});

test('card handoff rejects audio formats Migaku does not accept before opening Migaku', async () => {
  const { browser, calls } = fakeChrome();
  const incompatible = {
    ...card,
    media: { ...card.media, audio: { base64: 'YXVkaW8=', extension: 'amr', mimeType: 'audio/amr' } },
  };
  await assert.rejects(createMigakuCard(incompatible, browser), /audio format is not compatible with Migaku/);
  assert.equal(calls.length, 0);
});

test('card handoff accepts Chromium WebM/Opus audio before opening Migaku', async () => {
  const { browser, calls } = fakeChrome();
  const webmCard = {
    ...card,
    media: { ...card.media, audio: { base64: 'YXVkaW8=', extension: 'webm', mimeType: 'audio/webm;codecs=opus' } },
  };
  await createMigakuCard(webmCard, browser);
  const handoff = calls.filter(([name]) => name === 'executeScript').find(([, options]) => options.args?.[0] === webmCard);
  assert.ok(handoff);
  assert.equal(handoff[1].args[0].media.audio.extension, 'webm');
  assert.equal(handoff[1].args[0].media.audio.mimeType, 'audio/webm;codecs=opus');
  assert.match(pageCreateCard.toString(), /mimeType\.startsWith\('audio\/webm'\)/);
});

test('card handoff reports a page that did not accept Migaku event', async () => {
  const { browser } = fakeChrome({ pageResult: { dispatched: false } });
  await assert.rejects(createMigakuCard(card, browser), /did not accept the sentence card handoff/);
});

test('card handoff surfaces a queue blocker when Migaku returns no dispatched result', async () => {
  const { browser } = fakeChrome({
    pageResult: { dispatched: false },
    preflightResult: { ready: false, error: 'Migaku has 1 pending card item. Resolve it before capturing another card.' },
  });
  await assert.rejects(createMigakuCard(card, browser), /Migaku has 1 pending card item/);
});

test('leaves Migaku Memory open after an unconfirmed handoff so its one-click queue can finish', async () => {
  const { browser, calls } = fakeChrome({ pageResult: { dispatched: true, saveConfirmed: false } });
  const result = await createMigakuCard(card, browser);
  assert.equal(result.status, 'save-confirmation-not-observed');
  assert.equal(result.saveConfirmed, false);
  assert.equal(calls.some(([name]) => name === 'reload'), false);
});

test('refuses another card while Migaku has a pending queue item', async () => {
  const original = { location: globalThis.location, document: globalThis.document, window: globalThis.window };
  const shadowRoot = {
    querySelectorAll(selector) {
      return selector === '.CardFormQueue__tabs button' ? [{ textContent: 'PENDING (1)' }] : [];
    },
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
  };
  let dispatched = false;
  globalThis.window = { dispatchEvent() { dispatched = true; } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.dispatched, false);
    assert.match(result.error, /1 pending card item/);
    assert.equal(dispatched, false, 'pending Migaku item must block a possible duplicate');
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
  }
});

test('card handoff fails closed when browser scripting APIs are unavailable', async () => {
  await assert.rejects(createMigakuCard(card, {}), /cannot open Migaku Memory/);
});

test('Migaku Memory event carries target, exact sentence, and uploadable media assets', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  let dispatched;
  let formMounted = false;
  let readyForm;
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
    let bodyReads = 0;
    globalThis.document = {
      title: 'Migaku Memory',
      body: { get innerText() { bodyReads += 1; return ''; } },
      querySelector() { return null; },
      querySelectorAll(selector) { return selector === '.UiCardForm' && formMounted ? [readyForm] : []; },
    };
  readyForm = fakeReadyMigakuForm(() => {
      globalThis.MutationObserver.last.callback([{
        type: 'childList',
        target: { textContent: '' },
        addedNodes: [fakeMigakuToast('New card added to Mining')],
      }]);
  });
  globalThis.window = { dispatchEvent(event) { dispatched = event; formMounted = true; } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.dispatched, true);
    assert.equal(result.saveConfirmed, true);
    assert.equal(result.confirmationText, 'New card added to Mining');
    assert.equal(bodyReads, 1, 'the page body should be read only once before observing the save');
    assert.equal(dispatched.type, 'MIGAKU_APP_SRS::DICTIONARY_SEND_CARD');
    assert.equal(dispatched.detail.autoCreate, false);
    assert.equal(dispatched.detail.isFromVideo, false);
    assert.equal(dispatched.detail.isVideoCard, true);
    assert.equal(dispatched.detail.isFromBrowser, false);
    assert.equal(dispatched.detail.isFromOcr, false);
    assert.equal(dispatched.detail.fields.targetWord, card.targetWord);
    assert.equal(dispatched.detail.fields.sentence, card.sentence);
    assert.equal(dispatched.detail.fields.definitions, '');
    assert.equal(dispatched.detail.fields.exampleSentences, '');
    assert.equal(dispatched.detail.fields.notes, '');
    assert.deepEqual(dispatched.detail.fields.wordAudio, []);
    assert.deepEqual(dispatched.detail.selectedFields, {
      targetWord: card.targetWord,
      sentence: card.sentence,
      sentenceAudio: dispatched.detail.fields.sentenceAudio,
      wordAudio: [],
      images: dispatched.detail.fields.images,
      translation: card.translation,
    });
    assert.equal(dispatched.detail.fields.translation, card.translation);
    assert.equal(dispatched.detail.translation, card.translation);
    assert.match(dispatched.detail.fields.sentenceAudio[0].id, /^[0-9a-f-]{36}$/i);
    assert.equal(dispatched.detail.fields.sentenceAudio[0].src, 'data:audio/mp4;base64,YXVkaW8=');
    assert.equal(dispatched.detail.fields.sentenceAudio[0].title, 'stremio-sentence.m4a');
    assert.match(dispatched.detail.fields.images[0].id, /^[0-9a-f-]{36}$/i);
    assert.equal(dispatched.detail.fields.images[0].src, 'data:image/png;base64,aW1hZ2U=');
    assert.equal(dispatched.detail.fields.images[0].title, 'stremio-screenshot.png');
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('confirms card creation as soon as a new matching card appears in Migaku Memory', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  let items = [];
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    querySelector() { return null; },
    querySelectorAll(selector) { return selector === '.DyListItem' ? items : []; },
  };
  globalThis.window = { dispatchEvent() {
    const item = {
      nodeType: 1,
      textContent: `${card.targetWord} ${card.sentence}`,
      innerText: `${card.targetWord}\n${card.sentence}`,
      matches(selector) { return selector === '.DyListItem'; },
      closest(selector) { return selector === '.DyListItem' ? this : null; },
      querySelector(selector) {
        return selector === '.DyListItem__word' ? { textContent: card.targetWord } : null;
      },
      querySelectorAll() { return []; },
    };
    items = [item];
    globalThis.MutationObserver.last.callback([{
      type: 'childList', target: item, addedNodes: [item],
    }]);
  } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.dispatched, true);
    assert.equal(result.saveConfirmed, true);
    assert.equal(result.confirmationText, 'Card appeared in Migaku Memory.');
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('confirms Migaku save notices rendered inside its shadow root', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  const shadowRoot = {};
  const observedRoots = [];
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe(root) { observedRoots.push(root); }
    disconnect() {}
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  globalThis.window = { dispatchEvent() {
    globalThis.MutationObserver.last.callback([{
      type: 'childList', target: shadowRoot,
      addedNodes: [fakeMigakuToast('New card added to Mining')],
    }]);
  } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.saveConfirmed, true);
    assert.equal(result.confirmationText, 'New card added to Mining');
    assert.ok(observedRoots.includes(globalThis.document.body));
    assert.ok(observedRoots.includes(shadowRoot));
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('does not treat Migaku queue notice as a saved card', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  const shadowRoot = {};
  let settled = false;
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  globalThis.window = { dispatchEvent() {
    const observer = globalThis.MutationObserver.last;
    observer.callback([{ type: 'childList', target: shadowRoot, addedNodes: [fakeMigakuToast('Card added to queue')] }]);
    setTimeout(() => observer.callback([{
      type: 'childList', target: shadowRoot, addedNodes: [fakeMigakuToast('New card added to Mining')],
    }]), 10);
  } };
  try {
    const pending = runInjectedPageCreateCard(card).then((result) => { settled = true; return result; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(settled, false, 'queue acknowledgement must not confirm a saved card');
    const result = await pending;
    assert.equal(result.saveConfirmed, true);
    assert.equal(result.confirmationText, 'New card added to Mining');
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('saves through Migaku form after optional field generation fails', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  let formMounted = false;
  const shadowRoot = { querySelectorAll(selector) { return selector === '.UiCardForm' && formMounted ? [readyForm] : []; } };
  let submitClicked = false;
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  const readyForm = fakeReadyMigakuForm(() => {
    submitClicked = true;
    globalThis.MutationObserver.last.callback([{
      type: 'childList', target: shadowRoot,
      addedNodes: [fakeMigakuToast('New card added to Mining')],
    }]);
  });
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: 'Some fields failed to generate' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  globalThis.window = { dispatchEvent() {
    formMounted = true;
    globalThis.MutationObserver.last.callback([{
      type: 'childList', target: shadowRoot,
      addedNodes: [fakeMigakuToast('Some fields failed to generate')],
    }]);
  } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.saveConfirmed, true);
    assert.equal(result.confirmationText, 'New card added to Mining');
    assert.equal(result.generationWarning, 'Some fields failed to generate');
    assert.equal(submitClicked, true, 'Bridge must use Migaku’s own enabled Save button');
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('waits for Migaku audio and image upload inputs to re-enable before saving', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  let formMounted = false;
  let submitClicked = false;
  const shadowRoot = { querySelectorAll(selector) { return selector === '.UiCardForm' && formMounted ? [readyForm] : []; } };
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  const readyForm = fakeReadyMigakuFormWithPendingUpload(() => {
    submitClicked = true;
    assert.equal(readyForm.uploadInputs.audio.disabled, false);
    assert.equal(readyForm.uploadInputs.image.disabled, false);
    globalThis.MutationObserver.last.callback([{
      type: 'childList', target: shadowRoot,
      addedNodes: [fakeMigakuToast('New card added to Mining')],
    }]);
  }, (audioInput) => setTimeout(() => {
    audioInput.disabled = false;
  }, 20));
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory',
    body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  globalThis.window = { dispatchEvent() {
    formMounted = true;
    globalThis.MutationObserver.last.callback([{
      type: 'childList', target: shadowRoot, addedNodes: [],
    }]);
  } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.saveConfirmed, true);
    assert.equal(submitClicked, true);
  } finally {
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('does not save when Migaku shows permanent uploader shells without uploaded media rows', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    now: Date.now,
  };
  let formMounted = false;
  let fakeNow = 1_000;
  let submitClicked = false;
  const shadowRoot = { querySelectorAll(selector) { return selector === '.UiCardForm' && formMounted ? [readyForm] : []; } };
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  const readyForm = fakeReadyMigakuForm(() => { submitClicked = true; }, { withAudio: false, withImage: false });
  globalThis.Date.now = () => fakeNow;
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 300_000) return 1;
    fakeNow += 300_000;
    queueMicrotask(() => callback(...args));
    return 1;
  };
  globalThis.clearTimeout = () => {};
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory', body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
  };
  globalThis.window = { dispatchEvent() { formMounted = true; } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.dispatched, true);
    assert.equal(result.saveConfirmed, false);
    assert.match(result.confirmationText, /No save action was taken/);
    assert.equal(submitClicked, false, 'empty permanent uploader shells must never trigger Migaku Save');
  } finally {
    Date.now = original.now;
    globalThis.setTimeout = original.setTimeout;
    globalThis.clearTimeout = original.clearTimeout;
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});

test('submits an attached audio asset despite a failed Migaku preview and waits for save confirmation', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    now: Date.now,
  };
  let formMounted = false;
  let fakeNow = 1_000;
  let submitClicked = false;
  const shadowRoot = { querySelectorAll(selector) { return selector === '.UiCardForm' && formMounted ? [readyForm] : []; } };
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  const readyForm = fakeReadyMigakuForm(() => {
    submitClicked = true;
    globalThis.MutationObserver.last.callback([{
      type: 'childList',
      target: shadowRoot,
      addedNodes: [fakeMigakuToast('New card added to Mining')],
    }]);
  }, { audioError: true });
  globalThis.Date.now = () => fakeNow;
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 300_000) return 1;
    fakeNow += 90_000;
    queueMicrotask(() => callback(...args));
    return 1;
  };
  globalThis.clearTimeout = () => {};
  globalThis.location = { origin: 'https://study.migaku.com' };
  globalThis.document = {
    title: 'Migaku Memory', body: { innerText: '' },
    getElementById(id) { return id === 'MigakuShadowDom' ? { shadowRoot } : null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
  };
  globalThis.window = { dispatchEvent() { formMounted = true; } };
  try {
    const result = await runInjectedPageCreateCard(card);
    assert.equal(result.dispatched, true);
    assert.equal(result.saveConfirmed, true);
    assert.equal(result.confirmationText, 'New card added to Mining');
    assert.equal(submitClicked, true, 'a failed preview must not block an attached, uploaded audio asset');
  } finally {
    Date.now = original.now;
    globalThis.setTimeout = original.setTimeout;
    globalThis.clearTimeout = original.clearTimeout;
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
    if (original.window === undefined) delete globalThis.window;
    else globalThis.window = original.window;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
    if (original.MutationObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = original.MutationObserver;
  }
});
