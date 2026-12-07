export function measureAudioSignal(audioBuffer) {
  if (!audioBuffer || !Number.isInteger(audioBuffer.numberOfChannels) || audioBuffer.numberOfChannels < 1) {
    throw new Error('Captured audio could not be decoded for validation.');
  }
  let sumSquares = 0;
  let samples = 0;
  let peak = 0;
  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel += 1) {
    const values = audioBuffer.getChannelData(channel);
    for (let index = 0; index < values.length; index += 1) {
      const sample = values[index];
      sumSquares += sample * sample;
      samples += 1;
      peak = Math.max(peak, Math.abs(sample));
    }
  }
  if (!samples) throw new Error('Captured audio contains no samples.');
  return { rms: Math.sqrt(sumSquares / samples), peak };
}

export async function readAndDecodeAudioBlob(blob, decodeAudioData) {
  if (!blob?.arrayBuffer || typeof decodeAudioData !== 'function') {
    throw new TypeError('A captured audio Blob and decoder are required.');
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!bytes.length) return { bytes, decoded: null };
  // decodeAudioData may detach its input buffer. Give it a copy so the same
  // Blob read can also supply the bytes sent to Migaku.
  const decoded = await decodeAudioData(bytes.buffer.slice(0));
  return { bytes, decoded };
}

export function withTimeout(operation, timeoutMs, createError) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || typeof createError !== 'function') {
    throw new TypeError('A positive timeout and error factory are required.');
  }
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(createError()), timeoutMs);
  });
  return Promise.race([Promise.resolve(operation), timeout]).finally(() => clearTimeout(timer));
}

export function hasAudibleAudioSignal(signal) {
  return Number.isFinite(signal?.rms) && Number.isFinite(signal?.peak)
    && signal.rms > 1e-8 && signal.peak > 1e-7;
}

export function audioCodecLabel(codec) {
  const normalized = String(codec || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const labels = {
    ac3: 'AC-3', ac4: 'AC-4', eac3: 'E-AC-3', ec3: 'E-AC-3',
    dts: 'DTS', dtshd: 'DTS-HD', truehd: 'TrueHD',
    aac: 'AAC', mp3: 'MP3', opus: 'Opus', flac: 'FLAC', vorbis: 'Vorbis',
  };
  return labels[normalized] || (normalized ? normalized.toUpperCase() : 'unknown-codec');
}
