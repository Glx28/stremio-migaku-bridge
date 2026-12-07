/** Snapshot standard media-element text tracks into the bridge cue format. */
export function readExposedTextTracks(video) {
  // Keep this function self-contained: Chrome serializes it for
  // chrome.scripting.executeScript and does not preserve module scope.
  const modes = new Set(['disabled', 'hidden', 'showing']);
  const cleanCueText = (value) => String(value ?? '')
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const readCues = (track) => {
    let source;
    try { source = track?.cues; } catch { return []; }
    if (!source || typeof source.length !== 'number') return [];

    const seen = new Set();
    const cues = [];
    for (const cue of Array.from(source)) {
      const start = Number(cue?.startTime);
      const end = Number(cue?.endTime);
      const text = cleanCueText(cue?.text);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;

      const key = `${start}\u0000${end}\u0000${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cues.push({ start, end, text });
    }
    return cues.sort((a, b) => a.start - b.start || a.end - b.end);
  };

  let page = null;
  try { page = typeof document === 'undefined' ? null : document; } catch { page = null; }
  const title = String(page?.title || '');
  let searchTitle = '';
  let searchAliases = [];
  let searchSeason = 0;
  let searchEpisode = 0;
  try {
    const seriesLinks = [...(page?.querySelectorAll?.('a[href*="/series/"]') || [])];
    const seriesLink = seriesLinks.find((anchor) => anchor.textContent?.trim());
    const displaySeriesTitle = String(seriesLink?.textContent || '')
      .replace(/\s+/g, ' ').trim();
    const seriesSlug = String(seriesLink?.getAttribute?.('href') || seriesLink?.href || '')
      .match(/\/series\/[^/?#]+\/([^/?#]+)/i)?.[1]?.toLowerCase() || '';
    // Anime subtitle catalogs often index by Japanese romanized titles,
    // even when Crunchyroll displays a localized series name.
    if (/the-apothecary-diaries|the apothecary diaries/i.test(`${seriesSlug} ${displaySeriesTitle}`)) {
      searchTitle = 'Kusuriya no Hitorigoto';
      searchAliases = [displaySeriesTitle].filter((value) => value && value !== searchTitle);
    } else searchTitle = displaySeriesTitle;
    const heading = String(page?.querySelector?.('h1')?.textContent || '');
    const openGraphTitle = String(page?.querySelector?.('meta[property="og:title"]')?.content || '');
    searchSeason = Number((`${title} ${openGraphTitle} ${heading}`)
      .match(/\b(?:season|saison)\s+#?\s*(\d+)\b/i)?.[1] || 0);
    searchEpisode = Number((`${heading} ${openGraphTitle} ${title}`)
      .match(/(?:^|[^a-z0-9])(?:episode|épisode|ep|e)\s*#?\s*(\d{1,3})\b/i)?.[1] || 0);
  } catch { /* Keep provider search metadata empty when the page structure changes. */ }
  if (!video && page) {
    let candidates = [];
    try { candidates = [...page.querySelectorAll('video')]; } catch { candidates = []; }
    video = candidates.map((element) => {
      try {
        const rect = element.getBoundingClientRect();
        const style = page.defaultView?.getComputedStyle?.(element);
        const visible = rect.width > 0 && rect.height > 0
          && style?.display !== 'none' && style?.visibility !== 'hidden';
        return { element, area: visible ? rect.width * rect.height : 0 };
      } catch { return { element, area: 0 }; }
    }).filter((candidate) => candidate.area > 0)
      .sort((a, b) => b.area - a.area)[0]?.element;
  }

  let list;
  try { list = video?.textTracks; } catch { list = null; }
  if (!list || !Number.isInteger(Number(list.length)) || Number(list.length) < 0) {
    return {
      available: false,
      reason: 'The player does not expose subtitle tracks through the browser.',
      title,
      searchTitle,
      searchAliases,
      searchSeason,
      searchEpisode,
      tracks: [],
    };
  }

  const tracks = [];
  for (let index = 0; index < Number(list.length); index += 1) {
    let track;
    try { track = list[index]; } catch { continue; }
    if (!track) continue;

    let language = '';
    let label = '';
    let mode = 'disabled';
    try { language = String(track.language || '').trim(); } catch { /* unavailable track metadata */ }
    try { label = String(track.label || '').trim(); } catch { /* unavailable track metadata */ }
    try {
      const candidate = String(track.mode || '').toLowerCase();
      if (modes.has(candidate)) mode = candidate;
    } catch { /* retain the safe disabled default */ }

    tracks.push({
      id: String(track.id || `crunchyroll-track-${index + 1}`),
      language,
      label: label || language || `Track ${index + 1}`,
      mode,
      active: mode === 'showing',
      cues: readCues(track),
    });
  }

  const available = tracks.some((track) => track.cues.length > 0);
  return {
    available,
    reason: available ? '' : tracks.length
      ? 'The player exposes tracks, but no timed subtitle cues are loaded yet.'
      : 'The player does not expose subtitle tracks through the browser.',
    title,
    searchTitle,
    searchAliases,
    searchSeason,
    searchEpisode,
    tracks,
  };
}

/** Serialize normalized second-based cues as standards-shaped WebVTT text. */
export function serializeTextTrackCuesToVtt(cues) {
  const toMilliseconds = (seconds) => {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
    const milliseconds = Math.round(seconds * 1000);
    return Number.isSafeInteger(milliseconds) ? milliseconds : null;
  };
  const timestamp = (milliseconds) => {
    const hours = Math.floor(milliseconds / 3_600_000);
    const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
    const seconds = Math.floor((milliseconds % 60_000) / 1000);
    const fraction = milliseconds % 1000;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(fraction).padStart(3, '0')}`;
  };
  const cleanText = (value) => String(value ?? '')
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const entries = [];
  for (const cue of Array.isArray(cues) ? cues : []) {
    const start = toMilliseconds(cue?.start);
    const end = toMilliseconds(cue?.end);
    const text = cleanText(cue?.text);
    if (start === null || end === null || end <= start || !text) continue;
    entries.push(`${timestamp(start)} --> ${timestamp(end)}\n${text}`);
  }
  return entries.length ? `WEBVTT\n\n${entries.join('\n\n')}\n` : 'WEBVTT\n';
}
