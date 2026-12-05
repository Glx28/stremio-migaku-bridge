import test from 'node:test';
import assert from 'node:assert/strict';

class FakeMediaRecorder {
  static instances = [];
  static supportedTypes = new Set(['audio/webm;codecs=opus']);

  static isTypeSupported(type) { return this.supportedTypes.has(type); }

  constructor(_stream, { mimeType } = {}) {
    this.mimeType = mimeType || 'audio/webm;codecs=opus';
    this.state = 'inactive';
    this.listeners = new Map();
    FakeMediaRecorder.instances.push(this);
  }

  addEventListener(type, listener, options = {}) {
    const listeners = this.listeners.get(type) || [];
    listeners.push({ listener, once: Boolean(options.once) });
    this.listeners.set(type, listeners);
  }

  dispatch(type, event = {}) {
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(type, listeners.filter(({ once }) => !once));
    for (const { listener } of listeners) listener(event);
  }

  start(timesliceMs) { this.timesliceMs = timesliceMs; this.state = 'recording'; }

  stop() {
    this.state = 'inactive';
    if (this.failOnStop) {
      this.dispatch('error', { error: new Error('simulated recorder failure') });
      return;
    }
    this.dispatch('dataavailable', { data: this.finalChunk });
    this.dispatch('stop');
  }
}

class FakeAudioContext {
  state = 'running';

  createMediaStreamSource() { return { connect() {} }; }

  async resume() { this.state = 'running'; }

  async close() { this.state = 'closed'; }

  async decodeAudioData() {
    return {
      duration: 0.2,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array([0.01, -0.01]),
    };
  }
}

test('failed recorder chunks cannot leak into the next cue recording', async () => {
  let onMessage;
  let blobArrayBufferReads = 0;
  const originalBlobArrayBuffer = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = function (...args) {
    blobArrayBufferReads += 1;
    return originalBlobArrayBuffer.apply(this, args);
  };
  const audioTrack = { readyState: 'live', stop() {} };
  const stream = {
    getAudioTracks: () => [audioTrack],
    getTracks: () => [audioTrack],
  };
  globalThis.chrome = {
    runtime: {
      onMessage: { addListener: (listener) => { onMessage = listener; } },
      getURL: (path) => `chrome-extension://test/${path}`,
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => stream } },
  });
  globalThis.AudioContext = FakeAudioContext;
  globalThis.MediaRecorder = FakeMediaRecorder;
  globalThis.MediaStream = class { constructor(tracks) { this.tracks = tracks; } };

  try {
    await import(`../extension/offscreen.js?recorder-test=${Date.now()}`);
    const send = (message) => new Promise((resolve) => {
      onMessage({ target: 'offscreen', ...message }, {}, resolve);
    });

    assert.deepEqual(await send({
      type: 'offscreen-start-tab-capture', streamId: 'test-stream', tabId: 1,
    }), { ok: true, tabId: 1 });

    await send({ type: 'offscreen-start-cue-audio', requestId: 'failed' });
    const failedRecorder = FakeMediaRecorder.instances[0];
    assert.equal(failedRecorder.timesliceMs, 1_000, 'long captures use bounded one-second recorder chunks');
    failedRecorder.failOnStop = true;
    const failed = send({ type: 'offscreen-stop-cue-audio', requestId: 'failed' });
    const failure = await failed;
    assert.match(failure.error, /simulated recorder failure/);

    await send({ type: 'offscreen-start-cue-audio', requestId: 'next' });
    const nextRecorder = FakeMediaRecorder.instances[1];
    assert.equal(nextRecorder.timesliceMs, 1_000);
    failedRecorder.dispatch('dataavailable', { data: new Blob(['stale-failed-audio']) });
    nextRecorder.finalChunk = new Blob(['next-cue-audio']);
    const result = await send({ type: 'offscreen-stop-cue-audio', requestId: 'next' });

    assert.equal(result.ok, true);
    assert.equal(atob(result.base64), 'next-cue-audio');
    assert.equal(result.durationMs, 200);
    assert.equal(blobArrayBufferReads, 1, 'one Blob read supplies both encoding and decode validation');

    FakeMediaRecorder.supportedTypes = new Set(['audio/ogg;codecs=opus']);
    await send({ type: 'offscreen-start-cue-audio', requestId: 'ogg' });
    const oggRecorder = FakeMediaRecorder.instances[2];
    oggRecorder.finalChunk = new Blob(['ogg-cue-audio']);
    const oggResult = await send({ type: 'offscreen-stop-cue-audio', requestId: 'ogg' });
    assert.equal(oggResult.ok, true);
    assert.equal(oggResult.extension, 'ogg');
    assert.equal(atob(oggResult.base64), 'ogg-cue-audio');
    assert.equal(blobArrayBufferReads, 2, 'each captured cue reads its Blob once');
  } finally {
    Blob.prototype.arrayBuffer = originalBlobArrayBuffer;
    delete globalThis.chrome;
    delete globalThis.AudioContext;
    delete globalThis.MediaRecorder;
    delete globalThis.MediaStream;
    delete globalThis.navigator;
  }
});
