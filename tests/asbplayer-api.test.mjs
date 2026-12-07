import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureCompletionWaitMs,
  captureCurrentCueMedia, checkStremioInAsb, getCueCaptureMismatch, loadSubtitleIntoAsb, loadSubtitlesIntoAsb,
  supportsAsbCaptureMedia,
} from '../extension/asbplayer-api.js';

const ID = 'hkledmpjpaehamkiehglnbelcpdflcab';

test('waits for the selected cue playback window before opening Migaku', () => {
  assert.equal(captureCompletionWaitMs(118_000, 121_450), 4_450);
  assert.equal(captureCompletionWaitMs(2_000, 2_100), 1_100);
  assert.equal(captureCompletionWaitMs(0, 30_000), 20_000);
});

test('accepts only the clicked sentence from ASB mining history', () => {
  assert.equal(getCueCaptureMismatch({ trackNumber: 2, targetTrackNumber: 2,
    cueText: ' Tu es bien idiote.  ' }, 'Tu es bien idiote.'), '');
  assert.match(getCueCaptureMismatch({ trackNumber: 3, targetTrackNumber: 2 }, 'Target.'), /different subtitle track/);
  assert.match(getCueCaptureMismatch({ cueText: 'Other sentence.' }, 'Target sentence.'), /different subtitle cue/);
});

test('detects ASBPlayer versions with and without captured-media history', async () => {
  const older = installChrome({ initialize: { state: 'approved' }, 'get-mining-history': new Error('Method not found') });
  assert.equal(await supportsAsbCaptureMedia({ extensionId: ID }), false);
  assert.deepEqual(older.methods, ['initialize', 'get-mining-history']);

  const current = installChrome({ initialize: { state: 'approved' }, 'get-mining-history': { cards: [] } });
  assert.equal(await supportsAsbCaptureMedia({ extensionId: ID }), true);
  assert.deepEqual(current.methods, ['initialize', 'get-mining-history']);
});

function installChrome(responses) {
  const methods = [];
  const requests = [];
  let disconnected = false;
  const messageListeners = new Set();
  const disconnectListeners = new Set();
  globalThis.chrome = {
    runtime: {
      connect(id, options) {
        assert.equal(id, ID);
        assert.equal(options.name, 'asbplayer-external-v1');
        return {
          onMessage: { addListener: (fn) => messageListeners.add(fn), removeListener: (fn) => messageListeners.delete(fn) },
          onDisconnect: { addListener: (fn) => disconnectListeners.add(fn), removeListener: (fn) => disconnectListeners.delete(fn) },
          postMessage(request) {
            methods.push(request.method);
            requests.push(request);
            const result = Object.hasOwn(responses, request.method)
              ? (typeof responses[request.method] === 'function'
                ? responses[request.method](request) : responses[request.method])
              : request.method === 'get-mining-history' ? new Error('Method not found') : responses[request.method];
            const response = result instanceof Error
              ? { jsonrpc: '2.0', id: request.id, error: { message: result.message } }
              : { jsonrpc: '2.0', id: request.id, result };
            queueMicrotask(() => [...messageListeners].forEach((listener) => listener(response)));
          },
          disconnect() { disconnected = true; [...disconnectListeners].forEach((listener) => listener()); },
        };
      },
    },
    tabs: { async query() { return [{ url: 'https://web.stremio.com/' }]; } },
  };
  return { methods, requests, disconnected: () => disconnected };
}

test('checks ASBPlayer streaming media and cues without importing subtitle files', async () => {
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': { media: [{ id: 'media-1', type: 'streaming', title: 'Episode 1', active: true, loadedSubtitles: [{ trackNumber: 0, fileName: 'Stremio track' }] }] },
    'get-subtitles': { subtitles: [{ text: 'こんにちは', start: 1000, end: 2000, track: 0 }] },
  });
  const result = await checkStremioInAsb({ extensionId: ID });
  assert.deepEqual(mock.methods, ['initialize', 'get-bound-media', 'get-subtitles']);
  assert.equal(result.title, 'Episode 1');
  assert.equal(result.cueCount, 1);
  assert.equal(result.trackCount, 1);
  assert.equal(result.hasCues, true);
  assert.equal(mock.disconnected(), true);
});

test('loads the manually selected subtitle into the active streaming media and verifies cues', async () => {
  let loaded = false;
  const media = { id: 'media-1', type: 'streaming', title: 'Sintel', active: true, loadedSubtitles: [] };
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': () => ({ media: [loaded ? { ...media, loadedSubtitles: [{ fileName: 'stremio-en.srt', trackNumber: 2 }] } : media] }),
    'load-subtitles': () => { loaded = true; return {}; },
    'get-subtitles': (request) => request.params.trackNumbers?.[0] === 2
      ? { subtitles: [{ text: 'Scales!', start: 1000, end: 1800, track: 2 }] }
      : { subtitles: [{ text: 'stale French cue', start: 1000, end: 1800, track: 0 }] },
  });
  const result = await loadSubtitleIntoAsb({ extensionId: ID,
    file: { name: 'stremio-en.srt', base64: 'MQ==' } });
  assert.deepEqual(mock.methods, ['initialize', 'get-bound-media', 'load-subtitles', 'get-bound-media', 'get-subtitles', 'get-mining-history']);
  assert.deepEqual(mock.requests.find((request) => request.method === 'get-subtitles').params.trackNumbers, [2]);
  assert.equal(result.title, 'Sintel');
  assert.equal(result.hasCues, true);
  assert.equal(result.cueCount, 1);
  assert.equal(result.captureMediaSupported, false);
  assert.equal(mock.disconnected(), true);
});

test('loads target and secondary cues on the active Stremio stream', async () => {
  let loaded = false;
  const media = { id: 'bili-media', type: 'streaming', title: 'Sintel · Stremio', active: true, loadedSubtitles: [] };
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': () => ({ media: [loaded ? { ...media, loadedSubtitles: [
      { fileName: 'stremio-target-fr.ass', trackNumber: 2 },
      { fileName: 'stremio-secondary-en.srt', trackNumber: 3 },
    ] } : media] }),
    'load-subtitles': (request) => { loaded = true; assert.equal(request.params.files.length, 2); return {}; },
    'get-subtitles': (request) => request.params.trackNumbers?.join(',') === '2,3'
      ? { subtitles: [
        { text: 'Bonjour', start: 1000, end: 2000, track: 2 },
        { text: 'Hello', start: 1000, end: 2000, track: 3 },
      ] }
      : { subtitles: [] },
  });
  const result = await loadSubtitlesIntoAsb({ extensionId: ID, files: [
    { name: 'stremio-target-fr.ass', base64: 'YQ==' },
    { name: 'stremio-secondary-en.srt', base64: 'Yg==' },
  ] });
  assert.deepEqual(mock.methods, ['initialize', 'get-bound-media', 'load-subtitles', 'get-bound-media', 'get-subtitles', 'get-mining-history']);
  assert.equal(mock.requests.find((request) => request.method === 'get-subtitles').params.trackNumbers.join(','), '2,3');
  assert.equal(result.trackCount, 2);
  assert.equal(result.hasCues, true);
  assert.deepEqual(result.trackNumbers, [2, 3]);
  assert.deepEqual(result.cues.map((cue) => cue.track), [2, 3]);
  assert.equal(result.captureMediaSupported, false);
});

test('detects whether ASBPlayer can return captured media', async () => {
  let loaded = false;
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': () => ({ media: [{ id: 'media-1', type: 'streaming', title: 'Sintel', active: true,
      loadedSubtitles: loaded ? [{ fileName: 'target.srt', trackNumber: 1 }] : [] }] }),
    'load-subtitles': () => { loaded = true; return {}; },
    'get-subtitles': { subtitles: [{ text: 'Bonjour', start: 1000, end: 2000, track: 1 }] },
    'get-mining-history': { cards: [] },
  });
  const result = await loadSubtitleIntoAsb({ extensionId: ID,
    file: { name: 'target.srt', base64: 'MQ==' } });
  assert.equal(result.captureMediaSupported, true);
  assert.equal(mock.methods.at(-1), 'get-mining-history');
});

test('reuses the same loaded tracks instead of duplicating them on the next extension click', async () => {
  const media = { id: 'stremio-media', type: 'streaming', title: 'Sintel', active: true,
    loadedSubtitles: [
      { fileName: 'stremio-target-fr-ab12.ass', trackNumber: 4 },
      { fileName: 'stremio-secondary-en-cd34.srt', trackNumber: 5 },
    ] };
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': { media: [media] },
    'get-subtitles': { subtitles: [
      { text: 'Bonjour', start: 1000, end: 2000, track: 4 },
      { text: 'Hello', start: 1000, end: 2000, track: 5 },
    ] },
  });
  const result = await loadSubtitlesIntoAsb({ extensionId: ID, files: [
    { name: 'stremio-target-fr-ab12.ass', base64: 'YQ==' },
    { name: 'stremio-secondary-en-cd34.srt', base64: 'Yg==' },
  ] });
  assert.equal(result.hasCues, true);
  assert.equal(result.alreadyLoaded, true);
  assert.equal(result.captureMediaSupported, false);
  assert.equal(mock.methods.includes('load-subtitles'), false);
  assert.deepEqual(mock.methods, ['initialize', 'get-bound-media', 'get-bound-media', 'get-subtitles', 'get-mining-history']);
});

test('resends both selected tracks if ASBPlayer is missing either one', async () => {
  let loaded = false;
  const files = [
    { name: 'stremio-target-fr-ab12.ass', base64: 'YQ==' },
    { name: 'stremio-secondary-en-cd34.srt', base64: 'Yg==' },
  ];
  const media = { id: 'stremio-media', type: 'streaming', active: true, loadedSubtitles: [
    { fileName: files[0].name, trackNumber: 4 },
  ] };
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': () => ({ media: [loaded ? { ...media, loadedSubtitles: [
      { fileName: files[0].name, trackNumber: 4 }, { fileName: files[1].name, trackNumber: 5 },
    ] } : media] }),
    'load-subtitles': (request) => { loaded = true; assert.equal(request.params.files.length, 2); return {}; },
    'get-subtitles': { subtitles: [
      { text: 'Bonjour', start: 1000, end: 2000, track: 4 },
      { text: 'Hello', start: 1000, end: 2000, track: 5 },
    ] },
  });
  const result = await loadSubtitlesIntoAsb({ extensionId: ID, files });
  assert.equal(result.hasCues, true);
  assert.deepEqual(mock.requests.find((request) => request.method === 'load-subtitles')
    .params.files.map((file) => file.name), files.map((file) => file.name));
});

test('mines the ASBPlayer active target cue without reading or seeking Stremio time', async () => {
  const media = { id: 'stremio-media', type: 'streaming', title: 'Sintel', active: true,
    loadedSubtitles: [
      { fileName: 'stremio-target-fr.ass', trackNumber: 4 },
      { fileName: 'stremio-secondary-en.srt', trackNumber: 5 },
    ] };
  let capturedId;
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': { media: [media] },
    'mine-subtitle': (request) => {
      assert.equal(request.params.postMineAction, 0);
      assert.equal(request.params.mediaId, 'stremio-media');
      assert.equal(request.params.noteId, undefined);
      assert.deepEqual(request.params.forceCapture, ['audio', 'image']);
      capturedId = request.params.asbplayerCardId;
      assert.match(capturedId, /^[0-9a-f-]{36}$/);
      return { published: true };
    },
    'get-mining-history': (request) => {
      assert.deepEqual(request.params, { limit: 10 });
      return { cards: [{ id: capturedId, subtitle: { text: 'Bonjour.', start: 5000, track: 4 },
        audio: { base64: 'YXVkaW8=' }, image: { base64: 'aW1hZ2U=' } }] };
    },
  });
  const result = await captureCurrentCueMedia({ extensionId: ID });
  assert.equal(result.published, true);
  assert.equal(result.historyAvailable, true);
  assert.equal(result.audioCaptured, true);
  assert.equal(result.imageCaptured, true);
  assert.equal(result.cueText, 'Bonjour.');
  assert.equal(result.trackNumber, 4);
  assert.equal(result.targetTrackNumber, 4);
  assert.deepEqual(result.media, {
    audio: { base64: 'YXVkaW8=', extension: 'mp3' },
    image: { base64: 'aW1hZ2U=', extension: 'png' },
  });
  assert.equal(mock.methods.includes('get-subtitles'), false);
  assert.equal(mock.methods.includes('seek-timestamp'), false);
  assert.deepEqual(mock.methods, [
    'initialize', 'get-bound-media', 'mine-subtitle', 'get-mining-history',
  ]);
});

test('capture requires Stremio subtitles loaded into ASBPlayer', async () => {
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': { media: [{ id: 'stremio-media', type: 'streaming', active: true,
      loadedSubtitles: [] }] },
  });
  await assert.rejects(captureCurrentCueMedia({ extensionId: ID }), /Load target subtitles into ASBPlayer first/);
  assert.equal(mock.methods.includes('mine-subtitle'), false);
});

test('seeks ASBPlayer to the selected subtitle cue before asking ASBPlayer to capture', async () => {
  const media = { id: 'stremio-media', type: 'streaming', active: true,
    loadedSubtitles: [{ fileName: 'stremio-target-fr.ass', trackNumber: 4 }] };
  let capturedId;
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': { media: [media] },
    'seek-timestamp': {},
    'mine-subtitle': (request) => { capturedId = request.params.asbplayerCardId; return { published: true }; },
    'get-mining-history': () => ({ cards: [{ id: capturedId,
      audio: { base64: 'audio' }, image: { base64: 'image' } }] }),
  });
  const result = await captureCurrentCueMedia({ extensionId: ID, startMs: 12345 });
  assert.deepEqual(mock.methods.slice(0, 4), [
    'initialize', 'get-bound-media', 'seek-timestamp', 'mine-subtitle',
  ]);
  assert.deepEqual(mock.requests.find((request) => request.method === 'seek-timestamp').params,
    { mediaId: 'stremio-media', timestamp: 12.345 });
  assert.equal(result.published, true);
});

test('falls back to ASBPlayer v1.23 capture settings when forced capture is unsupported', async () => {
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': { media: [{ id: 'stremio-media', type: 'streaming', active: true,
      loadedSubtitles: [{ fileName: 'stremio-target-fr.srt', trackNumber: 0 }] }] },
    'mine-subtitle': (request) => request.params.forceCapture
      ? new Error('Invalid params: forceCapture unsupported') : { published: true },
    'get-mining-history': new Error('Method not found'),
  });
  const result = await captureCurrentCueMedia({ extensionId: ID });
  assert.equal(result.published, true);
  assert.equal(result.historyAvailable, false);
  assert.equal(result.captureVerificationSupported, false);
  const miningRequests = mock.requests.filter((request) => request.method === 'mine-subtitle');
  assert.equal(miningRequests.length, 2);
  assert.deepEqual(miningRequests[1].params, { mediaId: 'stremio-media', postMineAction: 0, fields: {} });
  assert.equal(mock.methods.includes('get-mining-history'), false);
});

test('does not report stale cues as a newly loaded subtitle track', async () => {
  const media = { id: 'media-1', type: 'streaming', title: 'Big Buck Bunny', active: true, loadedSubtitles: [] };
  const mock = installChrome({
    initialize: { state: 'approved' },
    'get-bound-media': { media: [media] },
    'load-subtitles': {},
    'get-subtitles': { subtitles: [{ text: 'old cue', start: 1000, end: 1800, track: 0 }] },
  });
  const result = await loadSubtitleIntoAsb({ extensionId: ID,
    file: { name: 'stremio-en.vtt', base64: 'V0VCVlRU' } });
  assert.equal(result.hasCues, false);
  assert.equal(result.cueCount, 0);
  assert.equal(mock.methods.filter((method) => method === 'get-subtitles').length, 0);
});

test('reports pending user approval before reading media', async () => {
  const mock = installChrome({ initialize: { state: 'pending' } });
  await assert.rejects(checkStremioInAsb({ extensionId: ID }), /Approve Stremio Addon Bridge/);
  assert.deepEqual(mock.methods, ['initialize']);
  assert.equal(mock.disconnected(), true);
});

test('rejects missing ASBPlayer stream', async () => {
  installChrome({ initialize: { state: 'approved' }, 'get-bound-media': { media: [] } });
  await assert.rejects(checkStremioInAsb({ extensionId: ID }), /does not see the active Stremio stream yet/);
});

test('rejects malformed ASBPlayer extension ID', async () => {
  await assert.rejects(checkStremioInAsb({ extensionId: 'not-an-extension-id' }), /valid ASBPlayer extension ID/);
});

test('requires Stremio Web in the active tab', async () => {
  const mock = installChrome({});
  chrome.tabs.query = async () => [{ url: 'https://www.youtube.com/watch?v=fixture' }];
  await assert.rejects(checkStremioInAsb({ extensionId: ID }), /Open the Stremio stream in the active tab/);
  assert.deepEqual(mock.methods, []);
});
