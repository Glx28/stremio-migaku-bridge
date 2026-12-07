import { audioCodecLabel, hasAudibleAudioSignal, measureAudioSignal, readAndDecodeAudioBlob, withTimeout } from './media-validation.js';
import { isReusableTabAudioCapture } from './capture-state.js';
import { chooseMigakuAudioFormat, migakuAudioExtension } from './migaku-audio-format.js';

let tabStream;
let audioContext;
let audioRecorder;
let audioRecorderError = '';
let audioChunks = [];
let cueRequestId = '';
let tabCaptureTabId = null;

function captureError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function toBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

async function stopTabCapture() {
  if (audioRecorder?.state === 'recording') throw captureError('A cue recording is still active.', 'TAB_AUDIO_BUSY');
  tabStream?.getTracks().forEach((track) => track.stop());
  tabStream = undefined;
  tabCaptureTabId = null;
  if (audioContext && audioContext.state !== 'closed') await audioContext.close().catch(() => {});
  audioContext = undefined;
}

function getTabCaptureStatus(tabId) {
  const audioTrack = tabStream?.getAudioTracks().find((track) => track.readyState === 'live');
  return {
    running: isReusableTabAudioCapture({
      requestedTabId: tabId,
      capturedTabId: tabCaptureTabId,
      audioTrackReadyState: audioTrack?.readyState,
      audioContextState: audioContext?.state,
    }),
    capturedTabId: tabCaptureTabId,
    audioTrackReadyState: audioTrack?.readyState || 'missing',
    audioContextState: audioContext?.state || 'missing',
  };
}

async function startTabCapture(streamId, tabId) {
  if (getTabCaptureStatus(tabId).running) return { ok: true, tabId };
  await stopTabCapture();
  let nextStream;
  let nextAudioContext;
  try {
    nextStream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });
    const audioTrack = nextStream.getAudioTracks().find((track) => track.readyState === 'live');
    if (!audioTrack) throw captureError('Chrome did not provide a live Stremio audio track.', 'TAB_AUDIO_TRACK_MISSING');
    nextAudioContext = new AudioContext();
    nextAudioContext.createMediaStreamSource(nextStream).connect(nextAudioContext.destination);
    if (nextAudioContext.state !== 'running') await nextAudioContext.resume();
    if (nextAudioContext.state !== 'running') {
      throw captureError('Chrome suspended Stremio audio capture. Start learning again from the extension.', 'TAB_AUDIO_CONTEXT_SUSPENDED');
    }
    tabStream = nextStream;
    audioContext = nextAudioContext;
    tabCaptureTabId = tabId;
    return { ok: true, tabId };
  } catch (error) {
    nextStream?.getTracks().forEach((track) => track.stop());
    if (nextAudioContext && nextAudioContext.state !== 'closed') await nextAudioContext.close().catch(() => {});
    throw error;
  }
}

async function startCueAudio(requestId) {
  if (!tabStream?.getAudioTracks().some((track) => track.readyState === 'live')) {
    throw captureError('Start learning to enable Stremio audio capture first.', 'TAB_AUDIO_TRACK_MISSING');
  }
  if (audioRecorder?.state === 'recording') throw captureError('Another cue capture is already running.', 'TAB_AUDIO_BUSY');
  if (audioContext?.state !== 'running') await audioContext?.resume();
  if (audioContext?.state !== 'running') {
    throw captureError('Chrome suspended Stremio audio capture. Start learning again from the extension.', 'TAB_AUDIO_CONTEXT_SUSPENDED');
  }
  const audioOnly = new MediaStream(tabStream.getAudioTracks());
  const format = chooseMigakuAudioFormat((candidate) => MediaRecorder.isTypeSupported(candidate));
  if (!format) throw new Error('This Chrome build cannot record sentence audio in a Migaku-compatible format.');
  audioChunks = [];
  cueRequestId = requestId;
  audioRecorderError = '';
  audioRecorder = new MediaRecorder(audioOnly, { mimeType: format.mimeType });
  audioRecorder.addEventListener('error', (event) => {
    audioRecorderError = String(event.error?.message || 'The browser encoder failed.').slice(0, 240);
  }, { once: true });
  audioRecorder.addEventListener('dataavailable', (event) => {
    if (event.data?.size) audioChunks.push(event.data);
  });
  audioRecorder.start(100);
  return { ok: true, ...format };
}

function stopCueAudio(requestId) {
  if (requestId !== cueRequestId || audioRecorder?.state !== 'recording') {
    const recorderFailure = requestId === cueRequestId ? audioRecorderError : '';
    const error = recorderFailure
      ? captureError(`Stremio sentence audio recorder failed: ${recorderFailure}`, 'TAB_AUDIO_RECORDING_FAILED')
      : captureError('No matching cue recording is active.', 'TAB_AUDIO_RECORDING_MISMATCH');
    if (requestId === cueRequestId && audioRecorder?.state !== 'recording') {
      audioChunks = [];
      audioRecorder = undefined;
      cueRequestId = '';
    }
    throw error;
  }
  const stop = new Promise((resolve, reject) => {
    const recorder = audioRecorder;
    recorder.addEventListener('stop', async () => {
      try {
        if (requestId !== cueRequestId || audioRecorder !== recorder) {
          throw captureError('This sentence recording was superseded.', 'TAB_AUDIO_STOP_SUPERSEDED');
        }
        const blob = new Blob(audioChunks, { type: recorder.mimeType });
        let bytes;
        let decoded;
        try {
          ({ bytes, decoded } = await readAndDecodeAudioBlob(blob,
            (buffer) => audioContext.decodeAudioData(buffer)));
        } catch {
          throw captureError('Captured audio could not be decoded for validation.', 'AUDIO_DECODE_FAILED');
        }
        audioChunks = [];
        audioRecorder = undefined;
        cueRequestId = '';
        audioRecorderError = '';
        if (!bytes.length) throw captureError('The captured audio was empty.', 'AUDIO_EMPTY');
        const signal = measureAudioSignal(decoded);
        if (!hasAudibleAudioSignal(signal)) {
          throw captureError('This Stremio stream has no audible audio for the selected sentence.', 'AUDIO_NO_AUDIBLE_SIGNAL');
        }
        const mimeType = recorder.mimeType;
        const extension = migakuAudioExtension(mimeType);
        if (!extension) throw captureError('Captured audio uses a format Migaku cannot store as sentence audio.', 'AUDIO_FORMAT_UNSUPPORTED');
        resolve({ ok: true, base64: toBase64(bytes), extension, mimeType, signal });
      } catch (error) { reject(error); }
    }, { once: true });
    recorder.addEventListener('error', (event) => reject(captureError(event.error?.message || 'Audio recording failed.', 'AUDIO_RECORDING_FAILED')), { once: true });
    recorder.stop();
  });
  return withTimeout(stop, 30_000, () => {
    if (requestId === cueRequestId && audioRecorder) {
      audioChunks = [];
      audioRecorder = undefined;
      cueRequestId = '';
      audioRecorderError = '';
    }
    return captureError('Stremio audio recorder did not finish in time.', 'TAB_AUDIO_STOP_TIMEOUT');
  });
}

async function cropScreenshot(screenshot, rect) {
  if (typeof screenshot !== 'string' || !screenshot.startsWith('data:image/png;base64,')) {
    throw new Error('Chrome did not return a PNG screenshot.');
  }
  const fields = ['left', 'top', 'width', 'height', 'devicePixelRatio'];
  if (!rect || fields.some((field) => !Number.isFinite(rect[field])) || rect.width <= 0 || rect.height <= 0) {
    throw new Error('The Stremio video frame has invalid dimensions.');
  }
  const source = await createImageBitmap(await (await fetch(screenshot)).blob());
  const scaleX = source.width / (rect.viewportWidth * rect.devicePixelRatio);
  const scaleY = source.height / (rect.viewportHeight * rect.devicePixelRatio);
  const scale = Math.min(scaleX, scaleY);
  const sx = Math.max(0, Math.round(rect.left * rect.devicePixelRatio * scale));
  const sy = Math.max(0, Math.round(rect.top * rect.devicePixelRatio * scale));
  const width = Math.min(source.width - sx, Math.round(rect.width * rect.devicePixelRatio * scale));
  const height = Math.min(source.height - sy, Math.round(rect.height * rect.devicePixelRatio * scale));
  if (width < 2 || height < 2) throw new Error('The Stremio video is not visible in the screenshot.');
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  context.drawImage(source, sx, sy, width, height, 0, 0, width, height);
  source.close();
  const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  return { ok: true, base64: toBase64(png), width, height };
}

function cueCaptureError(message) {
  const error = new Error(message);
  error.name = 'CueCaptureError';
  return error;
}

async function extractSourceCueMedia({ url, startMs, endMs, frameMs = startMs }) {
  globalThis[Symbol.for('mediabunny:workerUrl')] = chrome.runtime.getURL(
    'vendor/mediabunny-1.66.5.worker.js',
  );
  const {
    ALL_FORMATS, AudioSampleSink, AudioSampleSource, BufferTarget, Input,
    Mp4OutputFormat, Output, Quality, UrlSource, VideoSampleSink,
  } = await import('./vendor/mediabunny-1.66.5.min.mjs');
  let input;
  let output;
  try {
    const sourceUrl = new URL(url);
    if (!['http:', 'https:'].includes(sourceUrl.protocol) || sourceUrl.username || sourceUrl.password) {
      throw cueCaptureError('This stream does not expose a supported direct media URL for cue capture.');
    }
    const start = startMs / 1000;
    const end = endMs / 1000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(frameMs)
      || start < 0 || end <= start || end - start > 90 || frameMs < startMs || frameMs >= endMs) {
      throw cueCaptureError('The selected subtitle cue has invalid timing.');
    }
    input = new Input({
      source: new UrlSource(sourceUrl.href, {
        maxCacheSize: 32 * 1024 * 1024,
        parallelism: 2,
        getRetryDelay: () => null,
        requestInit: { credentials: 'include' },
      }),
      formats: ALL_FORMATS,
    });
    const [audioTrack, videoTrack] = await Promise.all([
      input.getPrimaryAudioTrack(), input.getPrimaryVideoTrack(),
    ]);
    if (!audioTrack || !videoTrack) {
      throw cueCaptureError('The selected Stremio stream has no decodable audio and video tracks.');
    }
    const [audioDecodable, videoDecodable] = await Promise.all([
      audioTrack.canDecode(), videoTrack.canDecode(),
    ]);
    if (!audioDecodable || !videoDecodable) {
      if (!audioDecodable) {
        throw cueCaptureError(`Chrome cannot decode this stream's ${audioCodecLabel(audioTrack.codec)} audio track.`);
      }
      throw cueCaptureError('This browser cannot decode the selected Stremio video for cue capture.');
    }

    const frameTime = Math.min(frameMs / 1000 + 0.25, end - 0.01);
    const frame = await new VideoSampleSink(videoTrack).getSample(frameTime);
    if (!frame) throw cueCaptureError('The selected Stremio cue has no screenshot frame.');
    const scale = Math.min(1, 1920 / Math.max(frame.displayWidth, frame.displayHeight));
    const imageWidth = Math.max(2, Math.round(frame.displayWidth * scale));
    const imageHeight = Math.max(2, Math.round(frame.displayHeight * scale));
    const canvas = new OffscreenCanvas(imageWidth, imageHeight);
    const context = canvas.getContext('2d');
    if (!context) throw cueCaptureError('This browser cannot create the cue screenshot.');
    frame.draw(context, 0, 0, imageWidth, imageHeight);
    frame.close();
    const imageBlob = await canvas.convertToBlob({ type: 'image/png' });
    if (!imageBlob.size) throw cueCaptureError('The selected Stremio cue produced an empty screenshot.');

    const audioSource = new AudioSampleSource({ codec: 'aac', quality: new Quality('medium') });
    const target = new BufferTarget();
    output = new Output({ format: new Mp4OutputFormat(), target });
    output.addAudioTrack(audioSource);
    await output.start();
    const audioSink = new AudioSampleSink(audioTrack);
    let outputTimestamp = 0;
    let sumSquares = 0;
    let sampleCount = 0;
    let peak = 0;
    for await (const sample of audioSink.samples(start, end)) {
      try {
        const firstFrame = Math.max(0, Math.ceil((start - sample.timestamp) * sample.sampleRate));
        const lastFrame = Math.min(sample.numberOfFrames, Math.ceil((end - sample.timestamp) * sample.sampleRate));
        if (lastFrame <= firstFrame) continue;
        const clip = sample.trim(firstFrame, lastFrame);
        try {
          const decoded = clip.toAudioBuffer();
          const signal = measureAudioSignal(decoded);
          const frames = clip.numberOfFrames;
          const channelSamples = frames * decoded.numberOfChannels;
          sumSquares += signal.rms * signal.rms * channelSamples;
          sampleCount += channelSamples;
          peak = Math.max(peak, signal.peak);
          clip.setTimestamp(outputTimestamp);
          outputTimestamp += clip.duration;
          await audioSource.add(clip);
        } finally { clip.close(); }
      } finally { sample.close(); }
    }
    await audioSource.close();
    await output.finalize();
    const signal = { rms: sampleCount ? Math.sqrt(sumSquares / sampleCount) : 0, peak };
    if (!hasAudibleAudioSignal(signal) || outputTimestamp < 0.1 || !target.buffer?.byteLength) {
      throw cueCaptureError('The selected Stremio cue did not contain audible audio.');
    }
    const audioBytes = new Uint8Array(target.buffer);
    const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());
    return {
      ok: true,
      audio: { base64: toBase64(audioBytes), extension: 'm4a', mimeType: 'audio/mp4', signal, duration: outputTimestamp },
      image: { base64: toBase64(imageBytes), width: imageWidth, height: imageHeight },
    };
  } catch (error) {
    if (error?.name === 'CueCaptureError') throw error;
    const detail = String(error?.message || '').replace(/https?:\/\/\S+/g, '[media-url]').slice(0, 160);
    console.error('Stremio source cue extraction failed', {
      name: error?.name || 'Error',
      message: detail,
    });
    throw cueCaptureError(`Could not read or decode the selected Stremio stream in this browser${detail ? `: ${detail}` : '.'}`);
  } finally {
    if (output?.state === 'started') await output.cancel().catch(() => {});
    await input?.dispose?.();
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return false;
  const run = async () => {
    if (message.type === 'offscreen-start-tab-capture') return startTabCapture(message.streamId, message.tabId);
    if (message.type === 'offscreen-tab-capture-status') return getTabCaptureStatus(message.tabId);
    if (message.type === 'offscreen-start-cue-audio') return startCueAudio(message.requestId);
    if (message.type === 'offscreen-stop-cue-audio') return stopCueAudio(message.requestId);
    if (message.type === 'offscreen-crop-screenshot') return cropScreenshot(message.screenshot, message.rect);
    if (message.type === 'offscreen-extract-source-cue') return extractSourceCueMedia(message);
    return { ok: false, error: 'Unknown offscreen capture command.' };
  };
  void Promise.resolve().then(run)
    .then((result) => sendResponse(result || { ok: true }))
    .catch((error) => sendResponse({ ok: false, error: error.message || 'Offscreen capture failed.', code: error.code || '' }));
  return true;
});
