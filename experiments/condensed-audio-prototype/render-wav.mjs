/** Render an in-memory, interleaved PCM WAV from an AudioBuffer-like input. */
export function renderCondensedAudioWav(audioBuffer, pieces) {
  const { sampleRate, numberOfChannels, length } = audioBuffer || {};
  if (!Number.isInteger(sampleRate) || sampleRate <= 0
    || !Number.isInteger(numberOfChannels) || numberOfChannels <= 0
    || !Number.isInteger(length) || length <= 0
    || typeof audioBuffer.getChannelData !== 'function') {
    throw new TypeError('A decoded AudioBuffer is required.');
  }
  if (!Array.isArray(pieces) || !pieces.length) throw new TypeError('At least one audio interval is required.');

  const intervals = pieces.map(({ startMs, endMs }) => {
    if (![startMs, endMs].every(Number.isFinite) || startMs < 0 || endMs <= startMs) {
      throw new RangeError('Condensed audio intervals must have valid positive timing.');
    }
    const startFrame = Math.min(length, Math.floor(startMs * sampleRate / 1000));
    const endFrame = Math.min(length, Math.ceil(endMs * sampleRate / 1000));
    if (endFrame <= startFrame) throw new RangeError('An audio interval falls outside the decoded source.');
    return { startFrame, endFrame };
  });
  const frames = intervals.reduce((sum, interval) => sum + interval.endFrame - interval.startFrame, 0);
  const bytesPerSample = 2;
  const dataBytes = frames * numberOfChannels * bytesPerSample;
  if (dataBytes > 0xffffffff - 36) throw new RangeError('Condensed audio exceeds the WAV size limit.');

  const output = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(output);
  const writeAscii = (offset, value) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numberOfChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numberOfChannels * bytesPerSample, true);
  view.setUint16(32, numberOfChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  const channels = Array.from({ length: numberOfChannels }, (_, channel) => audioBuffer.getChannelData(channel));
  let outputFrame = 0;
  for (const { startFrame, endFrame } of intervals) {
    for (let frame = startFrame; frame < endFrame; frame += 1, outputFrame += 1) {
      for (let channel = 0; channel < numberOfChannels; channel += 1) {
        const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
        const pcm = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
        view.setInt16(44 + (outputFrame * numberOfChannels + channel) * bytesPerSample, pcm, true);
      }
    }
  }
  return new Blob([output], { type: 'audio/wav' });
}
