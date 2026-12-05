export function inspectStremioPage() {
  const elements = [document.body, ...document.body.querySelectorAll('*')];
  const root = elements.find((element) =>
    Object.keys(element).some((key) => key.startsWith('__reactContainer$')));
  const fiberKey = root && Object.keys(root).find((key) => key.startsWith('__reactContainer$'));
  const container = fiberKey ? root[fiberKey] : null;
  const candidate = container && typeof container === 'object' ? (container.current || container) : null;
  const rootFiber = candidate && typeof candidate === 'object'
    && ('memoizedProps' in candidate || 'child' in candidate) ? candidate : null;

  const props = [];
  const seenProps = new Set();
  const addProps = (value) => {
    if (value && typeof value === 'object' && !seenProps.has(value)) {
      seenProps.add(value);
      props.push(value);
    }
  };
  // Stremio can keep player state on a portal/container DOM node outside the
  // root fiber subtree. React attaches the component props to that DOM node.
  for (const element of elements) {
    for (const key of Object.keys(element)) {
      if (key.startsWith('__reactProps$')) addProps(element[key]);
    }
  }

  const stack = rootFiber ? [rootFiber] : [];
  const seen = new Set();
  while (stack.length && seen.size < 15000) {
    const fiber = stack.pop();
    if (!fiber || seen.has(fiber)) continue;
    seen.add(fiber);
    addProps(fiber.memoizedProps);
    if (fiber.child) stack.push(fiber.child);
    if (fiber.sibling) stack.push(fiber.sibling);
  }

  const controlProps = props.find((item) => item.stream && typeof item.stream === 'object'
    && typeof item.stream.url === 'string');
  if (!controlProps) return { error: rootFiber
    ? 'Could not read the active Stremio stream.'
    : 'Stremio player state is unavailable.' };

  const trackCandidates = props.filter((item) => Array.isArray(item.extraSubtitlesTracks)
    || Array.isArray(item.subtitlesTracks));
  const getTrackUrl = (track) => {
    try {
      const parsed = new URL(track?.fallbackUrl || track?.url);
      return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : '';
    } catch { return ''; }
  };
  // React props are duplicated between Fiber and DOM nodes, and old player
  // controls can retain an empty/stale track list. Prefer the live candidate.
  const subtitleProps = trackCandidates.sort((left, right) => {
    const count = (item) => [...(item.extraSubtitlesTracks || []), ...(item.subtitlesTracks || [])]
      .filter((track) => getTrackUrl(track)).length;
    return count(right) - count(left);
  })[0];
  const selectionProps = props.filter((item) => 'selectedExtraSubtitlesTrackId' in item
    || 'selectedSubtitlesTrackId' in item)
    .sort((left, right) => Number(Boolean(right.selectedExtraSubtitlesTrackId || right.selectedSubtitlesTrackId))
      - Number(Boolean(left.selectedExtraSubtitlesTrackId || left.selectedSubtitlesTrackId)))[0];
  const stream = controlProps.stream;
  const videoElements = typeof document.querySelectorAll === 'function'
    ? [...document.querySelectorAll('video')] : [];
  const videoElement = videoElements
    .sort((left, right) => right.getBoundingClientRect().width * right.getBoundingClientRect().height
      - left.getBoundingClientRect().width * left.getBoundingClientRect().height)[0];
  const mediaSourceUrl = [videoElement?.currentSrc, stream?.url].find((candidate) => {
    try {
      const parsed = new URL(candidate);
      return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
    } catch { return false; }
  }) || '';
  let mediaSourceOrigin = '';
  try {
    const mediaUrl = new URL(mediaSourceUrl);
    if (['https:', 'http:'].includes(mediaUrl.protocol) && !mediaUrl.username && !mediaUrl.password) {
      mediaSourceOrigin = `${mediaUrl.origin}/*`;
    }
  } catch { /* MediaSource blob URLs cannot be fetched by the extension fallback. */ }
  const formatCandidates = [stream?.behaviorHints?.filename, stream?.url];
  let mediaFormat = 'unknown';
  for (const candidate of formatCandidates) {
    if (typeof candidate !== 'string') continue;
    let path = candidate;
    try { path = new URL(candidate).pathname; } catch { /* A Stremio filename may not be a URL. */ }
    const match = path.match(/\.([a-z0-9]+)$/i);
    const format = match?.[1]?.toLowerCase();
    if (['mp4', 'mkv', 'webm', 'ogg', 'm3u8', 'mpd'].includes(format)) {
      mediaFormat = format;
      break;
    }
  }
  const tracks = [
    ...(subtitleProps?.extraSubtitlesTracks || []),
    ...(subtitleProps?.subtitlesTracks || []),
    ...(stream.subtitles || []),
  ];
  const seenTracks = new Set();
  const subtitles = tracks.flatMap((track) => {
    if (!track || typeof track !== 'object') return [];
    const url = track.fallbackUrl || track.url;
    let parsed;
    try { parsed = new URL(url); } catch { return []; }
    if (!['https:', 'http:'].includes(parsed.protocol)
      || /\.(?:ts|m4s|mp4|aac|vtt\.part)(?:$|\?)/i.test(parsed.pathname + parsed.search)) return [];
    const id = String(track.id || parsed.href);
    const key = `${id}\u0000${parsed.href}`;
    if (seenTracks.has(key)) return [];
    seenTracks.add(key);
    return [{ id, url: parsed.href, label: String(track.label || track.lang || 'Subtitle'), language: String(track.lang || 'und') }];
  });

  const playerRoot = document.querySelector('[class*="player-container"]');
  const playerTitle = playerRoot?.querySelector('[class*="player-title"]:not([class*="container"])')
    ?.textContent?.trim();
  const cleanTitle = (value) => String(value || '')
    .replace(/^\(\s*[\u200b-\u200f\ufeff]*\)\s*/u, '')
    .replace(/^[\u200b-\u200f\ufeff\s]+|[\u200b-\u200f\ufeff\s]+$/gu, '')
    .trim();
  const title = [
    controlProps.meta?.name,
    controlProps.meta?.title,
    controlProps.item?.name,
    controlProps.item?.title,
    cleanTitle(playerTitle),
    stream.title,
    stream.name,
    document.title.replace(/\s*[-|].*$/, '').trim(),
  ].find((value) => typeof value === 'string' && value.trim()) || 'Stremio stream';

  return {
    title: title.trim(),
    selectedSubtitleId: String(selectionProps?.selectedExtraSubtitlesTrackId
      || selectionProps?.selectedSubtitlesTrackId || ''),
    mediaFormat,
    mediaSourceUrl,
    mediaSourceOrigin,
    subtitles,
  };
}

export function inspectStremioPlayback() {
  const video = [...document.querySelectorAll('video')]
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return { element, area: rect.width * rect.height };
    })
    .filter(({ element, area }) => area > 0 && Number.isFinite(element.currentTime))
    .sort((a, b) => b.area - a.area)[0]?.element;
  if (!video) return null;
  return {
    currentTime: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : null,
    paused: video.paused,
    readyState: video.readyState,
  };
}

export function inferStreamFormat(stream) {
  const candidates = [stream?.behaviorHints?.filename, stream?.url];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    let path = candidate;
    try { path = new URL(candidate).pathname; } catch { /* A Stremio filename may not be a URL. */ }
    const match = path.match(/\.([a-z0-9]+)$/i);
    if (!match) continue;
    const format = match[1].toLowerCase();
    if (['mp4', 'mkv', 'webm', 'ogg', 'm3u8', 'mpd'].includes(format)) return format;
  }
  return 'unknown';
}

export function subtitleOriginPattern(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error('Invalid subtitle URL.'); }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Subtitle URL must use HTTP(S) without embedded credentials.');
  }
  return `${parsed.origin}/*`;
}

export function mediaSourceOriginPatterns(value) {
  const source = new URL(value);
  const origins = new Set([subtitleOriginPattern(source.href)]);
  // Comet redirects media to its tb-cdn.st edge. The extension needs access
  // to the final host too, otherwise credentialed range fetches fail CORS.
  if (source.hostname === 'comet.feels.legal') origins.add('https://*.tb-cdn.st/*');
  return [...origins];
}

export async function fetchSelectedSubtitle(selected, permissionsApi, fetcher = fetch) {
  if (typeof selected?.virtualText === 'string') {
    if (new TextEncoder().encode(selected.virtualText).byteLength > 8_000_000) {
      throw new Error('Subtitle is larger than 8 MB.');
    }
    return {
      text: selected.virtualText,
      contentType: selected.contentType || (selected.format === 'vtt' ? 'text/vtt' : 'text/plain'),
      url: '',
    };
  }
  const url = new URL(selected.url);
  const origin = subtitleOriginPattern(url.href);
  // Called directly from the popup button gesture. Request only this subtitle's host.
  const granted = await permissionsApi.request({ origins: [origin] });
  if (!granted) throw new Error(`Allow subtitle access to ${url.host}, then retry.`);
  const response = await fetcher(url.href, {
    credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Subtitle request failed (${response.status}).`);
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > 8_000_000) throw new Error('Subtitle is larger than 8 MB.');
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > 8_000_000) throw new Error('Subtitle is larger than 8 MB.');
  return { text, contentType: response.headers.get('content-type') || '', url: url.href };
}

export function fetchSelectedSubtitleTracks(selected, permissionsApi, fetcher = fetch) {
  return Promise.all(selected.map((track) => fetchSelectedSubtitle(track, permissionsApi, fetcher)));
}

export function prepareSubtitleFile({ text, contentType = '', url = '', language = 'und' }) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('The selected subtitle is empty.');
  const body = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const path = (() => { try { return new URL(url).pathname; } catch { return ''; } })();
  const isVtt = /\.vtt$/i.test(path) || /^\s*WEBVTT\b/m.test(body) || /text\/vtt/i.test(contentType);
  const isAss = /\.(ass|ssa)$/i.test(path) || /^\s*\[Script Info\]/im.test(body)
    || /^\s*\[Events\]/im.test(body);
  const extension = isVtt ? 'vtt' : isAss ? (/\.ssa$/i.test(path) ? 'ssa' : 'ass') : 'srt';
  const cuePattern = /(?:\d{2}:)?\d{2}:\d{2}[.,]\d{3}\s*-->\s*(?:\d{2}:)?\d{2}:\d{2}[.,]\d{3}/g;
  const cueCount = extension === 'ass' || extension === 'ssa'
    ? (body.match(/^\s*Dialogue\s*:/gim) || []).length
    : (body.match(cuePattern) || []).length;
  if (extension === 'vtt' && !/^WEBVTT\b/m.test(body)) throw new Error('Selected WebVTT subtitle is invalid.');
  if ((extension === 'ass' || extension === 'ssa')
    && (!/^\s*\[Events\]/im.test(body) || !cueCount)) {
    throw new Error('Selected ASS/SSA subtitle has no timed dialogue events.');
  }
  if (!cueCount) throw new Error('Selected subtitle is not a timed SRT, WebVTT, or ASS/SSA track.');
  const safeLanguage = String(language || 'und').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 16) || 'und';
  return { name: `stremio-${safeLanguage}.${extension}`, text: body, extension, cueCount };
}

function parseTimestamp(value, format) {
  const match = format === 'ass'
    ? value.trim().match(/^(\d+):(\d{2}):(\d{2})\.(\d{2})$/)
    : value.trim().match(/^(?:(\d{2}):)?(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) return NaN;
  if (format === 'ass') {
    return (((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000)
      + Number(match[4]) * 10;
  }
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4]);
  if (minutes > 59 || seconds > 59) return NaN;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds;
}

function cleanSubtitleText(value) {
  return value.replace(/\\[Nn]/g, ' ')
    .replace(/\{[^}]*\}/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSubtitleCues({ text, extension }) {
  if (typeof text !== 'string') return [];
  const format = String(extension || '').toLowerCase();
  if (format === 'ass' || format === 'ssa') {
    const events = text.match(/^Dialogue\s*:[^\r\n]*/gim) || [];
    return events.flatMap((line) => {
      const fields = line.replace(/^Dialogue\s*:\s*/i, '').split(',', 10);
      if (fields.length < 10) return [];
      const start = parseTimestamp(fields[1], 'ass');
      const end = parseTimestamp(fields[2], 'ass');
      const cueText = cleanSubtitleText(fields[9]);
      return Number.isFinite(start) && Number.isFinite(end) && end > start && cueText
        ? [{ start, end, text: cueText }]
        : [];
    }).sort((a, b) => a.start - b.start);
  }

  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues = [];
  for (let index = 0; index < lines.length; index += 1) {
    const timing = lines[index].match(/((?:\d{2}:)?\d{2}:\d{2}[,.]\d{3})\s*-->\s*((?:\d{2}:)?\d{2}:\d{2}[,.]\d{3})/);
    if (!timing) continue;
    const start = parseTimestamp(timing[1], 'srt');
    const end = parseTimestamp(timing[2], 'srt');
    const body = [];
    for (index += 1; index < lines.length && lines[index].trim(); index += 1) body.push(lines[index]);
    const cueText = cleanSubtitleText(body.join(' '));
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && cueText) {
      cues.push({ start, end, text: cueText });
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function pairParsedSubtitleTracks(target, secondary = []) {
  const pairCue = (cue, index) => {
    let match;
    let overlap = 0;
    for (const candidate of secondary) {
      if (candidate.start >= cue.end) break;
      const duration = Math.min(candidate.end, cue.end) - Math.max(candidate.start, cue.start);
      if (duration > overlap) {
        match = candidate;
        overlap = duration;
      }
    }
    return {
      id: `cue:${cue.start}:${cue.end}:${index}`,
      start: cue.start,
      end: cue.end,
      target: cue.text,
      secondary: match?.text || '',
    };
  };
  const isStartSorted = (cues) => cues.every((cue, index) => index === 0 || cues[index - 1].start <= cue.start);

  // Parsed subtitle tracks are start-sorted. Keep the old matcher for callers
  // supplying unsorted arrays, where its early-break behavior is observable.
  if (!isStartSorted(target) || !isStartSorted(secondary)) return target.map(pairCue);

  const paired = new Array(target.length);
  const active = [];
  let nextSecondary = 0;
  for (let index = 0; index < target.length; index += 1) {
    const cue = target[index];
    let write = 0;
    for (const candidate of active) {
      if (candidate.end > cue.start) active[write++] = candidate;
    }
    active.length = write;
    while (nextSecondary < secondary.length && secondary[nextSecondary].start < cue.end) {
      active.push(secondary[nextSecondary++]);
    }

    let match;
    let overlap = 0;
    for (const candidate of active) {
      const duration = Math.min(candidate.end, cue.end) - Math.max(candidate.start, cue.start);
      if (duration > overlap) {
        match = candidate;
        overlap = duration;
      }
    }
    paired[index] = {
      id: `cue:${cue.start}:${cue.end}:${index}`,
      start: cue.start,
      end: cue.end,
      target: cue.text,
      secondary: match?.text || '',
    };
  }
  return paired;
}

export function encodeSubtitleBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}
