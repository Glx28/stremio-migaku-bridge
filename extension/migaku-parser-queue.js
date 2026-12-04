const DEFAULT_BATCH_SIZE = 4;

function validParseResult(value) {
  return Array.isArray(value);
}

function makeError(message, cause) {
  const error = new Error(message);
  if (cause !== undefined) error.cause = cause;
  return error;
}

/**
 * Parse ordered subtitle cues through Migaku's existing enhanced-token relay.
 * Requests with the same language are batched; a failed or misaligned batch
 * falls back to one-cue calls so one bad cue cannot fail its neighbors.
 * Results retain input order and shape: { request, tokens } or { request, error }.
 */
export async function parseMigakuCueBatch(requests, requestMigaku, { batchSize = DEFAULT_BATCH_SIZE } = {}) {
  if (!Array.isArray(requests)) throw new TypeError('Cue requests must be an array.');
  if (typeof requestMigaku !== 'function') throw new TypeError('A Migaku request function is required.');
  const size = Number.isInteger(batchSize) && batchSize > 0 ? batchSize : DEFAULT_BATCH_SIZE;
  const results = new Array(requests.length);
  const groups = [];

  for (let index = 0; index < requests.length; index += 1) {
    const request = requests[index];
    const language = String(request?.language || '');
    const sentence = typeof request?.sentence === 'string' ? request.sentence : '';
    if (!language || !sentence.trim()) {
      results[index] = { request, error: makeError('Cue requires a Migaku language and sentence.') };
      continue;
    }
    let group = groups.at(-1);
    if (!group || group.language !== language) {
      group = { language, entries: [] };
      groups.push(group);
    }
    group.entries.push({ request, index, sentence });
  }

  const call = (language, texts) => requestMigaku({
    lang: language,
    texts,
    config: { cnCharPref: null },
  });

  for (const group of groups) {
    for (let offset = 0; offset < group.entries.length; offset += size) {
      const chunk = group.entries.slice(offset, offset + size);
      let parsed;
      try {
        parsed = await call(group.language, chunk.map((entry) => entry.sentence));
      } catch (error) {
        parsed = null;
      }

      if (!Array.isArray(parsed) || parsed.length !== chunk.length) {
        for (const entry of chunk) {
          try {
            const individual = await call(group.language, [entry.sentence]);
            if (!Array.isArray(individual) || individual.length !== 1 || !validParseResult(individual[0])) {
              throw makeError('Migaku Core returned a misaligned subtitle parse.');
            }
            results[entry.index] = { request: entry.request, tokens: individual[0] };
          } catch (error) {
            results[entry.index] = {
              request: entry.request,
              error: makeError(error?.message || 'Migaku parser request failed.', error),
            };
          }
        }
        continue;
      }

      for (let index = 0; index < chunk.length; index += 1) {
        const entry = chunk[index];
        results[entry.index] = validParseResult(parsed[index])
          ? { request: entry.request, tokens: parsed[index] }
          : { request: entry.request, error: makeError('Migaku Core returned an invalid subtitle parse.') };
      }
    }
  }
  return results;
}
