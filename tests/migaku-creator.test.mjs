import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createMigakuCard } from '../extension/migaku-creator.js';
import { newlyAddedMigakuCards, pageCreateCard } from '../extension/native-migaku-creator.js';

const card = {
  targetWord: 'bonjour',
  sentence: 'Je comprends très bien cette phrase.',
  translation: 'I understand this sentence very well.',
  media: {
    audio: { base64: 'YXVkaW8=', extension: 'webm' },
    image: { base64: 'aW1hZ2U=', extension: 'png' },
  },
};

function fakeChrome({ pageResult = { dispatched: true }, beforeCards = [], persistedResult = [], loginPage = false, memoryTabPresent = true } = {}) {
  const calls = [];
  const tab = { id: 17, windowId: 5, url: 'https://study.migaku.com/', status: 'complete' };
  let snapshotCalls = 0;
  const browser = {
    tabs: {
      async query(query) { calls.push(['query', query]); return memoryTabPresent ? [tab] : []; },
      async get(id) { calls.push(['get', id]); return tab; },
      async update(id, options) { calls.push(['update', id, options]); return tab; },
      async create(options) { calls.push(['create', options]); return tab; },
      async reload(id) { calls.push(['reload', id]); },
      onUpdated: { addListener() {}, removeListener() {} },
    },
    windows: { async update(id, options) { calls.push(['focus', id, options]); } },
    scripting: {
      async executeScript(options) {
        calls.push(['executeScript', options]);
        if (options.func.name === 'isMigakuMemoryLoginPage') return [{ result: loginPage }];
        if (options.func.name === 'isMigakuMemoryAppReady') return [{ result: true }];
        if (options.func.name === 'readMigakuCardSnapshot') {
          return [{ result: snapshotCalls++ === 0 ? beforeCards : persistedResult }];
        }
        return [{ result: pageResult }];
      },
    },
  };
  return { browser, calls };
}

test('one-button handoff leaves the player selected by default while verifying the Migaku card', async () => {
  const { browser, calls } = fakeChrome();
  const result = await createMigakuCard(card, browser);
  const executions = calls.filter(([name]) => name === 'executeScript');
  const handoff = executions.find(([, options]) => options.args?.[0] === card)[1];
  assert.equal(executions.length, 6);
  assert.equal(executions[0][1].func.name, 'isMigakuMemoryLoginPage');
  assert.equal(executions[1][1].func.name, 'isMigakuMemoryAppReady');
  assert.equal(executions[2][1].func.name, 'isMigakuMemoryAppReady');
  assert.equal(executions[3][1].func.name, 'readMigakuCardSnapshot');
  assert.equal(handoff.target.tabId, 17);
  assert.equal(handoff.world, 'MAIN');
  assert.deepEqual(handoff.args, [card]);
  assert.equal(calls.some(([name]) => name === 'focus'), false);
  assert.equal(calls.some(([name]) => name === 'update'), false);
  assert.equal(calls.some(([name]) => name === 'create'), false);
  assert.equal(result.status, 'submission-not-confirmed');
  assert.equal(result.tabId, 17);
});

test('new Migaku Memory tab stays inactive by default', async () => {
  const { browser, calls } = fakeChrome({ memoryTabPresent: false });
  await createMigakuCard(card, browser);
  assert.deepEqual(calls.find(([name]) => name === 'create').slice(1), [
    { url: 'https://study.migaku.com/', active: false },
  ]);
  assert.equal(calls.some(([name]) => name === 'focus'), false);
});

test('optional focus setting activates and focuses Migaku Memory', async () => {
  const { browser, calls } = fakeChrome();
  await createMigakuCard(card, browser, { focusMigakuAfterCardCreation: true });
  assert.deepEqual(calls.find(([name]) => name === 'update').slice(1), [17, { active: true }]);
  assert.deepEqual(calls.find(([name]) => name === 'focus').slice(1), [5, { focused: true }]);
});

test('waits for the Migaku Memory application to mount before dispatching the card event', async () => {
  const { browser, calls } = fakeChrome();
  await createMigakuCard(card, browser);
  const executions = calls.filter(([name]) => name === 'executeScript');
  assert.equal(executions[0][1].func.name, 'isMigakuMemoryLoginPage');
  assert.equal(executions[1][1].func.name, 'isMigakuMemoryAppReady');
  assert.equal(executions[2][1].func.name, 'isMigakuMemoryAppReady');
  assert.equal(executions[3][1].func.name, 'readMigakuCardSnapshot');
  assert.equal(executions[4][1].args?.[0], card);
});

test('card handoff stops immediately on Migaku Memory sign-in page', async () => {
  const { browser, calls } = fakeChrome({ loginPage: true });
  await assert.rejects(
    createMigakuCard(card, browser),
    /Sign in to Migaku Memory in this browser profile/,
  );
  const executions = calls.filter(([name]) => name === 'executeScript');
  assert.equal(executions.length, 1);
  assert.equal(executions[0][1].func.name, 'isMigakuMemoryLoginPage');
});

test('card handoff rejects missing cue media before opening Migaku', async () => {
  const { browser, calls } = fakeChrome();
  await assert.rejects(createMigakuCard({ ...card, media: { audio: card.media.audio } }, browser), /exact sentence, cue audio, and screenshot/);
  assert.equal(calls.length, 0);
});

test('card handoff reports a page that did not accept Migaku event', async () => {
  const { browser } = fakeChrome({ pageResult: { dispatched: false } });
  await assert.rejects(createMigakuCard(card, browser), /did not accept the sentence card handoff/);
});

test('confirms delayed card creation from Migaku Memory after reload', async () => {
  const { browser, calls } = fakeChrome({
    pageResult: { dispatched: true, saveConfirmed: false },
    persistedResult: [{ signature: 'new-card', audioVerified: false, imageVerified: false }],
  });
  const result = await createMigakuCard(card, browser);
  assert.equal(result.status, 'card-persisted-media-unverified');
  assert.equal(result.saveConfirmed, true);
  assert.equal(result.persistenceVerified, true);
  assert.equal(result.mediaPersistenceVerified, false);
  assert.equal(result.audioPersistenceVerified, false);
  assert.equal(result.imagePersistenceVerified, false);
  assert.equal(result.confirmationText, 'Card found in Migaku Memory after reload; media attachments were not verified.');
  assert.deepEqual(calls.find(([name]) => name === 'reload').slice(1), [17]);
});

test('submission acknowledgement alone never counts as persisted card success', async () => {
  const { browser } = fakeChrome({ pageResult: { dispatched: true, submissionAcknowledged: true } });
  const result = await createMigakuCard(card, browser);
  assert.equal(result.submissionAcknowledged, true);
  assert.equal(result.saveConfirmed, false);
  assert.equal(result.persistenceVerified, false);
  assert.equal(result.mediaPersistenceVerified, false);
  assert.equal(result.status, 'submission-acknowledged-not-persisted');
});

test('reports media persistence only when the verifier finds playable audio and a rendered image', async () => {
  const { browser } = fakeChrome({
    pageResult: { dispatched: true, submissionAcknowledged: true },
    persistedResult: [{ signature: 'new-card', audioVerified: true, imageVerified: true }],
  });
  const result = await createMigakuCard(card, browser);
  assert.equal(result.status, 'card-and-media-persisted');
  assert.equal(result.persistenceVerified, true);
  assert.equal(result.mediaPersistenceVerified, true);
  assert.equal(result.audioPersistenceVerified, true);
  assert.equal(result.imagePersistenceVerified, true);
});

test('an older matching card with attached media cannot confirm this submission', async () => {
  const existing = { signature: 'same-card', audioVerified: true, imageVerified: true };
  const { browser } = fakeChrome({ beforeCards: [existing], persistedResult: [existing] });
  const result = await createMigakuCard(card, browser);
  assert.equal(result.saveConfirmed, false);
  assert.equal(result.mediaPersistenceVerified, false);
  assert.equal(result.status, 'submission-not-confirmed');
});

test('detects newly created duplicate cards using a multiset snapshot', () => {
  const existing = { signature: 'same-card', audioVerified: true, imageVerified: true };
  const duplicate = { signature: 'same-card', audioVerified: true, imageVerified: true };
  assert.deepEqual(newlyAddedMigakuCards([existing], [existing, duplicate]), [duplicate]);
  assert.deepEqual(newlyAddedMigakuCards([existing, duplicate], [existing]), []);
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
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  globalThis.location = { origin: 'https://study.migaku.com', pathname: '/' };
  globalThis.document = { title: 'Migaku Memory', body: { innerText: '' } };
  globalThis.window = { dispatchEvent(event) {
    dispatched = event;
    globalThis.document.body.innerText = 'New card added to Mining';
    globalThis.MutationObserver.last.callback();
  } };
  try {
    const result = await pageCreateCard(card);
    assert.equal(result.dispatched, true);
    assert.equal(result.submissionAcknowledged, true);
    assert.equal(result.confirmationText, 'New card added to Mining');
    assert.equal(dispatched.type, 'MIGAKU_APP_SRS::DICTIONARY_SEND_CARD');
    assert.equal(dispatched.detail.autoCreate, true);
    assert.equal(dispatched.detail.isFromVideo, true);
    assert.equal(dispatched.detail.fields.targetWord, card.targetWord);
    assert.equal(dispatched.detail.fields.sentence, card.sentence);
    assert.equal(dispatched.detail.fields.translation, card.translation);
    assert.equal(dispatched.detail.translation, card.translation);
    assert.match(dispatched.detail.fields.sentenceAudio[0].id, /^[0-9a-f-]{36}$/i);
    assert.equal(dispatched.detail.fields.sentenceAudio[0].src, 'data:audio/webm;base64,YXVkaW8=');
    assert.equal(dispatched.detail.fields.sentenceAudio[0].title, 'stremio-sentence.webm');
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

test('page-level handoff refuses to dispatch from Migaku Memory login route', async () => {
  const original = {
    location: globalThis.location,
    document: globalThis.document,
    window: globalThis.window,
  };
  let dispatched = false;
  globalThis.location = { origin: 'https://study.migaku.com', pathname: '/login' };
  globalThis.document = { title: 'Migaku Memory', body: { innerText: 'Log in to your Migaku account' } };
  globalThis.window = { dispatchEvent() { dispatched = true; } };
  try {
    await assert.rejects(pageCreateCard(card), /Sign in to Migaku Memory in this browser profile/);
    assert.equal(dispatched, false);
  } finally {
    for (const key of Object.keys(original)) {
      if (original[key] === undefined) delete globalThis[key];
      else globalThis[key] = original[key];
    }
  }
});

test('serialized pageCreateCard has no module-scope login helper dependency', async () => {
  const isolatedPageCreateCard = vm.runInNewContext(`(${pageCreateCard.toString()})`, {
    location: { origin: 'https://study.migaku.com', pathname: '/login' },
    document: { title: 'Migaku Memory', body: { innerText: 'Log in to your Migaku account' }, querySelector: () => null },
    window: { dispatchEvent() { throw new Error('Must not dispatch from login page'); } },
  });
  await assert.rejects(
    isolatedPageCreateCard(card),
    /Sign in to Migaku Memory in this browser profile/,
  );
});

test('Migaku audio asset keeps the recorder container and file extension aligned', async () => {
  const original = {
    location: globalThis.location,
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
  };
  let dispatched;
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; globalThis.MutationObserver.last = this; }
    observe() {}
    disconnect() {}
  };
  globalThis.location = { origin: 'https://study.migaku.com', pathname: '/' };
  globalThis.document = { title: 'Migaku Memory', body: { innerText: '' } };
  globalThis.window = { dispatchEvent(event) {
    dispatched = event;
    globalThis.document.body.innerText = 'New card added to Mining';
    globalThis.MutationObserver.last.callback();
  } };
  const oggCard = {
    ...card,
    media: {
      ...card.media,
      audio: { base64: 'b2dn', extension: 'ogg', mimeType: 'audio/ogg;codecs=opus' },
    },
  };
  try {
    await pageCreateCard(oggCard);
    assert.equal(dispatched.detail.fields.sentenceAudio[0].src, 'data:audio/ogg;codecs=opus;base64,b2dn');
    assert.equal(dispatched.detail.fields.sentenceAudio[0].title, 'stremio-sentence.ogg');
  } finally {
    for (const key of Object.keys(original)) {
      if (original[key] === undefined) delete globalThis[key];
      else globalThis[key] = original[key];
    }
  }
});
