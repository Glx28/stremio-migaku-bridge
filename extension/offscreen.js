import { audioCodecLabel, hasAudibleAudioSignal, measureAudioSignal } from './media-validation.js';
import { isReusableTabAudioCapture } from './capture-state.js';
import { cueAudioWindow, MAX_CUE_AUDIO_MS } from './cue-audio-window.js';

let tabStream;
let audioContext;
let cueRecording;
let tabCaptureTabId = null;
// Captured bytes are consumed only after stop. A 1s timeslice avoids hundreds
// of tiny Blobs/events for padded cues without delaying the final stop flush.
const CUE_AUDIO_CHUNK_INTERVAL_MS = 1_000;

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
  if (cueRecording?.recorder.state === 'recording') throw captureError('A cue recording is still active.', 'TAB_AUDIO_BUSY');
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
  if (cueRecording?.recorder.state === 'recording') throw captureError('Another cue capture is already running.', 'TAB_AUDIO_BUSY');
  if (audioContext?.state !== 'running') await audioContext?.resume();
  if (audioContext?.state !== 'running') {
    throw captureError('Chrome suspended Stremio audio capture. Start learning again from the extension.', 'TAB_AUDIO_CONTEXT_SUSPENDED');
  }
  const audioOnly = new MediaStream(tabStream.getAudioTracks());
  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
    .find((candidate) => MediaRecorder.isTypeSupported(candidate));
  if (!mimeType) throw new Error('This Chrome build has no supported Opus audio recorder.');
  const recording = { requestId, chunks: [], recorder: new MediaRecorder(audioOnly, { mimeType }) };
  cueRecording = recording;
  recording.recorder.addEventListener('dataavailable', (event) => {
    if (event.data?.size) recording.chunks.push(event.data);
  });
  try { recording.recorder.start(CUE_AUDIO_CHUNK_INTERVAL_MS); }
  catch (error) {
    if (cueRecording === recording) cueRecording = undefined;
    throw error;
  }
  return { ok: true, mimeType };
}

function stopCueAudio(requestId) {
  const recording = cueRecording;
  if (!recording || requestId !== recording.requestId || recording.recorder.state !== 'recording') {
    throw new Error('No matching cue recording is active.');
  }
  return new Promise((resolve, reject) => {
    const { recorder } = recording;
    let settled = false;
    const clearRecording = () => {
      if (cueRecording === recording) cueRecording = undefined;
    };
    recorder.addEventListener('stop', async () => {
      if (settled) return;
      settled = true;
      try {
        const blob = new Blob(recording.chunks, { type: recorder.mimeType });
        const audioBuffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(audioBuffer);
        recording.chunks = [];
        if (!bytes.length) throw captureError('The captured audio was empty.', 'AUDIO_EMPTY');
        let decoded;
        // decodeAudioData may detach its input. Give it a copy so the original
        // buffer remains available for base64 encoding without reading the Blob again.
        try { decoded = await audioContext.decodeAudioData(audioBuffer.slice(0)); }
        catch { throw captureError('Captured audio could not be decoded for validation.', 'AUDIO_DECODE_FAILED'); }
        const signal = measureAudioSignal(decoded);
        if (!hasAudibleAudioSignal(signal)) {
          throw captureError('The active video tab has no audible audio for the selected sentence.', 'AUDIO_NO_AUDIBLE_SIGNAL');
        }
        resolve({
          ok: true,
          base64: toBase64(bytes),
          mimeType: recorder.mimeType || 'audio/webm',
          extension: recorder.mimeType.toLowerCase().startsWith('audio/ogg') ? 'ogg' : 'webm',
          signal,
          durationMs: decoded.duration * 1000,
        });
      } catch (error) { reject(error); }
      finally { clearRecording(); }
    }, { once: true });
    recorder.addEventListener('error', (event) => {
      if (settled) return;
      settled = true;
      recording.chunks = [];
      clearRecording();
      reject(captureError(event.error?.message || 'Audio recording failed.', 'AUDIO_RECORDING_FAILED'));
    }, { once: true });
    try { recorder.stop(); }
    catch (error) {
      if (!settled) {
        settled = true;
        recording.chunks = [];
        clearRecording();
        reject(captureError(error?.message || 'Audio recording failed.', 'AUDIO_RECORDING_FAILED'));
      }
    }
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

async function extractSourceCueMedia({ url, startMs, endMs }) {
  globalThis[Symbol.for('mediabunny:workerUrl')] = chrome.runtime.getURL(
    'vendor/mediabunny-1.66.5.worker.js',
  );
  const {
    ALL_FORMATS, AudioSampleSink, AudioSampleSource, BufferTarget, Input,
    Output, Quality, UrlSource, VideoSampleSink, WebMOutputFormat,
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
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start
      || end - start > MAX_CUE_AUDIO_MS / 1000) {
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
    const [audioDecodable, videoDecodable, metadataDuration] = await Promise.all([
      audioTrack.canDecode(), videoTrack.canDecode(),
      audioTrack.getDurationFromMetadata({ skipLiveWait: true }).catch(() => null),
    ]);
    const mediaDurationMs = Number.isFinite(metadataDuration) && metadataDuration > 0
      ? metadataDuration * 1000 : null;
    let audioWindow;
    try { audioWindow = cueAudioWindow(startMs, endMs, mediaDurationMs); }
    catch (error) { throw cueCaptureError(error.message); }
    if (!audioDecodable || !videoDecodable) {
      if (!audioDecodable) {
        throw cueCaptureError(`Chrome cannot decode this stream's ${audioCodecLabel(audioTrack.codec)} audio track.`);
      }
      throw cueCaptureError('This browser cannot decode the selected Stremio video for cue capture.');
    }

    const frameTime = Math.min(start + Math.min(0.25, (end - start) / 2), end - 0.01);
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

    const audioSource = new AudioSampleSource({ codec: 'opus', quality: new Quality('medium') });
    const target = new BufferTarget();
    output = new Output({ format: new WebMOutputFormat(), target });
    output.addAudioTrack(audioSource);
    await output.start();
    const audioSink = new AudioSampleSink(audioTrack);
    let outputTimestamp = 0;
    let sumSquares = 0;
    let sampleCount = 0;
    let peak = 0;
    for await (const sample of audioSink.samples(audioWindow.startMs / 1000, audioWindow.endMs / 1000)) {
      try {
        const firstFrame = Math.max(0, Math.ceil((audioWindow.startMs / 1000 - sample.timestamp) * sample.sampleRate));
        const lastFrame = Math.min(sample.numberOfFrames, Math.ceil((audioWindow.endMs / 1000 - sample.timestamp) * sample.sampleRate));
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
    const cueDurationMs = endMs - startMs;
    const durationToleranceMs = Math.min(50, cueDurationMs * 0.02);
    if (outputTimestamp * 1000 + durationToleranceMs < cueDurationMs) {
      throw cueCaptureError('The selected Stremio audio source ended before the full subtitle sentence.');
    }
    if (!hasAudibleAudioSignal(signal) || outputTimestamp < 0.1 || !target.buffer?.byteLength) {
      throw cueCaptureError('The selected Stremio cue did not contain audible audio.');
    }
    const audioBytes = new Uint8Array(target.buffer);
    const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());
    return {
      ok: true,
      audio: { base64: toBase64(audioBytes), extension: 'webm', mimeType: 'audio/webm', signal, duration: outputTimestamp },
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
