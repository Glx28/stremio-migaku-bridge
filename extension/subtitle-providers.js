const JIMAKU_API = 'https://jimaku.cc/api';
const SUBDL_API = 'https://api.subdl.com/api/v2/subtitles/search';
const MAX_SUBTITLE_BYTES = 8_000_000;
const SUPPORTED_FORMATS = new Set(['srt', 'vtt', 'ass', 'ssa']);

function cleanText(value, limit = 200) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function subtitleExtension(name, format = '') {
  const declared = cleanText(format, 10).replace(/^\./, '').toLowerCase();
  const suffix = cleanText(name, 500).match(/\.([a-z0-9]{2,4})(?:$|[?#])/i)?.[1]?.toLowerCase();
  const extension = SUPPORTED_FORMATS.has(declared) ? declared : suffix;
  return SUPPORTED_FORMATS.has(extension) ? extension : '';
}

function safeUrl(value, base, hosts) {
  let url;
  try { url = new URL(value, base); } catch { return ''; }
  return url.protocol === 'https:' && !url.username && !url.password && hosts.has(url.hostname) ? url.href : '';
}

async function parseResponse(response, provider) {
  if (!response.ok) {
    const reason = response.status === 401 || response.status === 403 ? 'rejected the API key'
      : response.status === 429 ? 'rate limit reached' : `request failed (${response.status})`;
    throw new Error(`${provider} ${reason}.`);
  }
  let data;
  try { data = await response.json(); } catch { throw new Error(`${provider} returned an unreadable response.`); }
  if (data?.status === false) throw new Error(`${provider} found no matching subtitle results.`);
  return data;
}

function makeCandidate(provider, { name, language, url, format, release = '', title = '' }) {
  const extension = subtitleExtension(name, format);
  if (!extension) return null;
  const hosts = provider === 'Jimaku' ? new Set(['jimaku.cc', 'www.jimaku.cc']) : new Set(['dl.subdl.com']);
  const downloadUrl = safeUrl(url, provider === 'Jimaku' ? `${JIMAKU_API}/` : 'https://dl.subdl.com/', hosts);
  if (!downloadUrl) return null;
  return {
    id: `${provider.toLowerCase()}:${downloadUrl}`,
    provider,
    name: cleanText(name || `subtitle.${extension}`, 180),
    language: cleanText(language || (provider === 'Jimaku' ? 'ja' : 'und'), 24),
    extension,
    release: cleanText(release, 180),
    title: cleanText(title, 180),
    url: downloadUrl,
  };
}

export function subtitleCandidatePermissionOrigin(candidate) {
  const provider = candidate?.provider;
  const hosts = provider === 'Jimaku' ? new Set(['jimaku.cc', 'www.jimaku.cc'])
    : provider === 'SubDL' ? new Set(['dl.subdl.com']) : new Set();
  const url = safeUrl(candidate?.url, provider === 'Jimaku' ? `${JIMAKU_API}/` : 'https://dl.subdl.com/', hosts);
  if (!url) throw new Error('Subtitle provider download URL is not allowed.');
  return `${new URL(url).origin}/*`;
}

function requestedNumber(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function subdlEpisodeMatches(file, subtitle, season, episode) {
  const requestedSeason = requestedNumber(season);
  const requestedEpisode = requestedNumber(episode);
  if (!requestedSeason && !requestedEpisode) return true;

  const name = [file.name, file.file_name, file.filename, file.release_name, subtitle.name, subtitle.release_name]
    .map((part) => String(part || '')).join(' ');
  const seasonEpisode = name.match(/(?:^|[^a-z0-9])s(\d{1,2})[ ._-]*e(\d{1,3})(?:[^0-9]|$)/i)
    || name.match(/(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})(?:[^0-9]|$)/i)
    || name.match(/season[ ._-]*(\d{1,2}).{0,24}?episode[ ._-]*(\d{1,3})(?:[^0-9]|$)/i);
  const episodeOnly = name.match(/(?:^|[^a-z0-9])episode[ ._-]*(\d{1,3})(?:[^0-9]|$)/i);
  const actualSeason = requestedNumber(file.season) || requestedNumber(subtitle.season)
    || (seasonEpisode ? Number(seasonEpisode[1]) : null);
  const actualEpisode = requestedNumber(file.episode) || requestedNumber(subtitle.episode)
    || (seasonEpisode ? Number(seasonEpisode[2]) : episodeOnly ? Number(episodeOnly[1]) : null);

  // When a season/episode was requested, omit files whose identity cannot be
  // established. Returning an unverified season-pack file can silently assign
  // a different episode's subtitle to the active video.
  if (requestedSeason && actualSeason !== requestedSeason) return false;
  if (requestedEpisode && actualEpisode !== requestedEpisode) return false;
  return true;
}

export function makeUploadedSubtitleTrack(file, text, language = 'und') {
  if (!file || typeof text !== 'string') throw new Error('Choose a subtitle file first.');
  if (new TextEncoder().encode(text).byteLength > MAX_SUBTITLE_BYTES) throw new Error('Subtitle files must be 8 MB or smaller.');
  const extension = subtitleExtension(file.name);
  if (!extension) throw new Error('Upload an SRT, WebVTT, ASS, or SSA subtitle.');
  const name = cleanText(file.name, 180) || `subtitle.${extension}`;
  return {
    id: `upload:${crypto.randomUUID()}`,
    provider: 'Uploaded',
    name,
    label: name,
    language: cleanText(language || 'und', 24),
    url: '',
    virtualText: text,
    format: extension,
  };
}

function decodeSubtitleBytes(bytes) {
  let decoder;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) decoder = new TextDecoder('utf-16le');
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) decoder = new TextDecoder('utf-16be');
  else if (bytes.length > 4 && bytes[1] === 0 && bytes[3] === 0) decoder = new TextDecoder('utf-16le');
  else decoder = new TextDecoder('utf-8', { fatal: true });
  try { return decoder.decode(bytes).replace(/^\uFEFF/, ''); }
  catch {
    try { return new TextDecoder('gb18030').decode(bytes).replace(/^\uFEFF/, ''); }
    catch { return new TextDecoder('windows-1252').decode(bytes).replace(/^\uFEFF/, ''); }
  }
}

export async function readUploadedSubtitleFile(file) {
  if (!file || file.size > MAX_SUBTITLE_BYTES) throw new Error('Subtitle files must be 8 MB or smaller.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = decodeSubtitleBytes(bytes);
  if (!text.trim()) throw new Error('Subtitle file is empty or unreadable.');
  return text;
}

export async function searchJimakuSubtitles({ query, apiKey, season, episode, fetcher = fetch }) {
  const term = cleanText(query, 180);
  const key = String(apiKey || '').trim();
  if (!term) throw new Error('Enter a title to search Jimaku.');
  if (!key) throw new Error('Add a Jimaku API key in subtitle provider settings.');
  const headers = {
    Authorization: key,
    Accept: 'application/json',
    // Browser fetch cannot set User-Agent; Jimaku documents this header as its client identifier fallback.
    'X-Client-Id': 'stremio-migaku-bridge',
  };
  const searchUrl = new URL(`${JIMAKU_API}/entries/search`);
  searchUrl.searchParams.set('query', term);
  searchUrl.searchParams.set('anime', 'true');
  const search = await parseResponse(await fetcher(searchUrl, { headers, credentials: 'omit', redirect: 'error' }), 'Jimaku');
  const entries = Array.isArray(search) ? search : search.entries || search.results || search.data || [];
  if (!Array.isArray(entries) || !entries.length) return [];

  const readEntry = async (entry) => {
    const id = String(entry?.id || '');
    if (!/^\d+$/.test(id)) return [];
    const filesUrl = new URL(`${JIMAKU_API}/entries/${id}/files`);
    if (Number.isInteger(Number(episode)) && Number(episode) > 0) filesUrl.searchParams.set('episode', String(Number(episode)));
    if (Number.isInteger(Number(season)) && Number(season) > 0) filesUrl.searchParams.set('season', String(Number(season)));
    const response = await parseResponse(await fetcher(filesUrl, { headers, credentials: 'omit', redirect: 'error' }), 'Jimaku');
    const files = Array.isArray(response) ? response : response.files || response.results || response.data || [];
    if (!Array.isArray(files)) return [];
    const title = cleanText(entry.english_name || entry.japanese_name || entry.name || term, 180);
    return files.map((file) => makeCandidate('Jimaku', {
      name: file.name, language: 'ja', url: file.url, format: file.format, title, release: title,
    })).filter(Boolean);
  };
  const groups = await Promise.all(entries.slice(0, 4).map((entry) => readEntry(entry).catch((error) => {
    if (/rate limit|API key/i.test(error.message)) throw error;
    return [];
  })));
  return groups.flat().slice(0, 40);
}

export async function searchSubdlSubtitles({ query, apiKey, languages = '', type = '', season, episode, fetcher = fetch }) {
  const term = cleanText(query, 180);
  const key = String(apiKey || '').trim();
  if (!term) throw new Error('Enter a title to search SubDL.');
  if (!key) throw new Error('Add a SubDL API key in subtitle provider settings.');
  const url = new URL(SUBDL_API);
  url.searchParams.set('film_name', term);
  url.searchParams.set('unpack', '1');
  if (languages) url.searchParams.set('languages', cleanText(languages, 100));
  if (type === 'movie' || type === 'tv') url.searchParams.set('type', type);
  if (Number.isInteger(Number(season)) && Number(season) > 0) url.searchParams.set('season', String(Number(season)));
  if (Number.isInteger(Number(episode)) && Number(episode) > 0) url.searchParams.set('episode', String(Number(episode)));
  const payload = await parseResponse(await fetcher(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, credentials: 'omit', redirect: 'error',
  }), 'SubDL');
  const subtitles = Array.isArray(payload.subtitles) ? payload.subtitles : [];
  const title = cleanText(payload.results?.[0]?.name || term, 180);
  return subtitles.flatMap((subtitle) => {
    const files = Array.isArray(subtitle.unpack_files) && subtitle.unpack_files.length
      ? subtitle.unpack_files : [subtitle];
    return files.filter((file) => subdlEpisodeMatches(file, subtitle, season, episode)).map((file) => makeCandidate('SubDL', {
      name: file.name || file.file_name || file.filename || subtitle.name || subtitle.file_name,
      language: file.language || file.lang || subtitle.language || subtitle.lang || 'und',
      url: file.url || subtitle.url,
      format: file.format || subtitle.format,
      release: file.release_name || subtitle.release_name,
      title,
    })).filter(Boolean);
  }).slice(0, 40);
}

export async function downloadSubtitleCandidate(candidate, fetcher = fetch) {
  if (!candidate?.url || !SUPPORTED_FORMATS.has(candidate.extension)) throw new Error('This subtitle download is invalid or unsupported.');
  const hosts = candidate.provider === 'Jimaku' ? new Set(['jimaku.cc', 'www.jimaku.cc']) : new Set(['dl.subdl.com']);
  const url = safeUrl(candidate.url, candidate.provider === 'Jimaku' ? `${JIMAKU_API}/` : 'https://dl.subdl.com/', hosts);
  if (!url) throw new Error('This subtitle download host is not allowed.');
  const response = await fetcher(url, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
  if (!response.ok) throw new Error(`${candidate.provider} subtitle download failed (${response.status}).`);
  const length = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(length) && length > MAX_SUBTITLE_BYTES) throw new Error('Subtitle is larger than 8 MB.');
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_SUBTITLE_BYTES) throw new Error('Subtitle is empty or larger than 8 MB.');
  const text = decodeSubtitleBytes(new Uint8Array(bytes));
  if (!text.trim()) throw new Error('Downloaded subtitle is empty.');
  return { text, name: candidate.name, language: candidate.language, format: candidate.extension, provider: candidate.provider };
}
