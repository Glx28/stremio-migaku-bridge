const MIGAKU_AUDIO_FORMATS = Object.freeze([
  { mimeType: 'audio/webm;codecs=opus', extension: 'webm' },
  { mimeType: 'audio/mp4;codecs=mp4a.40.2', extension: 'm4a' },
  { mimeType: 'audio/ogg;codecs=opus', extension: 'ogg' },
]);

export function chooseMigakuAudioFormat(isTypeSupported) {
  if (typeof isTypeSupported !== 'function') return null;
  return MIGAKU_AUDIO_FORMATS.find(({ mimeType }) => isTypeSupported(mimeType)) || null;
}

export function migakuAudioExtension(mimeType) {
  if (typeof mimeType !== 'string') return '';
  if (mimeType.startsWith('audio/webm')) return 'webm';
  if (mimeType.startsWith('audio/mp4')) return 'm4a';
  if (mimeType.startsWith('audio/ogg')) return 'ogg';
  return '';
}

export function migakuAudioMimeType(extension) {
  if (extension === 'webm') return 'audio/webm';
  if (extension === 'm4a') return 'audio/mp4';
  if (extension === 'ogg') return 'audio/ogg';
  return '';
}
