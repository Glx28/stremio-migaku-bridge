/**
 * Test-only adapter contract for a future Migaku-owned generation handoff.
 * The current Migaku extension does not expose this sender to Bridge.
 */
export async function requestMigakuChineseSrt({ audioBlob, sender, createObjectURL, revokeObjectURL }) {
  if (!(audioBlob instanceof Blob) || audioBlob.size === 0) {
    throw new TypeError('A non-empty captured audio Blob is required.');
  }
  if (typeof sender !== 'function') throw new TypeError('An authorized Migaku sender is required.');
  if (typeof createObjectURL !== 'function' || typeof revokeObjectURL !== 'function') {
    throw new TypeError('Blob URL functions are required.');
  }
  const blobUrl = createObjectURL(audioBlob);
  try {
    const result = await sender({ operation: 'generate-subtitles', blobUrl, language: 'zh' });
    if (typeof result !== 'string' || !result.trim()) {
      throw new Error('Migaku returned no generated Chinese subtitles.');
    }
    return result;
  } finally {
    revokeObjectURL(blobUrl);
  }
}
