export function pairSubtitleCues(cues, targetTrackNumber, secondaryTrackNumber) {
  const targets = cues.filter((cue) => cue.track === targetTrackNumber
    && typeof cue.text === 'string' && cue.text.trim()
    && Number.isFinite(cue.start) && Number.isFinite(cue.end))
    .sort((a, b) => a.start - b.start);
  const secondary = secondaryTrackNumber === undefined
    ? []
    : cues.filter((cue) => cue.track === secondaryTrackNumber
      && typeof cue.text === 'string' && cue.text.trim()
      && Number.isFinite(cue.start) && Number.isFinite(cue.end))
      .sort((a, b) => a.start - b.start);

  return targets.map((target, index) => {
    let match;
    let overlap = 0;
    for (const candidate of secondary) {
      if (candidate.start >= target.end) break;
      const amount = Math.min(candidate.end, target.end) - Math.max(candidate.start, target.start);
      if (amount > overlap) {
        match = candidate;
        overlap = amount;
      }
    }
    return {
      id: `${target.track}:${target.start}:${target.end}:${index}`,
      start: target.start,
      end: target.end,
      target: target.text.trim(),
      secondary: match?.text.trim() || '',
    };
  });
}

export function capturedCueFiles(media) {
  const files = [];
  const types = {
    audio: { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav',
      ogg: 'audio/ogg', opus: 'audio/opus', webm: 'audio/webm', flac: 'audio/flac' },
    image: { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' },
  };
  for (const kind of ['audio', 'image']) {
    const asset = media?.[kind];
    const extension = String(asset?.extension || '').toLowerCase();
    const type = types[kind][extension];
    if (!type || typeof asset?.base64 !== 'string' || !asset.base64) continue;
    try {
      const binary = atob(asset.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      files.push(new File([bytes], `stremio-cue-${kind}.${extension}`, { type }));
    } catch { /* Ignore a malformed asset; the other valid media can still be transferred. */ }
  }
  return files;
}

export function normalizeSubtitleWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function prepareMigakuSentenceNode(element, sentence, language = '') {
  element.classList.add('migaku-sentence-group', 'migaku-sentence', 'notranslate');
  element.lang = language;
  element.textContent = normalizeSubtitleWhitespace(sentence);
  return element;
}

export function cueTimestampTarget(startMs, offsetMs = 0) {
  if (!Number.isFinite(startMs) || !Number.isFinite(offsetMs)) return null;
  return Math.max(0, (startMs + offsetMs) / 1000);
}

export function formatCueTimestamp(milliseconds) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function migakuTokenSurfaceText(token) {
  const surface = token?.querySelector?.('.migaku-surface')?.textContent || token?.textContent || '';
  return String(surface).replace(/\s+/g, ' ').trim();
}

const MIGAKU_RECOMMENDED_WORDS = [1500, 5000, 15000, 30000, 60000];
const MIGAKU_RECOMMENDED_FREQUENCIES = [1000, 3000, 5000, 10000, 1000000];

export function migakuRecommendedFrequencyLimit(knownWordCount) {
  if (!Number.isFinite(knownWordCount) || knownWordCount < 0) return null;
  const known = Math.trunc(knownWordCount);
  if (known >= 20000) return Infinity;
  const index = MIGAKU_RECOMMENDED_WORDS.findIndex((limit) => known < limit);
  const step = index < 0 ? MIGAKU_RECOMMENDED_WORDS.length - 1 : index;
  const upper = MIGAKU_RECOMMENDED_WORDS[step];
  const base = MIGAKU_RECOMMENDED_FREQUENCIES[step];
  if (step === MIGAKU_RECOMMENDED_WORDS.length - 1) return known + base;
  const next = MIGAKU_RECOMMENDED_FREQUENCIES[step + 1];
  const adjustment = upper < 30000 ? Math.floor((next - base) * (known / upper)) : 0;
  return known + base + adjustment;
}

export function isMigakuRecommendedSentence(text, stats, knownWordCount) {
  if (!stats || stats.unknownCount !== 1 || stats.firstUnknownHasCard) return false;
  if (stats.tokenCount < 5 || stats.tokenCount > 20) return false;
  const normalized = String(text || '').replace(/<[^>]*>/g, '').replace(/[\v-\r\u0085\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028\u202f\u2060-\u206f\ufeff]/gu, '');
  if (!normalized.trim() || /^(?:〜)?[♪♫♬]+(?:〜)?$/u.test(normalized) || /(?:〜)?[♪♫♬]+(?:〜)?$/u.test(normalized)) return false;
  const limit = migakuRecommendedFrequencyLimit(knownWordCount);
  return limit === Infinity || (Number.isFinite(stats.firstUnknownFrequency) && stats.firstUnknownFrequency < limit);
}

export function summarizeMigakuTokens(tokens) {
  const unknownTerms = new Set();
  let tracked = false;
  let learning = false;
  let knownTokens = 0;
  let tokenCount = 0;
  let firstUnknownFrequency = null;
  let firstUnknownHasCard = false;
  for (const entry of Array.isArray(tokens) ? tokens : []) {
    const info = entry?.wordInfo || {};
    const data = entry?.tokenData || {};
    if ((Array.isArray(data.terms) && data.terms.length) || data.unrecognized === true || data.forceReading === true) {
      tokenCount += 1;
    }
    const status = String(info.knownStatus || '').toUpperCase();
    if (!status || !Array.isArray(data.terms) || !data.terms.length) continue;
    knownTokens += 1;
    if (status === 'LEARNING') learning = true;
    if (info.tracked === true) tracked = true;
    if (status !== 'UNKNOWN') continue;
    const term = String(info.dictForm || data.terms.find((item) => item?.term)?.term || data.surface || '').trim();
    if (term) {
      if (!unknownTerms.size) {
        firstUnknownFrequency = Number.isFinite(entry?.frequency) ? entry.frequency : null;
        firstUnknownHasCard = info.hasCard === true;
      }
      unknownTerms.add(term);
    }
  }
  return {
    unknownTerms: [...unknownTerms],
    unknownCount: unknownTerms.size,
    tokenCount,
    firstUnknownFrequency,
    firstUnknownHasCard,
    tracked,
    learning,
    allKnown: tokenCount > 0 && unknownTerms.size === 0,
    knownTokens,
  };
}

export function shouldShowAsbPlayerLink(captureMode) {
  return captureMode === 'asbplayer';
}

export function resolveMigakuTargetToken(tokens, clickedToken, preferClicked = false) {
  const candidates = [...tokens];
  if (preferClicked && clickedToken && candidates.includes(clickedToken)) return clickedToken;
  const isBlacklisted = (token) => token.classList?.contains('-mgk-blacklisted');
  return candidates.find((token) => token.dataset?.mgkKnownStatus === 'UNKNOWN' && !isBlacklisted(token)) || null;
}

export function hasCapturePlaybackFinished(currentTime, initialTime, startMs, endMs) {
  if (![currentTime, initialTime, startMs, endMs].every(Number.isFinite) || endMs <= startMs) return false;
  const startSeconds = startMs / 1000;
  const endSeconds = endMs / 1000;
  const observedStart = initialTime <= startSeconds + 0.5
    || (initialTime >= startSeconds - 1 && initialTime <= endSeconds + 0.25)
    || Math.abs(currentTime - startSeconds) <= 0.75
    || currentTime < initialTime - 0.5;
  return observedStart && currentTime >= endSeconds + 0.65;
}

export function shouldSeekBeforeCueCapture(mode) {
  return mode !== 'media-source';
}

export function chooseSubtitleBrowserLayout({ width, height, videoWidth, videoHeight, railWidth = 440 }) {
  const viewportWidth = Number.isFinite(width) && width > 0 ? width : 0;
  const viewportHeight = Number.isFinite(height) && height > 0 ? height : 0;
  const fallback = viewportHeight > viewportWidth && viewportWidth < 800 ? 'bottom' : 'side';
  const aspect = videoWidth > 0 && videoHeight > 0 ? videoWidth / videoHeight : viewportWidth / viewportHeight;
  if (!viewportWidth || !viewportHeight || !Number.isFinite(aspect) || aspect <= 0) {
    return { orientation: fallback, sideWidth: 0, bottomHeight: 0, sideVideoArea: 0, bottomVideoArea: 0 };
  }
  const sideWidth = Math.min(560, Math.max(200, Math.min(Number(railWidth) || 440, viewportWidth * 0.46)));
  const minSubtitleHeight = Math.min(viewportHeight * 0.58, Math.max(180, viewportHeight * 0.3));
  const bottomVideoHeight = Math.min(
    viewportHeight - minSubtitleHeight,
    Math.max(viewportHeight * 0.28, viewportWidth / aspect),
  );
  const bottomHeight = viewportHeight - bottomVideoHeight;
  const fittedArea = (boxWidth, boxHeight) => {
    const renderedWidth = Math.min(boxWidth, boxHeight * aspect);
    return renderedWidth * Math.min(boxHeight, renderedWidth / aspect);
  };
  const sideVideoArea = fittedArea(Math.max(0, viewportWidth - sideWidth), viewportHeight);
  const bottomVideoArea = fittedArea(viewportWidth, bottomVideoHeight);
  const orientation = bottomVideoArea > sideVideoArea * 1.06 ? 'bottom' : 'side';
  const renderedVideoHeight = Math.min(viewportHeight, viewportWidth / aspect);
  const letterboxSpaceBelow = Math.max(0, viewportHeight - renderedVideoHeight);
  const mobileBottomHeight = Math.min(viewportHeight * 0.82,
    Math.max(viewportHeight * 0.3, letterboxSpaceBelow - Math.max(48, viewportHeight * 0.06)));
  return { orientation, sideWidth, bottomHeight: orientation === 'bottom' ? mobileBottomHeight : bottomHeight, sideVideoArea, bottomVideoArea };
}

export function mountCuePanel(config) {
  // chrome.scripting serializes this function without module scope. Keep every
  // helper used by the injected panel inside the function body.
  const usesStremioCapture = config.captureMode === 'native' || config.captureMediaFallback === true;
  const chooseLayout = (bounds) => {
    const viewportWidth = bounds.width;
    const viewportHeight = bounds.height;
    const fallback = viewportHeight > viewportWidth && viewportWidth < 800 ? 'bottom' : 'side';
    const aspect = video.videoWidth > 0 && video.videoHeight > 0
      ? video.videoWidth / video.videoHeight
      : viewportWidth / viewportHeight;
    if (!viewportWidth || !viewportHeight || !Number.isFinite(aspect) || aspect <= 0) {
      return {
        orientation: orientationMode === 'vertical' ? 'bottom' : orientationMode === 'horizontal' ? 'side' : fallback,
        sideWidth: 0,
        bottomHeight: 0,
      };
    }
    const sideWidth = Math.min(560, Math.max(200, Math.min(railWidth, viewportWidth * 0.46)));
    const minSubtitleHeight = Math.min(viewportHeight * 0.58, Math.max(180, viewportHeight * 0.3));
    const bottomVideoHeight = Math.min(
      viewportHeight - minSubtitleHeight,
      Math.max(viewportHeight * 0.28, viewportWidth / aspect),
    );
    const bottomHeight = viewportHeight - bottomVideoHeight;
    const fittedArea = (boxWidth, boxHeight) => {
      const renderedWidth = Math.min(boxWidth, boxHeight * aspect);
      return renderedWidth * Math.min(boxHeight, renderedWidth / aspect);
    };
    const sideArea = fittedArea(Math.max(0, viewportWidth - sideWidth), viewportHeight);
    const bottomArea = fittedArea(viewportWidth, bottomVideoHeight);
    const automaticOrientation = bottomArea > sideArea * 1.06 ? 'bottom' : 'side';
    const orientation = orientationMode === 'vertical' ? 'bottom'
      : orientationMode === 'horizontal' ? 'side' : automaticOrientation;
    const customBottomHeight = Math.min(
      viewportHeight * 0.78,
      Math.max(140, viewportHeight * bottomPanelHeightPercent / 100),
    );
    const renderedVideoHeight = Math.min(viewportHeight, viewportWidth / aspect);
    const letterboxSpaceBelow = Math.max(0, viewportHeight - renderedVideoHeight);
    return {
      orientation,
      sideWidth,
      bottomHeight: orientation === 'bottom'
        ? Math.min(viewportHeight * 0.82, Math.max(customBottomHeight, letterboxSpaceBelow - Math.max(48, viewportHeight * 0.06)))
        : bottomHeight,
    };
  };
  const normalizeText = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  // This function is injected into the Stremio page by itself. Do not call
  // module-scope helpers here: Chrome serializes only this function body.
  const migakuRecommendedFrequencyLimit = (knownWordCount) => {
    if (!Number.isFinite(knownWordCount) || knownWordCount < 0) return null;
    const known = Math.trunc(knownWordCount);
    if (known >= 20000) return Infinity;
    const wordLimits = [1500, 5000, 15000, 30000, 60000];
    const frequencies = [1000, 3000, 5000, 10000, 1000000];
    const found = wordLimits.findIndex((limit) => known < limit);
    const step = found < 0 ? wordLimits.length - 1 : found;
    const upper = wordLimits[step];
    const base = frequencies[step];
    if (step === wordLimits.length - 1) return known + base;
    const adjustment = upper < 30000
      ? Math.floor((frequencies[step + 1] - base) * (known / upper)) : 0;
    return known + base + adjustment;
  };
  const isMigakuRecommendedSentence = (text, stats, knownWordCount) => {
    if (!stats || stats.unknownCount !== 1 || stats.firstUnknownHasCard) return false;
    if (stats.tokenCount < 5 || stats.tokenCount > 20) return false;
    const normalized = String(text || '').replace(/<[^>]*>/g, '')
      .replace(/[\v-\r\u0085\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028\u202f\u2060-\u206f\ufeff]/gu, '');
    if (!normalized.trim() || /^(?:〜)?[♪♫♬]+(?:〜)?$/u.test(normalized)
      || /(?:〜)?[♪♫♬]+(?:〜)?$/u.test(normalized)) return false;
    const limit = migakuRecommendedFrequencyLimit(knownWordCount);
    return limit === Infinity || (Number.isFinite(stats.firstUnknownFrequency) && stats.firstUnknownFrequency < limit);
  };
  const summarizeMigakuTokens = (tokens) => {
    const unknownTerms = new Set();
    let tracked = false;
    let learning = false;
    let knownTokens = 0;
    let tokenCount = 0;
    let firstUnknownFrequency = null;
    let firstUnknownHasCard = false;
    for (const entry of Array.isArray(tokens) ? tokens : []) {
      const info = entry?.wordInfo || {};
      const data = entry?.tokenData || {};
      if ((Array.isArray(data.terms) && data.terms.length) || data.unrecognized === true || data.forceReading === true) tokenCount += 1;
      const state = String(info.knownStatus || '').toUpperCase();
      if (!state || !Array.isArray(data.terms) || !data.terms.length) continue;
      knownTokens += 1;
      if (state === 'LEARNING') learning = true;
      if (info.tracked === true) tracked = true;
      if (state !== 'UNKNOWN') continue;
      const term = String(info.dictForm || data.terms.find((item) => item?.term)?.term || data.surface || '').trim();
      if (!term) continue;
      if (!unknownTerms.size) {
        firstUnknownFrequency = Number.isFinite(entry?.frequency) ? entry.frequency : null;
        firstUnknownHasCard = info.hasCard === true;
      }
      unknownTerms.add(term);
    }
    return {
      unknownTerms: [...unknownTerms], unknownCount: unknownTerms.size, tokenCount,
      firstUnknownFrequency, firstUnknownHasCard, tracked, learning,
      allKnown: tokenCount > 0 && unknownTerms.size === 0, knownTokens,
    };
  };
  const languageBase = (language) => {
    try { return new Intl.Locale(language).language.toLowerCase(); }
    catch { return String(language || '').toLowerCase(); }
  };
  const languageName = (language) => {
    try { return new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }).of(language) || language; }
    catch { return language || 'unknown'; }
  };
  const prepareMigakuSentenceNode = (element, sentence, language = '') => {
    element.classList.add('migaku-sentence-group', 'migaku-sentence', 'notranslate');
    element.lang = language;
    element.textContent = normalizeText(sentence);
    return element;
  };
  // Never substitute this addon's subtitle-language inference for Migaku's
  // active language. Migaku remains the sole parser and language authority.
  let migakuLanguage = document.getElementById('MigakuShadowDom')
    ?.getAttribute('data-mgk-lang-selected') || '';
  let migakuLanguageObserver = null;
  let migakuDiscoveryObserver = null;
  let migakuDiscoveryTimeout = 0;
  const tokenSurfaceText = (token) => normalizeText(
    token?.querySelector?.('.migaku-surface')?.textContent || token?.textContent || '',
  );
  const formatTime = (milliseconds) => {
    const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };
  const getCueTimestampTarget = (startMs, offsetMs) => {
    if (!Number.isFinite(startMs) || !Number.isFinite(offsetMs)) return null;
    return Math.max(0, (startMs + offsetMs) / 1000);
  };
  const resolveTargetToken = (tokens, clickedToken, preferClicked = false) => {
    const candidates = [...tokens];
    if (preferClicked && clickedToken && candidates.includes(clickedToken)) return clickedToken;
    const isBlacklisted = (token) => token.classList?.contains('-mgk-blacklisted');
    return candidates.find((token) => token.dataset?.mgkKnownStatus === 'UNKNOWN' && !isBlacklisted(token)) || null;
  };
  const playbackFinished = (currentTime, initialTime, startMs, endMs) => {
    if (![currentTime, initialTime, startMs, endMs].every(Number.isFinite) || endMs <= startMs) return false;
    const startSeconds = startMs / 1000;
    const endSeconds = endMs / 1000;
    const observedStart = initialTime <= startSeconds + 0.5
      || (initialTime >= startSeconds - 1 && initialTime <= endSeconds + 0.25)
      || Math.abs(currentTime - startSeconds) <= 0.75
      || currentTime < initialTime - 0.5;
    return observedStart && currentTime >= endSeconds + 0.65;
  };
  const video = [...document.querySelectorAll('video')]
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return { element, area: rect.width * rect.height };
    })
    .filter(({ element, area }) => area > 0 && Number.isFinite(element.currentTime))
    .sort((a, b) => b.area - a.area)[0]?.element;
  if (!video) return { ok: false, reason: 'No Stremio video is ready.' };

  const rows = Array.isArray(config.rows) ? config.rows : [];
  if (!rows.length) return {
    ok: false,
    reason: usesStremioCapture
      ? 'Stremio returned no timed target subtitle cues.'
      : 'ASBPlayer returned no target subtitle cues.',
  };
  const fullscreenRoot = document.fullscreenElement;
  const documentFullscreen = fullscreenRoot === document.documentElement || fullscreenRoot === document.body;
  const playerRoot = fullscreenRoot?.contains(video) && !documentFullscreen
    ? fullscreenRoot
    : video.closest('[class*="player-container"]') || video.parentElement;
  if (!playerRoot) return { ok: false, reason: 'Stremio player container was not found.' };
  const uiHost = document.createElement('div');
  uiHost.id = 'stremio-migaku-player-ui';
  uiHost.style.cssText = 'position:absolute;inset:0;z-index:2147483646;pointer-events:none;overflow:visible;isolation:isolate;';
  const playerRootPosition = playerRoot.style.getPropertyValue('position');
  if (getComputedStyle(playerRoot).position === 'static') playerRoot.style.setProperty('position', 'relative');
  const migakuShadowHost = document.getElementById('MigakuShadowDom');
  const originalMigakuLayer = migakuShadowHost ? {
    position: migakuShadowHost.style.getPropertyValue('position'),
    zIndex: migakuShadowHost.style.getPropertyValue('z-index'),
    priority: migakuShadowHost.style.getPropertyPriority('z-index'),
    overflow: migakuShadowHost.style.getPropertyValue('overflow'),
    overflowPriority: migakuShadowHost.style.getPropertyPriority('overflow'),
  } : null;
  if (migakuShadowHost) {
    if (getComputedStyle(migakuShadowHost).position === 'static') migakuShadowHost.style.setProperty('position', 'relative');
    migakuShadowHost.style.setProperty('z-index', '2147483647', 'important');
    migakuShadowHost.style.setProperty('overflow', 'visible', 'important');
  }
  for (const oldHost of document.querySelectorAll('#stremio-migaku-player-ui')) {
    oldHost.querySelector('#stremio-migaku-cue-browser')?.__stremioCleanup?.();
    oldHost.remove();
  }
  document.getElementById('stremio-migaku-cue-browser')?.__stremioCleanup?.();
  document.getElementById('stremio-migaku-cue-browser')?.remove();
  document.querySelectorAll('#stremio-migaku-cue-browser-style').forEach((oldStyle) => oldStyle.remove());
  const migakuRoot = document.getElementById('MigakuShadowDom')?.shadowRoot;
  migakuRoot?.querySelector('#stremio-migaku-cue-browser')?.__stremioCleanup?.();
  migakuRoot?.querySelector('#stremio-migaku-cue-browser')?.remove();
  migakuRoot?.querySelector('#stremio-migaku-cue-browser-style')?.remove();
  clearInterval(window.__stremioMigakuCueTimer);

  const theme = config.theme || {};
  const colors = {
    bg: theme.bg || '#0A002A',
    surface: theme.surface || '#202047',
    surfaceActive: theme.surfaceActive || '#2B2B60',
    surfaceAction: theme.surfaceAction || '#493085',
    border: theme.border || '#281F44',
    borderActive: theme.borderActive || '#605974',
    violet: theme.violet || '#BD6EFF',
    text: theme.text || '#FFFFFF',
    muted: theme.muted || '#A6A2BB',
    orange: theme.orange || '#FF8C2A',
    pink: theme.pink || '#FF2878',
  };
  const style = document.createElement('style');
  style.id = 'stremio-migaku-cue-browser-style';
  style.textContent = `
    #stremio-migaku-cue-browser{--mg-bg:${colors.bg};--mg-surface:${colors.surface};--mg-surface-active:${colors.surfaceActive};--mg-surface-action:${colors.surfaceAction};--mg-border:${colors.border};--mg-border-active:${colors.borderActive};--mg-violet:${colors.violet};--mg-text:${colors.text};--mg-muted:${colors.muted};--mg-gradient:linear-gradient(180deg,${colors.orange},${colors.pink});position:absolute;z-index:2;inset:0 0 0 auto;width:min(500px,100%);min-width:min(320px,100%);height:100%;display:flex;flex-direction:column;overflow:hidden;color:var(--mg-text);background:radial-gradient(ellipse at 100% 0%,#2b2055 0%,transparent 45%),var(--mg-bg);border-left:1px solid #49376a;box-shadow:-14px 0 42px #0800158c;font:14px/1.45 ui-rounded,"Segoe UI",system-ui,sans-serif;color-scheme:dark;pointer-events:auto}
    #stremio-migaku-cue-browser[hidden],#stremio-migaku-player-toolbar[hidden],#stremio-migaku-subtitle-overlay[hidden],#stremio-migaku-cue-browser .smb-asb-link[hidden],#stremio-migaku-cue-browser .smb-return[hidden],#stremio-migaku-cue-browser .smb-secondary-toggle[hidden]{display:none!important}
    #stremio-migaku-cue-browser *{box-sizing:border-box}
    #stremio-migaku-cue-browser button{font:inherit;cursor:pointer}
    #stremio-migaku-cue-browser button:focus-visible,#stremio-migaku-cue-browser a:focus-visible{outline:2px solid var(--mg-violet);outline-offset:2px}
    #stremio-migaku-cue-browser .smb-header{flex:0 0 auto;padding:8px 12px 6px;border-bottom:1px solid var(--mg-border);background:color-mix(in srgb,var(--mg-surface) 90%,transparent)}
    #stremio-migaku-cue-browser .smb-parser-alert{display:flex;align-items:center;gap:8px;margin:5px 0 2px;padding:8px 9px;border:1px solid #a83a4c;border-radius:9px;color:#ff7888;background:#39131e;font-size:13px;font-weight:800;line-height:1.3}
    #stremio-migaku-cue-browser .smb-parser-alert[hidden]{display:none!important}
    #stremio-migaku-cue-browser .smb-parser-alert span{min-width:0;flex:1}
    #stremio-migaku-cue-browser .smb-parser-retry{flex:0 0 auto;min-height:36px;padding:5px 9px;border:1px solid #d85c6e;border-radius:8px;color:#fff;background:#6d2332;font-size:12px;font-weight:800;pointer-events:auto;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-parser-retry:hover{background:#8e2f43}
    #stremio-migaku-cue-browser .smb-title-row{display:flex;align-items:center;gap:8px}
    #stremio-migaku-cue-browser .smb-close{display:grid;flex:0 0 auto;width:32px;height:32px;place-items:center;border:1px solid #574678;border-radius:50%;color:#eee7f7;background:#30254f;font-size:20px;line-height:1}
    #stremio-migaku-cue-browser .smb-close svg{width:16px;height:16px;pointer-events:none}
    #stremio-migaku-cue-browser .smb-close:hover{background:#49376c}
    #stremio-migaku-cue-browser .smb-hide-header{display:grid;flex:0 0 auto;width:28px;height:28px;place-items:center;padding:0;border:1px solid #574678;border-radius:8px;color:#eee7f7;background:#30254f}
    #stremio-migaku-cue-browser .smb-hide-header svg{width:15px;height:15px;pointer-events:none}
    #stremio-migaku-cue-browser .smb-hide-header:hover{background:#49376c}
    #stremio-migaku-cue-browser .smb-heading{min-width:0;flex:1}
    #stremio-migaku-cue-browser h2{margin:0;overflow:hidden;color:var(--mg-text);font-size:18px;font-weight:750;line-height:1.2;text-overflow:ellipsis;white-space:nowrap}
    #stremio-migaku-cue-browser .smb-caption{display:none}
    #stremio-migaku-cue-browser .smb-asb-link{flex:0 0 auto;padding:7px 10px;border:1px solid #574678;border-radius:999px;color:#e3d7f5;background:#30254f;font-size:11px;font-weight:700;text-decoration:none}
    #stremio-migaku-cue-browser .smb-asb-link:hover{background:#49376c}
    #stremio-migaku-cue-browser .smb-tracks{display:flex;flex:0 0 auto;align-items:center;gap:6px;flex-wrap:wrap;padding:4px 12px;border-bottom:1px solid #2c2047;color:#d6cee5;font-size:11px}
    #stremio-migaku-cue-browser .smb-track{max-width:100%;overflow:hidden;padding:3px 8px;border:1px solid #443260;border-radius:999px;background:#211838;text-overflow:ellipsis;white-space:nowrap}
    #stremio-migaku-cue-browser .smb-track[data-role=target]{border-color:#795b9a;color:#f0defe;background:#35234f}
    #stremio-migaku-cue-browser .smb-filterbar{display:flex;flex:0 0 auto;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid #2c2047}
    #stremio-migaku-cue-browser .smb-filterbar select{min-width:0;flex:1;height:38px;padding:0 8px;border:1px solid #584574;border-radius:9px;color:#f2eaff;background:#241a3d;font:600 12px system-ui}
    #stremio-migaku-cue-browser .smb-filter-action{min-height:38px;padding:0 9px;border:1px solid #584574;border-radius:9px;color:#eee4fb;background:#30254f;font-size:11px;font-weight:700;white-space:nowrap}
    #stremio-migaku-cue-browser .smb-filter-action:disabled{opacity:.5;cursor:default}
    #stremio-migaku-cue-browser .smb-filter-count{flex:0 0 auto;color:#bcb1d0;font-size:10px;white-space:nowrap}
    #stremio-migaku-cue-browser .smb-row-controls{display:flex;align-items:center;justify-content:center;gap:2px}
    #stremio-migaku-cue-browser .smb-cue-select,#stremio-migaku-cue-browser .smb-bookmark{display:grid;width:36px;height:40px;place-items:center;padding:0;border:0;border-radius:8px;color:#bdb2d1;background:transparent;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-cue-select[aria-pressed=true]{color:#fff;background:#49376c}
    #stremio-migaku-cue-browser .smb-bookmark[aria-pressed=true]{color:#ffd36b}
    #stremio-migaku-cue-browser .smb-cue-select svg,#stremio-migaku-cue-browser .smb-bookmark svg{width:17px;height:17px;pointer-events:none}
    #stremio-migaku-player-toolbar .smb-return{display:block;width:auto;min-width:0;height:40px;padding:0 10px;border-radius:8px;color:#e8ceff;background:#ffffff12;font-size:12px;font-weight:700;white-space:nowrap}
    #stremio-migaku-player-toolbar .smb-return[hidden]{display:none}
    #stremio-migaku-cue-browser .smb-secondary-toggle{display:inline-flex;align-items:center;gap:6px;margin-left:auto;color:#c9bfd9;font-size:11px;white-space:nowrap;cursor:pointer}
    #stremio-migaku-cue-browser .smb-secondary-toggle input{width:14px;height:14px;margin:0;accent-color:var(--mg-violet)}
    #stremio-migaku-cue-browser .smb-list{min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;padding:6px 10px 0;scrollbar-color:#76579d #170f2a;scrollbar-width:thin}
    #stremio-migaku-cue-browser .smb-card{position:relative;margin:0 0 4px;padding:9px 10px;border:1px solid var(--mg-border);border-radius:12px;background:#17112b;transition:background-color 130ms ease,border-color 130ms ease}
    #stremio-migaku-cue-browser .smb-card[hidden]{display:none!important}
    #stremio-migaku-cue-browser .smb-card:hover{background:#211939;border-color:#574476}
    #stremio-migaku-cue-browser .smb-card[data-current=true]{border-color:var(--mg-border-active);background:var(--mg-surface-active)}
    #stremio-migaku-cue-browser .smb-row{display:grid;grid-template-columns:minmax(0,1fr) 78px 44px 62px;align-items:center;gap:5px}
    #stremio-migaku-cue-browser .smb-copy{min-width:0}
    #stremio-migaku-cue-browser .smb-card,#stremio-migaku-cue-browser .smb-row,#stremio-migaku-cue-browser .smb-copy,#stremio-migaku-cue-browser .smb-target,#stremio-migaku-cue-browser .smb-target *,#stremio-migaku-subtitle-overlay,#stremio-migaku-subtitle-overlay .smb-overlay-target,#stremio-migaku-subtitle-overlay .smb-overlay-target *{overflow:visible!important}
    #stremio-migaku-cue-browser .smb-mine{display:grid;width:44px;height:44px;min-width:44px;min-height:44px;place-items:center;padding:0;border:1px solid #584574;border-radius:10px;color:#f4eaff;background:#30254f;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-mine svg{width:16px;height:16px;pointer-events:none}
    #stremio-migaku-cue-browser .smb-mine:hover{border-color:var(--mg-violet);background:#49376c}
    #stremio-migaku-cue-browser .smb-mine:disabled{opacity:.58;cursor:wait}
    #stremio-migaku-cue-browser .smb-target{display:block;color:var(--mg-text);font-size:var(--smb-target-font-size,24px);font-weight:500;line-height:1.38;overflow-wrap:anywhere;user-select:text!important;-webkit-user-select:text!important}
    #stremio-migaku-cue-browser .smb-target .migaku-reading,#stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-reading{display:none!important}
    #stremio-migaku-cue-browser .smb-secondary{display:block;margin-top:5px;color:#aaa1bf;font-size:var(--smb-secondary-font-size,16px);font-weight:450;line-height:1.3;overflow-wrap:anywhere}
    #stremio-migaku-cue-browser .smb-secondary[hidden]{display:none}
    #stremio-migaku-cue-browser .smb-time{display:flex;flex-direction:column;align-items:flex-end;gap:2px;color:#b5abc9;font:550 10px/1.25 ui-monospace,SFMono-Regular,Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap}
    #stremio-migaku-cue-browser .smb-time-jump{display:grid;place-items:center;min-width:56px;min-height:34px;padding:3px 5px;border:0;border-radius:5px;color:inherit;background:transparent;font:inherit;font-variant-numeric:tabular-nums;text-align:right;cursor:pointer;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-time-jump:hover{text-decoration:underline;color:#fff}
    #stremio-migaku-cue-browser .smb-dock{display:flex;flex:0 0 auto;align-items:center;gap:6px;padding:0 8px 1px;border:0;background:transparent}
    #stremio-migaku-cue-browser .smb-dock[hidden]{display:none!important}
    #stremio-migaku-cue-browser .smb-media-transfer{flex:0 0 auto;width:auto;min-height:24px;margin:0;padding:2px 8px;border:1px dashed #9374b5;border-radius:999px;color:#eee4fb;background:#2b2050;font-size:9px;font-weight:750;white-space:nowrap;cursor:grab}
    #stremio-migaku-cue-browser .smb-media-transfer[hidden]{display:none}
    #stremio-migaku-cue-browser .smb-media-transfer:active{cursor:grabbing}
    #stremio-migaku-cue-browser .smb-status{min-width:0;flex:1;min-height:0;margin:0;padding:0;color:var(--mg-muted);font-size:10px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #stremio-migaku-cue-browser .smb-status[data-tone=error]{color:#ff9da7}
    #stremio-migaku-cue-browser .smb-status[data-tone=success]{color:#b6f2ce}
    #stremio-migaku-cue-browser .smb-status:empty{display:none}
    #stremio-migaku-edge-restore{position:absolute;z-index:5;top:max(10px,env(safe-area-inset-top));right:10px;display:grid;width:56px;height:56px;min-width:56px;min-height:56px;place-items:center;transform:none;border:1px solid #8063a4;border-radius:50%;color:#fff;background:#21183fef;box-shadow:0 3px 14px #0009;pointer-events:auto!important;touch-action:manipulation;cursor:pointer}
    #stremio-migaku-edge-restore svg{width:16px;height:16px;pointer-events:none}
    #stremio-migaku-edge-restore:hover,#stremio-migaku-edge-restore:focus-visible{background:#49376c}
    #stremio-migaku-edge-restore[hidden]{display:none}
    #stremio-migaku-subtitle-overlay{position:absolute;z-index:1;transform:translate(-50%,-100%);width:max-content;max-width:min(84%,1100px);padding:1px 6px;color:#fff;text-align:center;font:500 clamp(18px,2.5vw,40px)/1.2 Arial,sans-serif;text-wrap:balance;background:transparent;-webkit-text-stroke:1px #000;paint-order:stroke fill;pointer-events:auto;text-shadow:0 1px 2px #000,0 0 4px #000;user-select:text!important;-webkit-user-select:text!important}
    #stremio-migaku-subtitle-overlay .smb-overlay-target,#stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token,#stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-ruby,#stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-surface,#stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-surface *{font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-subtitle-overlay[hidden]{display:none}
    #stremio-migaku-subtitle-overlay .smb-overlay-secondary{display:block;margin-top:1px;font-size:.84em;font-weight:500}
    #stremio-migaku-player-toolbar{position:absolute;z-index:3;top:max(12px,env(safe-area-inset-top));left:50%;display:flex;align-items:center;gap:3px;transform:translateX(-50%);padding:5px 7px;border:1px solid #ffffff36;border-radius:999px;background:#130d28d9;box-shadow:0 3px 14px #0008;backdrop-filter:blur(10px);pointer-events:auto;opacity:1;transition:opacity 150ms ease}
    #stremio-migaku-player-toolbar[data-visible="false"]{opacity:0;pointer-events:none}
    #stremio-migaku-player-toolbar button{display:grid;width:36px;height:36px;place-items:center;padding:0;border:0;border-radius:50%;color:#fff;background:transparent;font:600 13px/1 system-ui;cursor:pointer}
    #stremio-migaku-player-toolbar button:hover,#stremio-migaku-player-toolbar button[aria-pressed="true"]{background:#ffffff24}
    #stremio-migaku-player-toolbar button:focus-visible{outline:2px solid #bd6eff;outline-offset:1px}
    #stremio-migaku-player-toolbar svg{width:18px;height:18px;pointer-events:none}
    #stremio-migaku-player-toolbar .smb-offset{width:54px;border-radius:8px;color:#e9dfff;font:600 11px ui-monospace,monospace}
    #stremio-migaku-player-settings .smb-offset-settings{display:flex;align-items:center;gap:5px}
    #stremio-migaku-player-settings .smb-offset-settings output{min-width:48px;text-align:center;color:#e9dfff;font:600 11px ui-monospace,monospace}
    #stremio-migaku-player-settings{position:absolute;z-index:4;top:60px;left:50%;width:min(320px,calc(100% - 24px));transform:translateX(-50%);padding:12px;border:1px solid #584574;border-radius:14px;background:#202047f2;color:#fff;box-shadow:0 8px 28px #0009;font:13px/1.4 system-ui;pointer-events:auto}
    #stremio-migaku-player-settings[hidden]{display:none}
    #stremio-migaku-player-settings .smb-setting-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;min-height:48px;padding:4px 2px;color:#e5ddef}
    #stremio-migaku-player-settings label.smb-setting-row{cursor:pointer}
    #stremio-migaku-player-settings .smb-setting-row>span:first-child{min-width:0;line-height:1.3}
    #stremio-migaku-player-settings .smb-setting-controls{display:flex;align-items:center;gap:6px}
    #stremio-migaku-player-settings input[type=checkbox]{-webkit-appearance:checkbox!important;appearance:auto!important;display:inline-block!important;position:static!important;width:18px!important;height:18px!important;min-width:18px!important;min-height:18px!important;flex:0 0 18px;margin:0!important;opacity:1!important;visibility:visible!important;pointer-events:auto!important;accent-color:#bd6eff}
    #stremio-migaku-player-settings button{display:inline-grid;place-items:center;box-sizing:border-box;width:48px!important;height:48px!important;min-width:48px!important;min-height:48px!important;flex:0 0 48px;overflow:visible!important;padding:0;border:1px solid #584574;border-radius:6px;color:#fff;background:#30254f;pointer-events:auto!important;position:relative;z-index:1;touch-action:manipulation;user-select:none;-webkit-user-select:none}
    #stremio-migaku-player-settings button::before,#stremio-migaku-player-settings button::after{pointer-events:none!important}
    #stremio-migaku-player-settings select{box-sizing:border-box;max-width:210px;min-height:44px;padding:0 10px;border:1px solid #584574;border-radius:10px;color:#fff;background:#30254f;font:inherit;pointer-events:auto;touch-action:manipulation}
    #stremio-migaku-player-settings output{min-width:48px;text-align:center;color:#e9dfff;font:600 12px ui-monospace,monospace}
    #stremio-migaku-player-settings[data-anchor=browser]{left:auto;right:12px;transform:none}
    #stremio-migaku-cue-browser .smb-close,#stremio-migaku-cue-browser .smb-hide-header,#stremio-migaku-cue-browser .smb-more-settings{display:grid;flex:0 0 48px;box-sizing:border-box;width:48px!important;height:48px!important;min-width:48px!important;min-height:48px!important;place-items:center;padding:0;border-radius:8px;pointer-events:auto!important;touch-action:manipulation;position:relative;z-index:1}
    #stremio-migaku-cue-browser .smb-close svg,#stremio-migaku-cue-browser .smb-hide-header svg,#stremio-migaku-cue-browser .smb-more-settings svg{width:18px;height:18px;pointer-events:none}
    #stremio-migaku-edge-restore{width:56px;height:56px;min-width:56px;min-height:56px;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-player-toolbar button{width:48px;height:48px;min-width:48px;min-height:48px;pointer-events:auto!important;touch-action:manipulation;position:relative;z-index:1}
    #stremio-migaku-player-toolbar button svg{pointer-events:none}
    #stremio-migaku-player-settings[data-anchor=browser]{max-height:min(70vh,560px);overflow-y:auto;overscroll-behavior:contain}
    @media(max-width:560px){#stremio-migaku-cue-browser{width:100%;min-width:0;border-left:0}#stremio-migaku-player-toolbar{gap:0;padding:3px}#stremio-migaku-player-toolbar button{width:48px;height:48px}#stremio-migaku-player-toolbar .smb-offset-control{display:none}#stremio-migaku-cue-browser .smb-row{grid-template-columns:minmax(0,1fr) 70px 44px 62px;gap:3px}#stremio-migaku-cue-browser .smb-cue-select,#stremio-migaku-cue-browser .smb-bookmark{width:32px}#stremio-migaku-cue-browser .smb-mine{width:44px;height:44px;min-height:44px}#stremio-migaku-cue-browser .smb-media-transfer{min-height:44px}#stremio-migaku-cue-browser .smb-target{font-size:var(--smb-target-font-size,24px)}}
    @media(hover:none) and (pointer:coarse){#stremio-migaku-cue-browser .smb-card{content-visibility:auto;contain-intrinsic-size:auto 120px}}
    @media(prefers-reduced-motion:reduce){#stremio-migaku-cue-browser *{scroll-behavior:auto!important;transition:none!important}}
  `;
  uiHost.append(style);

  const subtitleOverlay = document.createElement('div');
  subtitleOverlay.id = 'stremio-migaku-subtitle-overlay';
  subtitleOverlay.lang = migakuLanguage;
  subtitleOverlay.setAttribute('aria-live', 'off');
  subtitleOverlay.hidden = true;
  let overlayTarget = document.createElement('span');
  overlayTarget.className = 'smb-overlay-target';
  prepareMigakuSentenceNode(overlayTarget, '', migakuLanguage);
  let activeOverlaySentence = '';
  const overlaySecondary = document.createElement('span');
  overlaySecondary.className = 'smb-overlay-secondary notranslate';
  overlaySecondary.setAttribute('translate', 'no');
  overlaySecondary.lang = config.secondaryLanguage || '';
  subtitleOverlay.append(overlayTarget, overlaySecondary);
  uiHost.append(subtitleOverlay);

  const panel = document.createElement('aside');
  panel.id = 'stremio-migaku-cue-browser';
  panel.dataset.bridgeToken = String(config.bridgeToken || '');
  panel.dataset.mediaTitle = String(config.title || '').trim();
  panel.dataset.targetLabel = String(config.targetLabel || '').trim();
  panel.dataset.secondaryLabel = String(config.secondaryLabel || '').trim();
  panel.setAttribute('aria-label', 'Stremio subtitle browser');
  const header = document.createElement('header');
  header.id = 'stremio-migaku-cue-header';
  header.className = 'smb-header';
  const parserAlert = document.createElement('div');
  parserAlert.className = 'smb-parser-alert';
  parserAlert.setAttribute('role', 'alert');
  parserAlert.hidden = true;
  const parserAlertText = document.createElement('span');
  const parserRetryButton = document.createElement('button');
  parserRetryButton.type = 'button';
  parserRetryButton.className = 'smb-parser-retry';
  parserRetryButton.textContent = 'Retry Migaku parse';
  parserRetryButton.setAttribute('aria-label', 'Retry Migaku subtitle parsing');
  parserAlert.append(parserAlertText, parserRetryButton);
  const titleRow = document.createElement('div');
  titleRow.className = 'smb-title-row';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'smb-close';
  close.setAttribute('aria-label', 'Close subtitle browser');
  close.setAttribute('aria-controls', 'stremio-migaku-cue-browser');
  close.title = 'Close subtitle browser';
  close.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m3 3 10 10M13 3 3 13" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8"/></svg>';
  const hideHeader = document.createElement('button');
  hideHeader.type = 'button';
  hideHeader.className = 'smb-hide-header';
  hideHeader.setAttribute('aria-label', 'Hide subtitle browser header');
  hideHeader.setAttribute('aria-controls', 'stremio-migaku-cue-header');
  hideHeader.title = 'Hide subtitle browser header';
  hideHeader.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m5 12 5-5 5 5M4 17h12"/></svg>';
  const moreSettingsButton = document.createElement('button');
  moreSettingsButton.type = 'button';
  moreSettingsButton.className = 'smb-more-settings';
  moreSettingsButton.setAttribute('aria-label', 'More subtitle browser controls');
  moreSettingsButton.setAttribute('aria-controls', 'stremio-migaku-player-settings');
  moreSettingsButton.setAttribute('aria-expanded', 'false');
  moreSettingsButton.title = 'More subtitle browser controls';
  moreSettingsButton.innerHTML = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="4" cy="10" r="1.7"/><circle cx="10" cy="10" r="1.7"/><circle cx="16" cy="10" r="1.7"/></svg>';
  const heading = document.createElement('div');
  heading.className = 'smb-heading';
  const mediaTitle = document.createElement('h2');
  mediaTitle.textContent = config.title || 'Stremio';
  heading.append(mediaTitle);
  titleRow.append(close, heading, moreSettingsButton, hideHeader);
  if (config.captureMode === 'asbplayer') {
    const asbLink = document.createElement('a');
    asbLink.className = 'smb-asb-link';
    asbLink.href = 'https://app.asbplayer.dev';
    asbLink.target = '_blank';
    asbLink.rel = 'noreferrer';
    asbLink.textContent = 'ASBPlayer ↗';
    titleRow.append(asbLink);
  }
  header.append(titleRow, parserAlert);

  const trackBar = document.createElement('div');
  trackBar.className = 'smb-tracks';
  const addTrack = (label, role, detail = '') => {
    const badge = document.createElement('span');
    badge.className = 'smb-track';
    badge.dataset.role = role;
    badge.textContent = label;
    if (detail && detail !== label) badge.title = detail;
    trackBar.append(badge);
  };
  addTrack(config.targetLanguageLabel || config.targetLabel?.split(' · ')[0] || 'Learning language', 'target', config.targetLabel);
  if (config.secondaryLabel) addTrack(config.secondaryLanguageLabel || config.secondaryLabel.split(' · ')[0], 'secondary', config.secondaryLabel);
  const secondaryToggle = document.createElement('label');
  secondaryToggle.className = 'smb-secondary-toggle';
  secondaryToggle.hidden = !config.secondaryLabel || !rows.some((row) => row.secondary);
  const secondaryInput = document.createElement('input');
  secondaryInput.type = 'checkbox';
  secondaryInput.setAttribute('aria-label', 'Show secondary subtitles');
  secondaryToggle.append(secondaryInput, document.createTextNode('Show secondary subtitles'));
  trackBar.append(secondaryToggle);
  const setSecondaryVisibility = (visible) => {
    const showSecondary = Boolean(visible);
    secondaryInput.checked = showSecondary;
    for (const subtitle of panel.querySelectorAll('.smb-secondary')) {
      subtitle.hidden = !showSecondary;
      subtitle.textContent = showSecondary ? subtitle.__stremioSecondaryText || '' : '';
    }
    overlaySecondary.textContent = showSecondary ? normalizeText(active?.row?.secondary) : '';
    overlaySecondary.hidden = !showSecondary || !overlaySecondary.textContent;
  };
  secondaryInput.addEventListener('change', () => {
    setSecondaryVisibility(secondaryInput.checked);
    void chrome.storage.local.set({ showSecondarySubtitles: secondaryInput.checked }).catch(() => {});
  });
  void chrome.storage.local.get({ showSecondarySubtitles: false }).then((settings) => {
    if (secondaryToggle.isConnected) setSecondaryVisibility(settings.showSecondarySubtitles === true);
  }).catch(() => {});

  const returnButton = document.createElement('button');
  returnButton.type = 'button';
  returnButton.className = 'smb-return';
  returnButton.textContent = 'Return to current';
  returnButton.hidden = true;

  const list = document.createElement('div');
  list.className = 'smb-list';
  list.setAttribute('role', 'list');
  const elements = [];
  let refreshCueList = () => {};
  let filteredCueItems = () => elements;
  const filterBar = document.createElement('div');
  filterBar.className = 'smb-filterbar';
  const filterSelect = document.createElement('select');
  filterSelect.setAttribute('aria-label', 'Filter subtitles by Migaku word status');
  const subtitleFilters = [
    ['all', 'Show all'],
    ['recommended', 'Recommended sentences'],
    ['one-unknown', '1 Unknown word'],
    ['unique-one-unknown', 'Unique 1 Unknown'],
    ['unknowns-1-plus', '1+ Unknown words'],
    ['unknowns-2-plus', '2+ Unknown words'],
    ['tracked', 'Tracked'],
    ['learning', 'Learning'],
    ['all-known', 'All Known'],
    ['bookmarked', `Bookmarked (0)`],
    ['selected', 'Selected subtitles'],
  ];
  for (const [value, label] of subtitleFilters) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    filterSelect.append(option);
  }
  const selectFilteredButton = document.createElement('button');
  selectFilteredButton.type = 'button';
  selectFilteredButton.className = 'smb-filter-action';
  selectFilteredButton.textContent = 'Select filtered';
  selectFilteredButton.setAttribute('aria-label', 'Select all filtered subtitles');
  const clearSelectionButton = document.createElement('button');
  clearSelectionButton.type = 'button';
  clearSelectionButton.className = 'smb-filter-action';
  clearSelectionButton.textContent = 'Clear';
  clearSelectionButton.setAttribute('aria-label', 'Clear selected subtitles');
  const mineSelectedButton = document.createElement('button');
  mineSelectedButton.type = 'button';
  mineSelectedButton.className = 'smb-filter-action';
  mineSelectedButton.textContent = 'Mine selected';
  mineSelectedButton.setAttribute('aria-label', 'Create Migaku cards for selected subtitles in order');
  mineSelectedButton.hidden = config.captureMode !== 'native';
  const filterCount = document.createElement('span');
  filterCount.className = 'smb-filter-count';
  filterCount.setAttribute('aria-live', 'polite');
  filterBar.append(filterSelect, selectFilteredButton, clearSelectionButton, mineSelectedButton, filterCount);
  const bookmarkScope = `${location.origin}${location.pathname}${location.hash}|${config.title || ''}|${config.targetLabel || ''}`;
  const bookmarkStorageKey = `smbCueBookmarks:${encodeURIComponent(bookmarkScope).slice(0, 220)}`;
  const bookmarkedCueIds = new Set();
  let currentVisibleCount = 0;
  void chrome.storage.local.get(bookmarkStorageKey).then((stored) => {
    const saved = stored?.[bookmarkStorageKey];
    if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') bookmarkedCueIds.add(id);
    for (const item of elements) item.bookmarkButton.setAttribute('aria-pressed', String(bookmarkedCueIds.has(item.id)));
    refreshCueList();
  }).catch(() => {});
  const updateSelectionCount = () => {
    const selectedCount = elements.reduce((count, item) => count + (item.selected ? 1 : 0), 0);
    filterCount.textContent = `${currentVisibleCount} cues · ${selectedCount} selected`;
    clearSelectionButton.disabled = selectedCount === 0;
    selectFilteredButton.disabled = currentVisibleCount === 0;
    mineSelectedButton.disabled = selectedCount === 0;
  };
  const migakuRelayRequest = (methodName, detail, timeoutMs = 12000) => new Promise((resolve, reject) => {
    const msgId = `stremio-migaku-${crypto.randomUUID()}`;
    const timer = window.setTimeout(() => {
      document.removeEventListener('MigakuBridgeRelay--Receive', onReceive);
      reject(new Error('Migaku parser did not respond.'));
    }, timeoutMs);
    const onReceive = (event) => {
      const response = event.detail || {};
      if (response.msgId !== msgId) return;
      window.clearTimeout(timer);
      document.removeEventListener('MigakuBridgeRelay--Receive', onReceive);
      if (response.error) reject(new Error('Migaku parser returned an error.'));
      else resolve(response.payload);
    };
    document.addEventListener('MigakuBridgeRelay--Receive', onReceive);
    document.dispatchEvent(new CustomEvent('MigakuBridgeRelay--Send', { detail: {
      msgId,
      msgKey: 'DirectToCore',
      payload: { methodName, detail },
    } }));
  });
  let recommendationKnownWordCount = null;
  let recommendationLanguage = '';
  const statusFilter = new Set(['recommended', 'one-unknown', 'unique-one-unknown', 'unknowns-1-plus', 'unknowns-2-plus', 'tracked', 'learning', 'all-known']);
  filterSelect.addEventListener('change', async () => {
    const value = filterSelect.value;
    if (statusFilter.has(value)) {
      filterSelect.disabled = true;
      status.textContent = value === 'recommended'
        ? 'Getting Migaku’s word count and parsing subtitle cues…'
        : 'Asking Migaku to parse subtitles for this filter…';
      status.dataset.tone = '';
      try {
        if (value === 'recommended') {
          const language = String(document.getElementById('MigakuShadowDom')?.getAttribute('data-mgk-lang-selected') || migakuLanguage || '');
          if (!language) throw new Error('Waiting for Migaku to select a language.');
          if (recommendationLanguage !== language || !Number.isFinite(recommendationKnownWordCount)) {
            const count = await migakuRelayRequest('WordListMgr_getKnownNumber', { language: languageBase(language) });
            if (!Number.isFinite(count)) throw new Error('Migaku did not return the selected language’s known-word count.');
            recommendationKnownWordCount = count;
            recommendationLanguage = language;
          }
        }
        await Promise.all(elements.map((item) => ensureMigakuTokens(item).catch(() => null)));
        if (filterSelect.value === value && status.dataset.smbParserWarning !== 'true') status.textContent = '';
      } catch (error) {
        if (filterSelect.value === value) {
          filterSelect.value = 'all';
          status.textContent = error?.message || 'Migaku could not prepare this filter.';
          status.dataset.tone = 'error';
        }
      } finally {
        filterSelect.disabled = false;
        refreshCueList();
      }
    } else {
      status.textContent = '';
      refreshCueList();
    }
  });
  selectFilteredButton.addEventListener('click', () => {
    for (const item of filteredCueItems()) {
      item.selected = true;
      item.selectButton.setAttribute('aria-pressed', 'true');
    }
    refreshCueList();
  });
  clearSelectionButton.addEventListener('click', () => {
    for (const item of elements) {
      item.selected = false;
      item.selectButton.setAttribute('aria-pressed', 'false');
    }
    refreshCueList();
  });
  let activeMigakuToken = null;
  let targetResolutionInProgress = false;
  const status = document.createElement('p');
  status.className = 'smb-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const syncParserAlert = () => {
    const message = status.textContent.trim();
    const isMigakuParseError = status.dataset.tone === 'error'
      && /migaku/i.test(message)
      && /(parse|parsed|word|subtitle)/i.test(message);
    parserAlertText.textContent = isMigakuParseError ? message : '';
    parserAlert.hidden = !isMigakuParseError;
  };
  const parserAlertObserver = new MutationObserver(syncParserAlert);
  parserAlertObserver.observe(status, {
    attributes: true, attributeFilter: ['data-tone'], childList: true, characterData: true, subtree: true,
  });
  let retryMigakuParsing = () => {};
  let ensureMigakuLanguageWatch = () => {};
  let refreshOverlaySentence = () => {};
  let ensureMigakuTokens = async () => { throw new Error('Migaku parser is not ready.'); };
  let parserVisibilityObserver = null;
  let parserFlushTimer = 0;
  let cancelMigakuParser = () => {};
  parserRetryButton.addEventListener('click', () => retryMigakuParsing());

  const mediaTransfer = document.createElement('button');
  mediaTransfer.type = 'button';
  mediaTransfer.className = 'smb-media-transfer';
  mediaTransfer.textContent = 'Drag media into Migaku';
  mediaTransfer.title = 'Drag the captured sentence audio and screenshot into Migaku Card Creator. Media stays in memory.';
  mediaTransfer.draggable = false;
  mediaTransfer.hidden = config.captureMode !== 'asbplayer';
  const dock = document.createElement('footer');
  dock.className = 'smb-dock';
  dock.hidden = true;
  if (config.captureMode === 'asbplayer') dock.append(mediaTransfer);
  dock.append(status);
  const syncDockVisibility = () => {
    status.title = status.textContent.trim();
    dock.hidden = (config.captureMode !== 'asbplayer' || mediaTransfer.hidden) && !status.textContent.trim();
  };
  const dockObserver = new MutationObserver(syncDockVisibility);
  dockObserver.observe(status, { childList: true, characterData: true, subtree: true });
  if (config.captureMode === 'asbplayer') dockObserver.observe(mediaTransfer, { attributes: true, attributeFilter: ['hidden'] });
  rows.forEach((row, index) => {
    const id = String(row.id || `${row.start}:${row.end}:${index}`);
    const card = document.createElement('article');
    card.className = 'smb-card';
    card.dataset.cueId = id;
    card.dataset.current = 'false';
    card.setAttribute('role', 'listitem');
    card.lang = migakuLanguage;

    const rowLayout = document.createElement('div');
    rowLayout.className = 'smb-row';
    const copy = document.createElement('div');
    copy.className = 'smb-copy';
    const mine = document.createElement('button');
    mine.type = 'button';
    mine.className = 'smb-mine';
    mine.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 2.75h6.2l3.8 3.8v3.7M11 2.9v4h4M5 2.75v14.5h5m6.5-3.75v5M14 16h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    mine.title = 'Mine sentence';
    mine.setAttribute('aria-label', 'Mine sentence');

    const rowControls = document.createElement('div');
    rowControls.className = 'smb-row-controls';
    const selectButton = document.createElement('button');
    selectButton.type = 'button';
    selectButton.className = 'smb-cue-select';
    selectButton.setAttribute('aria-label', 'Select subtitle');
    selectButton.setAttribute('aria-pressed', 'false');
    selectButton.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="13" height="13" rx="3"/><path d="m6.5 10 2.2 2.2 4.8-5"/></svg>';
    const bookmarkButton = document.createElement('button');
    bookmarkButton.type = 'button';
    bookmarkButton.className = 'smb-bookmark';
    bookmarkButton.setAttribute('aria-label', 'Bookmark subtitle');
    bookmarkButton.setAttribute('aria-pressed', 'false');
    bookmarkButton.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 2.5 2.3 4.7 5.2.8-3.8 3.7.9 5.3-4.6-2.5-4.6 2.5.9-5.3-3.8-3.7 5.2-.8L10 2.5Z"/></svg>';
    rowControls.append(selectButton, bookmarkButton);

    let target = document.createElement('span');
    target.className = 'smb-target';
    target.classList.add('notranslate');
    target.lang = migakuLanguage;
    target.textContent = normalizeText(row.target);
    let clickedMigakuToken = null;
    card.addEventListener('click', (event) => {
      const token = event.composedPath().find((entry) => entry?.nodeType === 1
        && entry.classList?.contains('migaku-token'));
      if (token && target.contains(token)) clickedMigakuToken = token;
    }, true);
    const time = document.createElement('div');
    time.className = 'smb-time';
    const makeTimestamp = (milliseconds, edge) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'smb-time-jump';
      button.textContent = formatTime(milliseconds);
      button.title = `Seek to ${edge} of subtitle`;
      button.setAttribute('aria-label', `Seek to ${edge} of subtitle at ${formatTime(milliseconds)}`);
      button.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        followPlayback = true;
        followInput.checked = true;
        returnButton.hidden = true;
        syncReturnButtonVisibility();
        void chrome.storage.local.set({ followPlayback: true }).catch(() => {});
        const targetTime = getCueTimestampTarget(milliseconds, subtitleOffsetMs);
        if (targetTime === null) return;
        const wasPaused = video.paused;
        const wasMuted = video.muted;
        const boundedTime = Number.isFinite(video.duration) ? Math.min(targetTime, video.duration) : targetTime;
        video.currentTime = boundedTime;
        if (!wasPaused) return;
        // Wake Stremio's decoder so a paused seek can complete, without audible playback.
        video.muted = true;
        try { await video.play(); } catch { video.muted = wasMuted; return; }
        const deadline = performance.now() + 3000;
        while ((video.seeking || Math.abs(video.currentTime - boundedTime) > 0.15)
          && performance.now() < deadline) await new Promise((resolve) => window.setTimeout(resolve, 30));
        video.pause();
        video.muted = wasMuted;
      }, { capture: true });
      return button;
    };
    const startTime = makeTimestamp(row.start, 'start');
    const endTime = makeTimestamp(row.end, 'end');
    time.append(startTime, endTime);
    copy.append(target);
    if (row.secondary) {
      const second = document.createElement('span');
      second.className = 'smb-secondary notranslate';
      second.setAttribute('translate', 'no');
      second.lang = config.secondaryLanguage || '';
      second.__stremioSecondaryText = normalizeText(row.secondary);
      second.hidden = true;
      copy.append(second);
    }
    rowLayout.append(copy, rowControls, mine, time);
    card.append(rowLayout);
    list.append(card);
    const cueItem = { id, row, card, target, mineButton: mine, selectButton, bookmarkButton, selected: false };
    selectButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      cueItem.selected = !cueItem.selected;
      selectButton.setAttribute('aria-pressed', String(cueItem.selected));
      refreshCueList();
    });
    bookmarkButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (bookmarkedCueIds.has(id)) bookmarkedCueIds.delete(id);
      else bookmarkedCueIds.add(id);
      bookmarkButton.setAttribute('aria-pressed', String(bookmarkedCueIds.has(id)));
      void chrome.storage.local.set({ [bookmarkStorageKey]: [...bookmarkedCueIds] }).catch(() => {});
      refreshCueList();
    });
    target.addEventListener('click', () => {
      if (target.dataset.smbMigakuParseState !== 'ready') void ensureMigakuTokens(cueItem).catch(() => {});
    });
    cueItem.mineSentence = async (event, force = false) => {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      if ((!force && (captureInProgress || targetResolutionInProgress)) || targetResolutionInProgress) {
        return { ok: false, error: 'Another sentence is being prepared.' };
      }
      if (force) clickedMigakuToken = null;
      let tokens = [...target.querySelectorAll('.migaku-token')];
      let token = resolveTargetToken(tokens, clickedMigakuToken, Boolean(clickedMigakuToken));
      if (target.dataset.smbMigakuParseState !== 'ready' || !token) {
        targetResolutionInProgress = true;
        mine.disabled = true;
        mine.setAttribute('aria-busy', 'true');
        mine.setAttribute('aria-label', 'Waiting for Migaku to parse sentence');
        mine.title = 'Waiting for Migaku to parse sentence';
        status.textContent = 'Waiting for Migaku to parse this sentence…';
        status.dataset.tone = '';
        try {
          tokens = await ensureMigakuTokens(cueItem);
          token = resolveTargetToken(tokens, clickedMigakuToken, Boolean(clickedMigakuToken));
        } catch (error) {
          status.textContent = `Migaku could not parse this sentence: ${error.message || 'unknown error'}`;
          status.dataset.tone = 'error';
        } finally {
          targetResolutionInProgress = false;
          mine.disabled = false;
          mine.removeAttribute('aria-busy');
          mine.setAttribute('aria-label', 'Mine sentence');
          mine.title = 'Mine sentence';
        }
      }
      if (!token) {
        status.textContent = 'Migaku could not find a parsed word in this sentence.';
        status.dataset.tone = 'error';
        return { ok: false, error: status.textContent };
      }
      activeMigakuToken = clickedMigakuToken ? token : null;
      requestTargetWord = tokenSurfaceText(token);
      return await requestCueCapture(row.start + subtitleOffsetMs, row.end + subtitleOffsetMs, row.target, mine, row.secondary);
    };
    mine.addEventListener('click', (event) => { void cueItem.mineSentence(event); });
    elements.push(cueItem);
  });

  const cueStats = (item) => {
    try { return JSON.parse(item.target.dataset.smbMigakuStats || 'null'); }
    catch { return null; }
  };
  filteredCueItems = () => {
    const filter = filterSelect.value;
    const visible = [];
    const seenUnknownTerms = new Set();
    for (const item of elements) {
      const stats = cueStats(item);
      const parsed = item.target.dataset.smbMigakuParseState === 'ready' && Boolean(stats);
      let matches = false;
      switch (filter) {
        case 'all': matches = true; break;
        case 'bookmarked': matches = bookmarkedCueIds.has(item.id); break;
        case 'selected': matches = item.selected; break;
        case 'recommended': matches = parsed && recommendationLanguage === item.target.dataset.smbMigakuLanguage
          && isMigakuRecommendedSentence(item.row.target, stats, recommendationKnownWordCount); break;
        case 'one-unknown': matches = parsed && stats.unknownCount === 1; break;
        case 'unique-one-unknown': {
          const term = parsed && stats.unknownCount === 1 ? stats.unknownTerms[0] : '';
          matches = Boolean(term) && !seenUnknownTerms.has(term);
          if (term) seenUnknownTerms.add(term);
          break;
        }
        case 'unknowns-1-plus': matches = parsed && stats.unknownCount >= 1; break;
        case 'unknowns-2-plus': matches = parsed && stats.unknownCount >= 2; break;
        case 'tracked': matches = parsed && stats.tracked; break;
        case 'learning': matches = parsed && stats.learning; break;
        case 'all-known': matches = parsed && stats.allKnown; break;
        default: matches = true;
      }
      item.card.hidden = !matches;
      item.selectButton.dataset.filtered = String(matches);
      if (matches) visible.push(item);
    }
    const bookmarkedOption = filterSelect.querySelector('option[value="bookmarked"]');
    if (bookmarkedOption) bookmarkedOption.textContent = `Bookmarked (${bookmarkedCueIds.size})`;
    currentVisibleCount = visible.length;
    updateSelectionCount();
    return visible;
  };
  refreshCueList = () => { filteredCueItems(); };
  refreshCueList();
  let bulkMineInProgress = false;
  mineSelectedButton.addEventListener('click', async () => {
    if (bulkMineInProgress || captureInProgress || targetResolutionInProgress) return;
    const queue = elements.filter((item) => item.selected);
    if (!queue.length) return;
    bulkMineInProgress = true;
    mineSelectedButton.disabled = true;
    mineSelectedButton.textContent = `Mining 0/${queue.length}`;
    let succeeded = 0;
    const failures = [];
    try {
      for (const [index, item] of queue.entries()) {
        mineSelectedButton.textContent = `Mining ${index + 1}/${queue.length}`;
        let result;
        try { result = await item.mineSentence(null, true); }
        catch (error) { result = { ok: false, error: error?.message || 'capture failed' }; }
        if (result?.ok) succeeded += 1;
        else failures.push(`${formatTime(item.row.start)}: ${result?.error || result?.message || 'card was not confirmed'}`);
      }
      status.textContent = failures.length
        ? `${succeeded}/${queue.length} Migaku cards confirmed. ${failures.slice(0, 3).join(' · ')}`
        : `${succeeded} Migaku cards confirmed.`;
      status.dataset.tone = failures.length ? 'error' : 'success';
    } finally {
      bulkMineInProgress = false;
      mineSelectedButton.textContent = 'Mine selected';
      refreshCueList();
    }
  });

  header.append(trackBar);
  header.append(filterBar);
    panel.append(header, list, dock);
  uiHost.append(panel);
  playerRoot.append(uiHost);
  if (elements.length) {
    const parseQueue = [];
    const parseResults = new Map();
    const parseFailures = new Map();
    const parseBatchSize = 8;
    const parseRetryLimit = 2;
    const parseBatchDelayMs = 40;
    let parseBatchInFlight = false;
    const targetToItem = new WeakMap(elements.map((item) => [item.target, item]));
    const updateParserStatus = () => {
      if (parseFailures.size) {
        const count = parseFailures.size;
        const reasons = new Map();
        for (const message of parseFailures.values()) reasons.set(message, (reasons.get(message) || 0) + 1);
        const detail = [...reasons].slice(0, 2).map(([message, amount]) => `${message} (${amount})`).join('; ');
        status.textContent = `Migaku did not parse ${count} subtitle cue${count === 1 ? '' : 's'}${detail ? `: ${detail}` : ''}. Verify Migaku's selected language, then retry.`;
        status.dataset.tone = 'error';
        status.dataset.smbParserWarning = 'true';
      } else if (status.dataset.smbParserWarning === 'true') {
        status.textContent = '';
        delete status.dataset.tone;
        delete status.dataset.smbParserWarning;
      }
    };
    const renderMigakuTokenResults = (target, sentence, parsedTokens, language) => {
      if (!Array.isArray(parsedTokens) || !parsedTokens.length) throw new Error('Migaku returned no word tokens.');
      const fragments = parsedTokens.map((entry) => String(entry?.tokenData?.surface ?? ''));
      let sourceText = fragments.join('');
      if (sourceText !== sentence) {
        let offset = 0;
        const rebuilt = [];
        for (const entry of parsedTokens) {
          const data = entry?.tokenData || {};
          const surface = String(data.surface ?? '');
          const start = Number(data.start);
          if (!surface || !Number.isInteger(start) || start < offset || start + surface.length > sentence.length
            || sentence.slice(start, start + surface.length) !== surface) {
            throw new Error('Migaku parser output did not match this subtitle cue.');
          }
          rebuilt.push(sentence.slice(offset, start), surface);
          offset = start + surface.length;
        }
        rebuilt.push(sentence.slice(offset));
        sourceText = rebuilt.join('');
        if (sourceText !== sentence) throw new Error('Migaku parser output did not match this subtitle cue.');
      }
      target.replaceChildren();
      target.lang = language;
      let cursor = 0;
      let renderedText = '';
      for (const entry of parsedTokens) {
        const data = entry?.tokenData || {};
        const surface = String(data.surface ?? '');
        const start = Number(data.start);
        if (Number.isInteger(start) && start > cursor && sentence.slice(cursor, start)) {
          const gap = sentence.slice(cursor, start);
          target.append(document.createTextNode(gap));
          renderedText += gap;
        }
        const terms = Array.isArray(data.terms) ? data.terms : [];
        const info = entry?.wordInfo || {};
        if (!surface) continue;
        if (!terms.length || !info.knownStatus) {
          target.append(document.createTextNode(surface));
          renderedText += surface;
          cursor = Number.isInteger(start) ? Math.max(cursor, start + surface.length) : cursor + surface.length;
          continue;
        }
        const token = document.createElement('span');
        token.className = 'migaku-token';
        const primaryTerm = terms.find((term) => term?.term) || {};
        const termValues = terms.map((term) => String(term?.term || '')).filter(Boolean);
        const readings = terms.map((term) => String(term?.reading || '')).filter(Boolean);
        const partsOfSpeech = [...new Set(terms.map((term) => String(term?.pos || '')).filter(Boolean))];
        token.dataset.mgkTerm = termValues.join(',');
        token.dataset.mgkTermReading = readings.join(',');
        token.dataset.mgkDictForm = String(info.dictForm || primaryTerm.term || surface);
        token.dataset.mgkPartOfSpeech = String(info.partOfSpeech || partsOfSpeech.join(','));
        token.dataset.mgkKnownStatus = String(info.knownStatus);
        token.dataset.mgkTracked = String(info.tracked === true);
        token.dataset.mgkHasCard = String(info.hasCard === true);
        token.dataset.mgkSecondary = String(info.secondary || '');
        token.dataset.mgkFreq = String(info.freq ?? '');
        token.dataset.mgkFreqStars = String(info.freqStars || 'none');
        const surfaceNode = document.createElement('span');
        surfaceNode.className = 'migaku-surface';
        surfaceNode.textContent = surface;
        // Migaku's parser is authoritative. Keep its returned surface exact;
        // don't synthesize a reading/ruby node from phonetic metadata.
        const fragment = document.createElement('span');
        fragment.className = 'migaku-fragment -mgk-content';
        const spacer = document.createElement('span');
        spacer.className = 'migaku-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        spacer.textContent = '\u200b';
        fragment.append(surfaceNode, spacer);
        token.append(fragment);
        target.append(token);
        renderedText += surface;
        cursor = Number.isInteger(start) ? Math.max(cursor, start + surface.length) : cursor + surface.length;
      }
      if (cursor < sentence.length) {
        const tail = sentence.slice(cursor);
        target.append(document.createTextNode(tail));
        renderedText += tail;
      }
      if (renderedText !== sentence) throw new Error('Migaku token markup did not preserve the selected subtitle cue.');
      target.dataset.smbMigakuLanguage = language;
      target.dataset.smbMigakuParseState = 'ready';
      target.dataset.smbMigakuStats = JSON.stringify(summarizeMigakuTokens(parsedTokens));
      refreshCueList();
      return [...target.querySelectorAll('.migaku-token')];
    };
    const flushMigakuParseQueue = async () => {
      parserFlushTimer = 0;
      if (parseBatchInFlight || !parseQueue.length) return;
      parseBatchInFlight = true;
      const language = parseQueue[0].language;
      const batchLimit = parseQueue[0].retryCount > 0 ? 1 : parseBatchSize;
      const batch = [];
      for (let index = 0; index < parseQueue.length && batch.length < batchLimit;) {
        if (parseQueue[index].language === language
          && (parseQueue[index].retryCount > 0) === (batchLimit === 1)) batch.push(...parseQueue.splice(index, 1));
        else index++;
      }
      try {
        const response = await migakuRelayRequest('EnhancedTokenProcessor_getEnhancedTokenMany', {
          lang: language,
          texts: batch.map((request) => request.sentence),
          config: {},
        });
        if (!Array.isArray(response) || response.length !== batch.length) throw new Error('Migaku parser returned an incomplete result.');
        // Migaku can briefly return an empty result while its page parser is
        // initializing. Retry only that cue, serially, before surfacing an
        // error; keep neighboring valid cue results immediately.
        const emptyRetries = [];
        response.forEach((tokens, index) => {
          if (!Array.isArray(tokens) || !tokens.length) {
            const request = batch[index];
            if (request.retryCount < parseRetryLimit) {
              request.retryCount += 1;
              emptyRetries.push(request);
            } else {
              request.reject(new Error('Migaku returned no word tokens for this subtitle cue.'));
            }
          } else {
            batch[index].resolve(tokens);
          }
        });
        if (emptyRetries.length) {
          parseQueue.unshift(...emptyRetries);
          const delay = Math.min(1200, 300 * (2 ** Math.max(...emptyRetries.map((request) => request.retryCount - 1))));
          parserFlushTimer = window.setTimeout(flushMigakuParseQueue, delay);
        }
      } catch (error) {
        const message = String(error?.message || 'Migaku parser request failed.');
        const retryable = [
          'Migaku parser did not respond.',
          'Migaku parser returned an error.',
          'Migaku parser returned an incomplete result.',
        ].includes(message);
        const retries = retryable ? batch.filter((request) => request.retryCount < parseRetryLimit) : [];
        for (const request of batch) {
          if (retries.includes(request)) request.retryCount += 1;
          else request.reject(error);
        }
        if (retries.length) {
          parseQueue.unshift(...retries);
          const delay = Math.min(1200, 300 * (2 ** Math.max(...retries.map((request) => request.retryCount - 1))));
          window.clearTimeout(parserFlushTimer);
          parserFlushTimer = window.setTimeout(flushMigakuParseQueue, delay);
        }
      } finally {
        parseBatchInFlight = false;
        if (parseQueue.length && !parserFlushTimer) parserFlushTimer = window.setTimeout(flushMigakuParseQueue, parseBatchDelayMs);
      }
    };
    ensureMigakuTokens = (item) => {
      const target = item.target;
      const sentence = normalizeText(item.row.target);
      const language = String(document.getElementById('MigakuShadowDom')?.getAttribute('data-mgk-lang-selected') || migakuLanguage || '');
      if (!language) return Promise.reject(new Error('Waiting for Migaku to select a language.'));
      if (target.dataset.smbMigakuParseState === 'ready' && target.dataset.smbMigakuLanguage === language) {
        return Promise.resolve([...target.querySelectorAll('.migaku-token')]);
      }
      const cacheKey = `${language}\u0000${sentence}`;
      let resultPromise = parseResults.get(cacheKey);
      if (!resultPromise) {
        resultPromise = new Promise((resolve, reject) => {
          parseQueue.push({ language, sentence, resolve, reject, retryCount: 0 });
          target.dataset.smbMigakuParseState = 'queued';
          if (!parserFlushTimer) parserFlushTimer = window.setTimeout(flushMigakuParseQueue, 35);
        });
        parseResults.set(cacheKey, resultPromise);
        resultPromise.catch(() => { if (parseResults.get(cacheKey) === resultPromise) parseResults.delete(cacheKey); });
        if (parseResults.size > 300) parseResults.delete(parseResults.keys().next().value);
      }
      return resultPromise.then((tokens) => {
        parseFailures.delete(target);
        delete target.dataset.smbMigakuParseError;
        if (target.dataset.smbMigakuLanguage !== language || target.dataset.smbMigakuParseState !== 'ready') {
          const rendered = renderMigakuTokenResults(target, sentence, tokens, language);
          updateParserStatus();
          return rendered;
        }
        updateParserStatus();
        return [...target.querySelectorAll('.migaku-token')];
      }).catch((error) => {
        target.dataset.smbMigakuParseState = 'error';
        const message = String(error?.message || 'Migaku parser request failed.');
        target.dataset.smbMigakuParseError = message;
        parseFailures.set(target, message);
        updateParserStatus();
        throw error;
      });
    };
    const parseLookAheadPx = Math.round(Math.min(480, Math.max(120,
      (window.visualViewport?.height || window.innerHeight || 800) * 0.18)));
    parserVisibilityObserver = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const item = targetToItem.get(entry.target);
          if (item) void ensureMigakuTokens(item).catch(() => {});
        }
      }, { root: list, rootMargin: `${parseLookAheadPx}px 0px`, threshold: 0.01 })
      : null;
    cancelMigakuParser = () => {
      parserVisibilityObserver?.disconnect();
      parserVisibilityObserver = null;
      window.clearTimeout(parserFlushTimer);
      for (const request of parseQueue.splice(0)) request.reject(new Error('Subtitle browser closed.'));
      parseResults.clear();
    };
    if (parserVisibilityObserver) {
      for (const item of elements) parserVisibilityObserver.observe(item.target);
    } else {
      for (const item of elements.slice(0, 12)) void ensureMigakuTokens(item).catch(() => {});
    }
    const visibleCueItems = () => {
      const bounds = list.getBoundingClientRect();
      return elements.filter((item) => {
        const rect = item.card.getBoundingClientRect();
        return rect.bottom > bounds.top - 480 && rect.top < bounds.bottom + 480;
      });
    };
    retryMigakuParsing = () => {
      ensureMigakuLanguageWatch();
      parseResults.clear();
      parseFailures.clear();
      status.textContent = '';
      delete status.dataset.tone;
      delete status.dataset.smbParserWarning;
      updateParserStatus();
      for (const item of elements) {
        item.target.replaceChildren(document.createTextNode(normalizeText(item.row.target)));
        item.target.dataset.smbMigakuParseState = 'idle';
        delete item.target.dataset.smbMigakuLanguage;
        delete item.target.dataset.smbMigakuParseError;
        item.target.lang = migakuLanguage;
      }
      refreshOverlaySentence(activeOverlaySentence);
      for (const item of visibleCueItems()) void ensureMigakuTokens(item).catch(() => {});
      syncSubtitleOverlayPosition();
    };

    const syncMigakuLanguage = (host) => {
      const selectedLanguage = host?.getAttribute('data-mgk-lang-selected') || '';
      if (selectedLanguage === migakuLanguage) return;
      migakuLanguage = selectedLanguage;
      recommendationKnownWordCount = null;
      recommendationLanguage = '';
      subtitleOverlay.lang = migakuLanguage;
      for (const item of elements) {
        item.card.lang = migakuLanguage;
        item.target.lang = migakuLanguage;
      }
      retryMigakuParsing();
    };
    let observedMigakuHost = null;
    const observeMigakuHost = (host) => {
      if (observedMigakuHost === host && migakuLanguageObserver) {
        syncMigakuLanguage(host);
        return;
      }
      migakuDiscoveryObserver?.disconnect();
      migakuDiscoveryObserver = null;
      window.clearTimeout(migakuDiscoveryTimeout);
      observedMigakuHost = host;
      migakuLanguageObserver?.disconnect();
      migakuLanguageObserver = new MutationObserver(() => syncMigakuLanguage(host));
      migakuLanguageObserver.observe(host, {
        attributes: true, attributeFilter: ['data-mgk-lang-selected'],
      });
      syncMigakuLanguage(host);
    };
    ensureMigakuLanguageWatch = () => {
      const host = document.getElementById('MigakuShadowDom');
      if (host) {
        observeMigakuHost(host);
        return;
      }
      if (migakuDiscoveryObserver) return;
      migakuDiscoveryObserver = new MutationObserver(() => {
        const discoveredHost = document.getElementById('MigakuShadowDom');
        if (discoveredHost) observeMigakuHost(discoveredHost);
      });
      migakuDiscoveryObserver.observe(document.documentElement, { childList: true, subtree: true });
      migakuDiscoveryTimeout = window.setTimeout(() => {
        migakuDiscoveryObserver?.disconnect();
        migakuDiscoveryObserver = null;
      }, 15000);
    };
    ensureMigakuLanguageWatch();
  }

  const frameStyles = new Map();
  const lowerAsbFrames = () => {
    for (const frame of document.querySelectorAll('iframe.asbplayer-ui-frame')) {
      if (!frameStyles.has(frame)) {
        frameStyles.set(frame, {
          zIndex: [frame.style.getPropertyValue('z-index'), frame.style.getPropertyPriority('z-index')],
          display: [frame.style.getPropertyValue('display'), frame.style.getPropertyPriority('display')],
          visibility: [frame.style.getPropertyValue('visibility'), frame.style.getPropertyPriority('visibility')],
          pointerEvents: [frame.style.getPropertyValue('pointer-events'), frame.style.getPropertyPriority('pointer-events')],
        });
      }
      if (config.captureMode === 'native') {
        frame.style.setProperty('display', 'none', 'important');
      } else {
        frame.style.setProperty('z-index', '2147483645', 'important');
      }
    }
  };
  lowerAsbFrames();

  let active;
  let scrollTimer;
  let followPlayback = true;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scrollCurrent = () => active?.card.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
  const getRenderedVideoBounds = () => {
    const rect = video.getBoundingClientRect();
    const aspect = video.videoWidth > 0 && video.videoHeight > 0
      ? video.videoWidth / video.videoHeight : 0;
    const fit = getComputedStyle(video).objectFit;
    if (!rect.width || !rect.height || !Number.isFinite(aspect) || aspect <= 0
      || !['contain', 'scale-down'].includes(fit)) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height,
        right: rect.right, bottom: rect.bottom };
    }
    let width = rect.width;
    let height = rect.height;
    if (width / height > aspect) width = height * aspect;
    else height = width / aspect;
    if (fit === 'scale-down') {
      const scale = Math.min(1, width / video.videoWidth, height / video.videoHeight);
      width = video.videoWidth * scale;
      height = video.videoHeight * scale;
    }
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top + (rect.height - height) / 2;
    return { left, top, width, height, right: left + width, bottom: top + height };
  };
  const syncSubtitleOverlayPosition = () => {
    if (!subtitleOverlay.isConnected) return;
    const ensureCaptionTextSize = (element) => {
      if (element.style.getPropertyValue('font-size') !== 'inherit'
        || element.style.getPropertyPriority('font-size') !== 'important') {
        element.style.setProperty('font-size', 'inherit', 'important');
      }
      if (element.style.getPropertyValue('line-height') !== 'inherit'
        || element.style.getPropertyPriority('line-height') !== 'important') {
        element.style.setProperty('line-height', 'inherit', 'important');
      }
    };
    for (const element of subtitleOverlay.querySelectorAll(
      '.smb-overlay-target,.smb-overlay-target .migaku-token,.smb-overlay-target .migaku-ruby,.smb-overlay-target .migaku-surface,.smb-overlay-target .migaku-surface *',
    )) {
      ensureCaptionTextSize(element);
    }
    const playerBounds = playerRoot.getBoundingClientRect();
    const videoBounds = getRenderedVideoBounds();
    if (!videoBounds.width || !videoBounds.height) return;
    const scaleX = playerRoot.offsetWidth > 0 ? playerBounds.width / playerRoot.offsetWidth : 1;
    const scaleY = playerRoot.offsetHeight > 0 ? playerBounds.height / playerRoot.offsetHeight : 1;
    const cssScaleX = Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1;
    const cssScaleY = Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1;
    subtitleOverlay.style.left = `${(videoBounds.left - playerBounds.left + videoBounds.width / 2) / cssScaleX}px`;
    subtitleOverlay.style.maxWidth = `${Math.min(1100, Math.max(0, videoBounds.width * 0.88)) / cssScaleX}px`;
    subtitleOverlay.style.fontSize = `${Math.min(40, Math.max(12,
      Math.min(videoBounds.width * 0.04, videoBounds.height * 0.065))) / cssScaleY}px`;
    const controlsElement = playerRoot.querySelector('[class*="control-bar-layer"]');
    const controlsStyle = controlsElement && getComputedStyle(controlsElement);
    const controlsLayerVisible = controlsElement && controlsStyle?.display !== 'none'
      && controlsStyle?.visibility !== 'hidden'
      && Number(controlsStyle?.opacity ?? 1) > 0.05;
    const controlsBounds = controlsElement?.getBoundingClientRect();
    const controlsLayerHasBounds = controlsLayerVisible && controlsBounds?.width > 0
      && controlsBounds.height > 0 && controlsBounds.height < videoBounds.height * 0.35
      && controlsBounds.bottom > videoBounds.top + videoBounds.height * 0.5
      && controlsBounds.top < videoBounds.bottom;
    const visibleControlTops = controlsLayerVisible
      ? [...controlsElement.querySelectorAll('button,[role="button"],input')].flatMap((control) => {
        const rect = control.getBoundingClientRect();
        const style = getComputedStyle(control);
        const visible = rect.width > 0 && rect.height > 0 && style.display !== 'none'
          && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0.05
          && rect.bottom > videoBounds.top + videoBounds.height * 0.5
          && rect.top < videoBounds.bottom;
        return visible ? [rect.top] : [];
      }) : [];
    const controlsTop = visibleControlTops.length
      ? Math.min(...visibleControlTops)
      : controlsLayerHasBounds ? controlsBounds.top : videoBounds.bottom;
    const safeMargin = Math.max(6, Math.min(22, videoBounds.height * 0.025));
    const availableHeight = Math.max(0, controlsTop - videoBounds.top - safeMargin * 2);
    subtitleOverlay.style.maxHeight = `${Math.max(0, Math.min(videoBounds.height * 0.42, availableHeight)) / cssScaleY}px`;
    subtitleOverlay.style.overflowY = availableHeight < videoBounds.height * 0.2 ? 'auto' : 'hidden';
    const overlayHeight = subtitleOverlay.getBoundingClientRect().height;
    const controlsVisible = controlsLayerHasBounds;
    const safeControlsTop = controlsVisible ? controlsTop : videoBounds.bottom;
    const preferredBottom = Math.min(videoBounds.bottom - safeMargin, safeControlsTop - safeMargin);
    const overlayBottom = Math.max(videoBounds.top + overlayHeight + safeMargin, preferredBottom);
    subtitleOverlay.style.top = `${(overlayBottom - playerBounds.top) / cssScaleY}px`;
  };
  const overlayParserObserver = new MutationObserver(() => {
    if (overlayTarget.classList.contains('-mgk-parsed-sentence')) syncSubtitleOverlayPosition();
  });
  refreshOverlaySentence = (sentence) => {
    activeOverlaySentence = normalizeText(sentence);
    const nextTarget = document.createElement('span');
    nextTarget.className = 'smb-overlay-target';
    prepareMigakuSentenceNode(nextTarget, activeOverlaySentence, migakuLanguage);
    overlayParserObserver.disconnect();
    overlayTarget.replaceWith(nextTarget);
    overlayTarget = nextTarget;
    overlayParserObserver.observe(overlayTarget, {
      attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true,
    });
    syncSubtitleOverlayPosition();
  };
  const setActiveCue = (cue) => {
    if (cue === active) return;
    active?.card.removeAttribute('aria-current');
    active?.card.removeAttribute('data-current');
    active = cue;
    refreshOverlaySentence(cue?.row?.target || '');
    overlaySecondary.textContent = cue && secondaryInput.checked ? normalizeText(cue.row.secondary) : '';
    overlaySecondary.hidden = !overlaySecondary.textContent;
    subtitleOverlay.hidden = !cue;
    syncSubtitleOverlayPosition();
    if (active) {
      void ensureMigakuTokens(active).catch(() => {});
      active.card.setAttribute('aria-current', 'true');
      active.card.dataset.current = 'true';
      if (followPlayback) scrollCurrent();
    }
    syncReturnButtonVisibility();
  };
  const prefixMaxEnd = [];
  elements.forEach((item, index) => {
    prefixMaxEnd[index] = Math.max(item.row.end, index ? prefixMaxEnd[index - 1] : -Infinity);
  });
  const activeAt = (milliseconds) => {
    let low = 0;
    let high = elements.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (elements[middle].row.start <= milliseconds) low = middle + 1;
      else high = middle;
    }
    for (let index = low - 1; index >= 0; index -= 1) {
      const candidate = elements[index];
      if (candidate.row.start <= milliseconds && milliseconds < candidate.row.end) return candidate;
      if (index === 0 || prefixMaxEnd[index - 1] <= milliseconds) break;
    }
    return undefined;
  };
  const videoLayer = video.closest('[class*="video-container"]') || video.parentElement;
  const controlBarLayer = playerRoot.querySelector('[class*="control-bar-layer"]');
  const layoutLayers = [videoLayer, controlBarLayer].filter(Boolean);
  const layoutBaseline = new Map(layoutLayers.map((layer) => [layer, Object.fromEntries(
    ['position', 'left', 'right', 'top', 'bottom', 'width', 'height'].map((property) => [property, layer.style.getPropertyValue(property)]),
  )]));
  let subtitleOffsetMs = 0;
  let subtitleFontSize = 24;
  let railWidth = 500;
  let orientationMode = 'auto';
  let bottomPanelHeightPercent = 30;
  const setSplitLayout = (opened) => {
    const bounds = playerRoot.getBoundingClientRect();
    if (!opened) {
      for (const [layer, properties] of layoutBaseline) {
        for (const [property, value] of Object.entries(properties)) {
          if (value) layer.style.setProperty(property, value);
          else layer.style.removeProperty(property);
        }
      }
      panel.style.cssText = '';
      return;
    }
    const layout = chooseLayout(bounds);
    const responsiveFontSize = bounds.width <= 560
      ? Math.min(subtitleFontSize, Math.max(16, Math.min(22, bounds.width * 0.052)))
      : subtitleFontSize;
    const responsiveSecondaryFontSize = Math.max(12, Math.min(16, responsiveFontSize * 0.72));
    const responsiveTextStyle = `--smb-target-font-size:${responsiveFontSize}px;--smb-secondary-font-size:${responsiveSecondaryFontSize}px;`;
    if (layout.orientation === 'bottom') {
      const splitAt = Math.round(bounds.height - layout.bottomHeight);
      panel.style.cssText = `position:absolute;inset:${splitAt}px 0 0 auto;width:100%;height:auto;min-width:0;${responsiveTextStyle}`;
      videoLayer.style.setProperty('position', 'absolute');
      videoLayer.style.setProperty('left', '0');
      videoLayer.style.setProperty('right', '0');
      videoLayer.style.setProperty('top', '0');
      videoLayer.style.setProperty('bottom', `${bounds.height - splitAt}px`);
      videoLayer.style.setProperty('width', 'auto');
      videoLayer.style.setProperty('height', 'auto');
      if (controlBarLayer) {
        controlBarLayer.style.setProperty('position', 'absolute');
        controlBarLayer.style.setProperty('left', '0');
        controlBarLayer.style.setProperty('right', '0');
        controlBarLayer.style.setProperty('top', 'auto');
        controlBarLayer.style.setProperty('bottom', `${bounds.height - splitAt}px`);
        controlBarLayer.style.setProperty('width', 'auto');
      }
      return;
    }
    const effectiveRailWidth = Math.min(layout.sideWidth, Math.max(200, Math.min(560, railWidth)));
    panel.style.cssText = `position:absolute;inset:0 0 0 auto;width:${effectiveRailWidth}px;height:100%;min-width:0;${responsiveTextStyle}`;
    videoLayer.style.setProperty('position', 'absolute');
    videoLayer.style.setProperty('left', '0');
    videoLayer.style.setProperty('right', `${effectiveRailWidth}px`);
    videoLayer.style.setProperty('top', '0');
    videoLayer.style.setProperty('bottom', '0');
    videoLayer.style.setProperty('width', 'auto');
    videoLayer.style.setProperty('height', 'auto');
    if (controlBarLayer) {
      controlBarLayer.style.setProperty('position', 'absolute');
      controlBarLayer.style.setProperty('left', '0');
      controlBarLayer.style.setProperty('right', `${effectiveRailWidth}px`);
      controlBarLayer.style.setProperty('width', 'auto');
    }
  };
  const toolbar = document.createElement('nav');
  toolbar.id = 'stremio-migaku-player-toolbar';
  toolbar.setAttribute('aria-label', 'Stremio language learning controls');
  toolbar.dataset.visible = 'true';
  const toolbarButton = (name, label, glyph, title = label) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = title;
    button.innerHTML = glyph;
    toolbar.append(button);
    return button;
  };
  const icon = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const logoButton = toolbarButton('logo', 'Hide subtitle browser header', '<b style="font-size:15px">M</b>');
  const mineCurrentButton = toolbarButton('mine', 'Mine current sentence', icon('<path d="M5 3h9l5 5v5M14 3v5h5M5 3v18h7m5-5v7m-3.5-3.5h7"/>'));
  const transcriptButton = toolbarButton('transcript', 'Open subtitle browser', icon('<path d="M4 5h16M4 10h16M4 15h10M4 20h10"/>'));
  transcriptButton.setAttribute('aria-pressed', 'false');
  const settingsButton = toolbarButton('settings', 'Learning settings', icon('<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="#202047"/><circle cx="15" cy="12" r="2" fill="#202047"/><circle cx="11" cy="18" r="2" fill="#202047"/>'));
  toolbar.append(returnButton);
  const settingsMenu = document.createElement('section');
  settingsMenu.id = 'stremio-migaku-player-settings';
  settingsMenu.setAttribute('aria-label', 'More subtitle controls');
  settingsMenu.hidden = true;
  const makeSetting = (label, control, checkboxRow = false) => {
    const row = document.createElement(checkboxRow ? 'label' : 'div');
    row.className = 'smb-setting-row';
    const name = document.createElement('span');
    name.textContent = label;
    row.append(name, control);
    settingsMenu.append(row);
    return row;
  };
  const orientationInput = document.createElement('select');
  orientationInput.setAttribute('aria-label', 'Subtitle browser orientation');
  for (const [value, label] of [
    ['auto', 'Automatic'],
    ['horizontal', 'Horizontal · beside video'],
    ['vertical', 'Vertical · below video'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    orientationInput.append(option);
  }
  makeSetting('Orientation', orientationInput);
  const followInput = document.createElement('input');
  followInput.type = 'checkbox';
  followInput.checked = true;
  followInput.setAttribute('aria-label', 'Follow playback');
  makeSetting('Follow playback', followInput, true);
  const toolbarSecondaryInput = document.createElement('input');
  toolbarSecondaryInput.type = 'checkbox';
  toolbarSecondaryInput.checked = secondaryInput.checked;
  toolbarSecondaryInput.disabled = secondaryToggle.hidden;
  toolbarSecondaryInput.setAttribute('aria-label', 'Show secondary subtitles');
  makeSetting('Show secondary subtitles', toolbarSecondaryInput, true);
  const fontControls = document.createElement('span');
  fontControls.className = 'smb-setting-controls';
  const fontLabel = document.createElement('span');
  fontLabel.setAttribute('aria-hidden', 'true');
  fontLabel.textContent = 'A';
  fontControls.append(fontLabel);
  const fontDown = document.createElement('button');
  fontDown.type = 'button'; fontDown.className = 'smb-stepper'; fontDown.textContent = '−'; fontDown.setAttribute('aria-label', 'Decrease subtitle text size');
  const fontUp = document.createElement('button');
  fontUp.type = 'button'; fontUp.className = 'smb-stepper'; fontUp.textContent = '+'; fontUp.setAttribute('aria-label', 'Increase subtitle text size');
  fontControls.append(fontDown, fontUp);
  makeSetting('Subtitle text size', fontControls);
  const widthControls = document.createElement('span');
  widthControls.className = 'smb-setting-controls';
  const widthDown = document.createElement('button');
  widthDown.type = 'button'; widthDown.className = 'smb-stepper'; widthDown.textContent = '−'; widthDown.setAttribute('aria-label', 'Narrow subtitle browser');
  const widthUp = document.createElement('button');
  widthUp.type = 'button'; widthUp.className = 'smb-stepper'; widthUp.textContent = '+'; widthUp.setAttribute('aria-label', 'Widen subtitle browser');
  widthControls.append(widthDown, widthUp);
  makeSetting('Panel width', widthControls);
  const heightControls = document.createElement('span');
  heightControls.className = 'smb-setting-controls';
  const heightDown = document.createElement('button');
  heightDown.type = 'button'; heightDown.className = 'smb-stepper'; heightDown.textContent = '−'; heightDown.setAttribute('aria-label', 'Shorten subtitle panel');
  const heightValue = document.createElement('output');
  heightValue.setAttribute('aria-live', 'polite');
  const heightUp = document.createElement('button');
  heightUp.type = 'button'; heightUp.className = 'smb-stepper'; heightUp.textContent = '+'; heightUp.setAttribute('aria-label', 'Increase subtitle panel height');
  heightControls.append(heightDown, heightValue, heightUp);
  makeSetting('Panel height', heightControls);
  const offsetSettings = document.createElement('span');
  offsetSettings.className = 'smb-offset-settings';
  const offsetSettingsLeft = document.createElement('button');
  offsetSettingsLeft.type = 'button'; offsetSettingsLeft.className = 'smb-stepper'; offsetSettingsLeft.textContent = '‹'; offsetSettingsLeft.setAttribute('aria-label', 'Move subtitles earlier');
  const offsetSettingsValue = document.createElement('output');
  const offsetSettingsRight = document.createElement('button');
  offsetSettingsRight.type = 'button'; offsetSettingsRight.className = 'smb-stepper'; offsetSettingsRight.textContent = '›'; offsetSettingsRight.setAttribute('aria-label', 'Move subtitles later');
  offsetSettings.append(offsetSettingsLeft, offsetSettingsValue, offsetSettingsRight);
  makeSetting('Subtitle timing', offsetSettings);
  const settingsClose = document.createElement('button');
  settingsClose.type = 'button'; settingsClose.className = 'smb-settings-close'; settingsClose.textContent = 'Done';
  settingsClose.style.cssText = 'width:100%;margin-top:8px';
  settingsMenu.append(settingsClose);
  const offsetLeft = toolbarButton('offset-left', 'Move subtitles earlier', icon('<path d="m14 5-7 7 7 7"/>'));
  offsetLeft.classList.add('smb-offset-control');
  const offsetValue = toolbarButton('offset-value', 'Reset subtitle timing offset', '±0.00');
  offsetValue.classList.add('smb-offset', 'smb-offset-control');
  const offsetRight = toolbarButton('offset-right', 'Move subtitles later', icon('<path d="m10 5 7 7-7 7"/>'));
  offsetRight.classList.add('smb-offset-control');
  const edgeRestore = document.createElement('button');
  edgeRestore.id = 'stremio-migaku-edge-restore';
  edgeRestore.type = 'button';
  edgeRestore.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M3 5h14M3 10h14M3 15h9"/></svg>';
  edgeRestore.title = 'Show subtitle browser header';
  edgeRestore.setAttribute('aria-label', 'Show subtitle browser header');
  edgeRestore.setAttribute('aria-controls', 'stremio-migaku-cue-header');
  edgeRestore.hidden = true;
  uiHost.append(toolbar, settingsMenu, edgeRestore);
  const restoreLearningControls = () => {
    edgeRestore.hidden = true;
    header.hidden = false;
    setSplitLayout(true);
    syncToolbarPosition();
    syncSubtitleOverlayPosition();
  };
  panel.hidden = true;
  setSplitLayout(false);
  const syncToolbarPosition = () => {
    if (!toolbar.isConnected) return;
    const rect = videoLayer.getBoundingClientRect();
    toolbar.style.left = `${Math.max(12, rect.left - playerRoot.getBoundingClientRect().left + rect.width / 2)}px`;
  };
  const positionSettingsMenu = () => {
    if (settingsMenu.dataset.anchor !== 'browser') return;
    const panelRect = panel.getBoundingClientRect();
    const rootRect = playerRoot.getBoundingClientRect();
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const maxMenuHeight = Math.min(560, viewportHeight * 0.7, viewportHeight - 24);
    const minTop = rootRect.top + 8;
    const maxTop = Math.max(minTop, viewportHeight - maxMenuHeight - 8);
    const preferredTop = panelRect.top + Math.min(56, panelRect.height * 0.2);
    const viewportTop = Math.max(minTop, Math.min(preferredTop, maxTop));
    settingsMenu.style.top = `${viewportTop - rootRect.top}px`;
    settingsMenu.style.maxHeight = `${Math.max(160, Math.min(maxMenuHeight, viewportHeight - viewportTop - 8))}px`;
  };
  const toggleSettings = (anchor) => {
    const opening = settingsMenu.hidden;
    if (opening) {
      settingsMenu.dataset.anchor = anchor;
      if (anchor === 'browser') positionSettingsMenu();
      else {
        settingsMenu.style.removeProperty('top');
        settingsMenu.style.removeProperty('right');
        settingsMenu.style.removeProperty('left');
        settingsMenu.style.removeProperty('transform');
        settingsMenu.style.removeProperty('max-height');
      }
    }
    settingsMenu.hidden = !opening;
    settingsButton.setAttribute('aria-expanded', String(opening));
    moreSettingsButton.setAttribute('aria-expanded', String(opening));
    showToolbar();
  };
  const syncReturnButtonVisibility = () => {
    returnButton.hidden = toolbar.dataset.visible !== 'true' || followPlayback || !active;
  };
  const showToolbar = () => {
    toolbar.dataset.visible = 'true';
    syncReturnButtonVisibility();
    clearTimeout(window.__stremioMigakuToolbarTimer);
    if (!video.paused && settingsMenu.hidden && !toolbar.contains(document.activeElement)) {
      window.__stremioMigakuToolbarTimer = window.setTimeout(() => {
        if (!toolbar.matches(':hover') && !toolbar.contains(document.activeElement) && settingsMenu.hidden) {
          toolbar.dataset.visible = 'false';
          syncReturnButtonVisibility();
        }
      }, 2600);
    }
  };
  let overlaySyncFrame = 0;
  const scheduleSubtitleOverlayPosition = () => {
    if (overlaySyncFrame) window.cancelAnimationFrame(overlaySyncFrame);
    overlaySyncFrame = window.requestAnimationFrame(() => {
      overlaySyncFrame = 0;
      syncSubtitleOverlayPosition();
    });
  };
  const onControlsTransition = () => scheduleSubtitleOverlayPosition();
  const onPlayerActivity = () => {
    showToolbar();
    scheduleSubtitleOverlayPosition();
  };
  const onFullscreenChange = () => {
    const fullscreenRoot = document.fullscreenElement;
    const documentFullscreen = fullscreenRoot === document.documentElement || fullscreenRoot === document.body;
    if (fullscreenRoot?.contains(video) && !fullscreenRoot.contains(playerRoot) && !documentFullscreen) {
      if (!fullscreenRoot.contains(uiHost)) fullscreenRoot.append(uiHost);
    } else if (uiHost.parentElement !== playerRoot) playerRoot.append(uiHost);
    syncToolbarPosition();
    scheduleSubtitleOverlayPosition();
    showToolbar();
  };
  playerRoot.addEventListener('pointermove', onPlayerActivity, { passive: true });
  playerRoot.addEventListener('pointerdown', onPlayerActivity, { passive: true });
  playerRoot.addEventListener('touchstart', onPlayerActivity, { passive: true });
  playerRoot.addEventListener('focusin', onPlayerActivity);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  const layoutObserver = new ResizeObserver(() => {
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    syncSubtitleOverlayPosition();
    positionSettingsMenu();
  });
  layoutObserver.observe(playerRoot);
  layoutObserver.observe(videoLayer);
  layoutObserver.observe(video);
  if (controlBarLayer) layoutObserver.observe(controlBarLayer);
  const controlsMutationObserver = controlBarLayer ? new MutationObserver(scheduleSubtitleOverlayPosition) : null;
  controlsMutationObserver?.observe(controlBarLayer, {
    attributes: true,
    attributeFilter: ['class', 'style', 'aria-hidden'],
  });
  controlBarLayer?.addEventListener('transitionend', onControlsTransition);
  toolbar.addEventListener('pointerenter', () => { clearTimeout(window.__stremioMigakuToolbarTimer); toolbar.dataset.visible = 'true'; syncReturnButtonVisibility(); });
  toolbar.addEventListener('pointerleave', showToolbar);
  toolbar.addEventListener('focusin', () => { clearTimeout(window.__stremioMigakuToolbarTimer); toolbar.dataset.visible = 'true'; syncReturnButtonVisibility(); });
  toolbar.addEventListener('focusout', showToolbar);
  settingsButton.setAttribute('aria-expanded', 'false');
  settingsButton.setAttribute('aria-controls', 'stremio-migaku-player-settings');
  settingsButton.addEventListener('click', () => toggleSettings('toolbar'));
  moreSettingsButton.addEventListener('click', () => toggleSettings('browser'));
  logoButton.addEventListener('click', () => hideSubtitleBrowserHeader());
  settingsClose.addEventListener('click', () => {
    settingsMenu.hidden = true;
    settingsButton.setAttribute('aria-expanded', 'false');
    moreSettingsButton.setAttribute('aria-expanded', 'false');
    showToolbar();
  });
  edgeRestore.addEventListener('click', () => {
    restoreLearningControls();
    syncToolbarPosition();
    syncSubtitleOverlayPosition();
    showToolbar();
  });
  transcriptButton.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    transcriptButton.setAttribute('aria-pressed', String(!panel.hidden));
    transcriptButton.setAttribute('aria-label', panel.hidden ? 'Open subtitle browser' : 'Close subtitle browser');
    setSplitLayout(!panel.hidden);
    syncToolbarPosition();
    showToolbar();
  });
  followInput.addEventListener('change', () => {
    followPlayback = followInput.checked;
    syncReturnButtonVisibility();
    void chrome.storage.local.set({ followPlayback: followPlayback }).catch(() => {});
  });
  toolbarSecondaryInput.addEventListener('change', () => {
    secondaryInput.checked = toolbarSecondaryInput.checked;
    secondaryInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  secondaryInput.addEventListener('change', () => { toolbarSecondaryInput.checked = secondaryInput.checked; });
  orientationInput.addEventListener('change', () => {
    orientationMode = ['auto', 'horizontal', 'vertical'].includes(orientationInput.value)
      ? orientationInput.value : 'auto';
    void chrome.storage.local.set({ subtitleBrowserOrientation: orientationMode }).catch(() => {});
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    positionSettingsMenu();
  });
  const updatePanelHeightLabel = () => { heightValue.textContent = `${bottomPanelHeightPercent}%`; };
  const changePanelHeight = (amount) => {
    bottomPanelHeightPercent = Math.max(20, Math.min(65, bottomPanelHeightPercent + amount));
    updatePanelHeightLabel();
    if (!panel.hidden) setSplitLayout(true);
    positionSettingsMenu();
    void chrome.storage.local.set({ subtitlePanelHeightPercent: bottomPanelHeightPercent }).catch(() => {});
  };
  const changePanelWidth = (amount) => {
    railWidth = Math.max(320, Math.min(560, railWidth + amount));
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    positionSettingsMenu();
    void chrome.storage.local.set({ subtitleBrowserWidth: railWidth }).catch(() => {});
  };
  const changeSubtitleFontSize = (amount) => {
    subtitleFontSize = Math.max(14, Math.min(30, subtitleFontSize + amount));
    panel.style.setProperty('--smb-target-font-size', `${subtitleFontSize}px`);
    void chrome.storage.local.set({ subtitleFontSize }).catch(() => {});
  };
  orientationMode = 'auto';
  void chrome.storage.local.get({
    followPlayback: true,
    subtitleFontSize: 24,
    subtitleBrowserWidth: 500,
    subtitleOffsetMs: 0,
    subtitleBrowserOrientation: 'auto',
    subtitlePanelHeightPercent: 30,
  }).then((prefs) => {
    followInput.checked = prefs.followPlayback !== false;
    followPlayback = followInput.checked;
    railWidth = Math.max(320, Math.min(560, Number(prefs.subtitleBrowserWidth) || 500));
    subtitleOffsetMs = Math.max(-10_000, Math.min(10_000, Number(prefs.subtitleOffsetMs) || 0));
    subtitleFontSize = Math.max(14, Math.min(30, Number(prefs.subtitleFontSize) || 24));
    orientationMode = ['auto', 'horizontal', 'vertical'].includes(prefs.subtitleBrowserOrientation)
      ? prefs.subtitleBrowserOrientation : 'auto';
    orientationInput.value = orientationMode;
    bottomPanelHeightPercent = Math.max(20, Math.min(65, Number(prefs.subtitlePanelHeightPercent) || 30));
    updatePanelHeightLabel();
    panel.style.setProperty('--smb-target-font-size', `${subtitleFontSize}px`);
    updateOffsetLabel();
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    positionSettingsMenu();
  }).catch(() => {});
  const updateOffsetLabel = () => {
    const seconds = subtitleOffsetMs / 1000;
    const displayValue = seconds === 0 ? '±0.00' : `${seconds > 0 ? '+' : ''}${seconds.toFixed(2)}`;
    offsetValue.textContent = displayValue;
    offsetSettingsValue.textContent = `${seconds === 0 ? '0.00' : `${seconds > 0 ? '+' : ''}${seconds.toFixed(2)}`}s`;
    offsetValue.setAttribute('aria-label', `Reset subtitle timing offset, currently ${seconds.toFixed(2)} seconds`);
  };
  const updateOffset = (amount) => {
    subtitleOffsetMs = Math.max(-10_000, Math.min(10_000, subtitleOffsetMs + amount));
    updateOffsetLabel();
    void chrome.storage.local.set({ subtitleOffsetMs }).catch(() => {});
  };
  offsetLeft.addEventListener('click', () => updateOffset(-250));
  offsetRight.addEventListener('click', () => updateOffset(250));
  offsetSettingsLeft.addEventListener('click', () => updateOffset(-250));
  offsetSettingsRight.addEventListener('click', () => updateOffset(250));
  offsetValue.addEventListener('click', () => { subtitleOffsetMs = 0; updateOffsetLabel(); void chrome.storage.local.set({ subtitleOffsetMs: 0 }).catch(() => {}); });
  fontDown.addEventListener('click', () => changeSubtitleFontSize(-1));
  fontUp.addEventListener('click', () => changeSubtitleFontSize(1));
  widthDown.addEventListener('click', () => changePanelWidth(-32));
  widthUp.addEventListener('click', () => changePanelWidth(32));
  heightDown.addEventListener('click', () => changePanelHeight(-5));
  heightUp.addEventListener('click', () => changePanelHeight(5));
  mineCurrentButton.addEventListener('click', () => {
    if (active?.card) active.card.querySelector('.smb-mine')?.click();
    else { status.textContent = 'No subtitle is active at the current playback position.'; status.dataset.tone = 'error'; panel.hidden = false; setSplitLayout(true); }
    showToolbar();
  });
  const updatePlayerLayout = () => {
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    syncSubtitleOverlayPosition();
  };
  const onVisualViewportChange = () => updatePlayerLayout();
  window.visualViewport?.addEventListener('resize', onVisualViewportChange, { passive: true });
  window.visualViewport?.addEventListener('scroll', onVisualViewportChange, { passive: true });
  window.addEventListener('resize', updatePlayerLayout, { passive: true });
  video.addEventListener('resize', updatePlayerLayout);
  syncToolbarPosition();
  const pauseFollowing = () => {
    if (!active) return;
    followPlayback = false;
    followInput.checked = false;
    void chrome.storage.local.set({ followPlayback: false }).catch(() => {});
    syncReturnButtonVisibility();
  };
  list.addEventListener('wheel', pauseFollowing, { passive: true });
  list.addEventListener('touchstart', pauseFollowing, { passive: true });
  list.addEventListener('keydown', (event) => {
    if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) pauseFollowing();
  });
  list.addEventListener('pointerdown', (event) => {
    const rect = list.getBoundingClientRect();
    if (event.clientX >= rect.right - 14) pauseFollowing();
  });
  returnButton.addEventListener('click', () => {
    followPlayback = true;
    followInput.checked = true;
    void chrome.storage.local.set({ followPlayback: true }).catch(() => {});
    syncReturnButtonVisibility();
    scrollCurrent();
  });

  let pendingCaptureId = '';
  let migakuCreatorOpened = false;
  let migakuSendUnavailable = false;
  let captureInProgress = false;
  let activeMineButton = null;
  let captureTimeout;
  let capturedFiles = [];
  let capturedMedia = null;
  let requestTargetWord = '';
  let requestCueText = '';
  let requestTranslation = '';
  let requestCueStartMs = 0;
  let requestCueEndMs = 0;
  let requestVideoStartTime = 0;
  let resolveCueCapture = null;
  const settleCueCapture = (result) => {
    const resolve = resolveCueCapture;
    resolveCueCapture = null;
    resolve?.(result);
  };
  const releaseMineButton = () => {
    if (!activeMineButton) return;
    activeMineButton.disabled = false;
    activeMineButton.removeAttribute('aria-busy');
    activeMineButton.setAttribute('aria-label', 'Mine sentence');
    activeMineButton.title = 'Mine sentence';
    activeMineButton = null;
  };
  const filesFromMedia = (media) => {
    const types = {
      audio: { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav',
        ogg: 'audio/ogg', opus: 'audio/opus', webm: 'audio/webm', flac: 'audio/flac' },
      image: { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' },
    };
    return ['audio', 'image'].flatMap((kind) => {
      const asset = media?.[kind];
      const extension = String(asset?.extension || '').toLowerCase();
      const type = types[kind][extension];
      if (!type || typeof asset?.base64 !== 'string' || !asset.base64) return [];
      try {
        const binary = atob(asset.base64);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        return [new File([bytes], `stremio-cue-${kind}.${extension}`, { type })];
      } catch { return []; }
    });
  };
  const openMigakuCreator = () => new Promise((resolve) => {
    if (!activeMigakuToken) {
      migakuSendUnavailable = true;
      resolve(false);
      return;
    }
    let attempts = 0;
    const attempt = () => {
      const root = document.getElementById('MigakuShadowDom')?.shadowRoot;
      const sendButton = [...(root?.querySelectorAll('button,[role="button"]') || [])]
        .find((button) => {
          const label = `${button.getAttribute('aria-label') || ''} ${button.id || ''} ${button.title || ''}`;
          const visible = button.getClientRects().length > 0
            && getComputedStyle(button).visibility !== 'hidden';
          return visible && (/UiDictEntry\.send\.0/i.test(label)
            || /send to card creator/i.test(button.textContent || ''));
        });
      if (sendButton) {
        sendButton.click();
        migakuCreatorOpened = true;
        resolve(true);
      } else if (attempts++ < 49) {
        window.setTimeout(attempt, 100);
      } else {
        migakuSendUnavailable = true;
        resolve(false);
      }
    };
    attempt();
  });
  const requestCueCapture = (startMs, endMs, cueText = '', mineButton = null, translation = '') => {
    if (pendingCaptureId || captureInProgress) return Promise.resolve({ ok: false, error: 'Another sentence capture is active.' });
    const completion = new Promise((resolve) => { resolveCueCapture = resolve; });
    captureInProgress = true;
    activeMineButton = mineButton;
    if (activeMineButton) {
      activeMineButton.disabled = true;
      activeMineButton.setAttribute('aria-label', 'Capturing sentence');
      activeMineButton.title = 'Capturing sentence';
      activeMineButton.setAttribute('aria-busy', 'true');
    }
    migakuCreatorOpened = false;
    migakuSendUnavailable = false;
    requestCueText = String(cueText).slice(0, 5000);
    requestTranslation = normalizeText(translation).slice(0, 5000);
    requestCueStartMs = startMs;
    requestCueEndMs = endMs;
    requestVideoStartTime = video.currentTime;
    pendingCaptureId = crypto.randomUUID();
    status.textContent = usesStremioCapture
      ? 'Capturing this sentence from Stremio…'
      : 'ASBPlayer is capturing this sentence. Migaku opens when the capture finishes…';
    status.dataset.tone = '';
    if (usesStremioCapture) {
      void captureStremioCue(pendingCaptureId, startMs, endMs, requestCueText);
      return completion;
    }
    document.dispatchEvent(new CustomEvent('stremio-addon-bridge:capture', {
      detail: JSON.stringify({ requestId: pendingCaptureId, startMs, endMs, cueText: requestCueText }),
    }));
    captureTimeout = window.setTimeout(() => {
      if (!pendingCaptureId) return;
      pendingCaptureId = '';
      captureInProgress = false;
      activeMigakuToken = null;
      releaseMineButton();
      status.textContent = 'Migaku lookup is ready. ASBPlayer did not respond; check its extension approval.';
      status.dataset.tone = 'error';
      settleCueCapture({ ok: false, error: status.textContent });
    }, Math.min(60_000, Math.max(30_000, Math.max(0, endMs - startMs) + 15_000)));
    return completion;
  };
  const captureStremioCue = async (requestId, startMs, endMs, cueText) => {
    let recordingStarted = false;
    const wasPaused = video.paused;
    const clearPending = () => {
      if (pendingCaptureId === requestId) pendingCaptureId = '';
      clearTimeout(captureTimeout);
    };
    try {
      const captureState = await chrome.runtime.sendMessage({ type: 'tab-audio-capture-status' });
      if (!captureState?.running) {
        throw new Error('Audio capture is not active. Click the Stremio Migaku Bridge icon once on this Stremio tab, then retry.');
      }
    let usesMediaSource = captureState.mode === 'media-source';
      const targetTime = startMs / 1000;
      if (!usesMediaSource && (Math.abs(video.currentTime - targetTime) >= 0.08 || video.seeking)) {
        const seekDeadline = Date.now() + 20_000;
        video.currentTime = targetTime;
        const wakePausedSeek = () => {
          if (wasPaused && video.paused) void video.play().catch(() => {});
        };
        wakePausedSeek();
        while (video.seeking || Math.abs(video.currentTime - targetTime) >= 0.12 || video.readyState < 2) {
          if (Date.now() >= seekDeadline) throw new Error('Stremio did not seek to the selected sentence.');
          wakePausedSeek();
          await new Promise((resolve) => window.setTimeout(resolve, 40));
        }
        const frameDeadline = performance.now() + 2500;
        if (typeof video.requestVideoFrameCallback === 'function') {
          await new Promise((resolve, reject) => {
            let callbackId;
            const timeout = window.setTimeout(() => {
              if (callbackId != null) video.cancelVideoFrameCallback?.(callbackId);
              reject(new Error('Stremio did not render the selected sentence frame.'));
            }, 2500);
            const onFrame = (_now, metadata) => {
              if (Math.abs(metadata.mediaTime - targetTime) <= 0.75) {
                window.clearTimeout(timeout);
                resolve();
              } else if (performance.now() >= frameDeadline) {
                window.clearTimeout(timeout);
                reject(new Error('Stremio rendered a different frame than the selected sentence.'));
              } else {
                callbackId = video.requestVideoFrameCallback(onFrame);
              }
            };
            callbackId = video.requestVideoFrameCallback(onFrame);
          });
        } else {
          await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
          await new Promise((resolve) => window.setTimeout(resolve, 120));
        }
        if (wasPaused && !video.paused) video.pause();
      }
      const panelWasHidden = panel.hidden;
      const settingsWereHidden = settingsMenu.hidden;
      const toolbarVisibility = toolbar.style.visibility;
      const migakuVisibility = migakuShadowHost?.style.getPropertyValue('visibility') || '';
      const migakuVisibilityPriority = migakuShadowHost?.style.getPropertyPriority('visibility') || '';
      if (!usesMediaSource) {
        panel.hidden = true;
        setSplitLayout(false);
        toolbar.style.visibility = 'hidden';
        settingsMenu.hidden = true;
        if (migakuShadowHost) migakuShadowHost.style.setProperty('visibility', 'hidden', 'important');
        syncSubtitleOverlayPosition();
        await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
      }
      let started;
      try {
        const rect = video.getBoundingClientRect();
        started = await chrome.runtime.sendMessage({
          type: 'begin-cue-capture', requestId, cueText, startMs, endMs,
          mediaSourceUrl: /^https?:/i.test(video.currentSrc) ? video.currentSrc : config.mediaSourceUrl,
          videoRect: {
            left: rect.left, top: rect.top, width: rect.width, height: rect.height,
            viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio || 1,
          },
        });
      } finally {
        if (!usesMediaSource) {
          panel.hidden = panelWasHidden;
          setSplitLayout(!panelWasHidden);
          toolbar.style.visibility = toolbarVisibility;
          settingsMenu.hidden = settingsWereHidden;
          if (migakuShadowHost) {
            if (migakuVisibility) migakuShadowHost.style.setProperty('visibility', migakuVisibility, migakuVisibilityPriority);
            else migakuShadowHost.style.removeProperty('visibility');
          }
          syncToolbarPosition();
          syncSubtitleOverlayPosition();
        }
      }
      if (!started?.ok) throw new Error(started?.error || 'Could not start sentence capture.');
      if (started.mode === 'media-source') usesMediaSource = true;
      recordingStarted = true;
      if (usesMediaSource) {
        status.textContent = 'Extracting sentence audio and screenshot from Stremio…';
      } else {
        await video.play();
        status.textContent = 'Recording sentence audio from Stremio…';
        const deadline = performance.now() + Math.min(60_000, Math.max(12_000, (endMs - startMs) * 4 + 8_000));
        while (video.currentTime * 1000 < endMs + 80 && performance.now() < deadline) {
          if (video.ended) break;
          await new Promise((resolve) => window.setTimeout(resolve, 80));
        }
        if (video.currentTime * 1000 < endMs - 100) throw new Error('Playback stopped before the sentence finished; retry the capture.');
        if (wasPaused) video.pause();
      }
      const finished = await chrome.runtime.sendMessage({ type: 'end-cue-capture', requestId });
      recordingStarted = false;
      if (!finished?.ok) throw new Error(finished?.error || 'Could not finish sentence capture.');
      clearPending();
      await finishAndSettleCapture(finished.result || {});
    } catch (error) {
      if (recordingStarted) await chrome.runtime.sendMessage({ type: 'end-cue-capture', requestId }).catch(() => {});
      if (wasPaused) video.pause();
      clearPending();
      captureInProgress = false;
      activeMigakuToken = null;
      releaseMineButton();
      status.textContent = error.message || 'Could not capture this Stremio sentence.';
      status.dataset.tone = 'error';
      settleCueCapture({ ok: false, error: status.textContent });
    }
  };
  const captureResult = (event) => {
    let response;
    try { response = JSON.parse(event.detail); } catch { return; }
    if (!pendingCaptureId || response.requestId !== pendingCaptureId) return;
    pendingCaptureId = '';
    clearTimeout(captureTimeout);
    if (!response.ok) {
      captureInProgress = false;
      activeMigakuToken = null;
      releaseMineButton();
      status.textContent = response.error || 'ASBPlayer could not capture this cue.';
      status.dataset.tone = 'error';
      settleCueCapture({ ok: false, error: status.textContent });
      return;
    }
    void finishAndSettleCapture(response.result || {});
  };
  const finishAndSettleCapture = async (result) => {
    await finishCapture(result);
    settleCueCapture({ ok: status.dataset.tone === 'success', message: status.textContent });
  };
  const finishCapture = async (result) => {
    if (result.mediaKey) {
      try {
        const stored = await chrome.runtime.sendMessage({ type: 'get-captured-cue-media', mediaKey: result.mediaKey });
        if (!stored?.ok) throw new Error(stored?.error || 'Captured media is no longer available.');
        capturedMedia = stored.media;
        if (config.captureMode === 'asbplayer') {
          capturedFiles = filesFromMedia(stored.media);
          mediaTransfer.hidden = capturedFiles.length === 0;
          mediaTransfer.draggable = capturedFiles.length > 0;
          if (!capturedFiles.length) throw new Error('ASBPlayer returned no attachable audio or image files.');
        }
      } catch (error) {
        mediaTransfer.hidden = true;
        status.textContent = error.message || 'Could not prepare the in-memory media handoff.';
        status.dataset.tone = 'error';
        captureInProgress = false;
        activeMigakuToken = null;
        releaseMineButton();
        return;
      }
    }
    if (result.captureVerificationSupported === false) {
      status.textContent = 'Waiting for Stremio to finish playing the captured cue…';
      status.dataset.tone = '';
      const playbackDeadline = performance.now()
        + Math.min(30_000, Math.max(8_000, (requestCueEndMs - requestCueStartMs) * 2.5 + 3_000));
      while (performance.now() < playbackDeadline) {
        if (playbackFinished(video.currentTime, requestVideoStartTime, requestCueStartMs, requestCueEndMs)) break;
        await new Promise((resolve) => window.setTimeout(resolve, 100));
      }
      if (!playbackFinished(video.currentTime, requestVideoStartTime, requestCueStartMs, requestCueEndMs)) {
        status.textContent = 'Stremio did not finish playing this cue. Migaku stayed closed so the capture can complete.';
        status.dataset.tone = 'error';
        captureInProgress = false;
        activeMigakuToken = null;
        releaseMineButton();
        return;
      }
    }
    status.textContent = config.captureMode === 'native'
      ? 'Cue captured. Sending it to Migaku Memory…'
      : usesStremioCapture
        ? 'Stremio capture finished. Opening Migaku Card Creator…'
        : 'ASBPlayer capture finished. Opening Migaku Card Creator…';
    if (activeMineButton) {
      activeMineButton.setAttribute('aria-label', config.captureMode === 'native' ? 'Sending sentence to Migaku Memory' : 'Opening Migaku Card Creator');
      activeMineButton.title = config.captureMode === 'native' ? 'Sending sentence to Migaku Memory' : 'Opening Migaku Card Creator';
    }
    if (config.captureMode === 'native') {
      if (!capturedMedia || !requestTargetWord) {
        status.textContent = 'Automatic Migaku card creation failed: parsed target word or captured media is missing.';
        status.dataset.tone = 'error';
        captureInProgress = false;
        activeMigakuToken = null;
        releaseMineButton();
        return;
      }
        status.textContent = 'Sending the exact sentence, cue audio, and screenshot to Migaku Memory…';
      try {
        const saved = await chrome.runtime.sendMessage({
          type: 'create-migaku-card',
          card: {
            targetWord: requestTargetWord,
            sentence: normalizeText(requestCueText),
            translation: requestTranslation,
            media: capturedMedia,
          },
        });
        if (!saved?.ok) throw new Error(saved?.error || 'Migaku did not confirm the saved card.');
        status.textContent = saved.result?.saveConfirmed
          ? `Migaku Memory confirmed creation of “${requestTargetWord}”. Check the saved card’s sentence audio and image.`
          : `Migaku Memory handoff sent for “${requestTargetWord}”, but no save confirmation appeared. Check the visible Memory page before retrying.`;
        status.dataset.tone = saved.result?.saveConfirmed ? 'success' : 'error';
      } catch (error) {
        status.textContent = `Automatic Migaku card creation failed: ${error.message || 'unknown error'}`;
        status.dataset.tone = 'error';
      }
      capturedMedia = null;
      captureInProgress = false;
      activeMigakuToken = null;
      releaseMineButton();
      return;
    }
    await openMigakuCreator();
    if (result.audioCaptured && result.imageCaptured) {
      status.textContent = usesStremioCapture
        ? (migakuCreatorOpened
          ? 'Card Creator open · audio and screenshot ready.'
          : 'Audio and screenshot ready. Open Migaku Card Creator.')
        : (migakuCreatorOpened
          ? 'Card Creator open · audio and screenshot ready.'
          : 'Audio and screenshot ready. Open Migaku Card Creator.');
      status.dataset.tone = 'success';
    } else if (result.historyAvailable) {
      status.textContent = `Capture incomplete: ${result.audioCaptured ? 'audio captured' : 'audio missing'}, ${result.imageCaptured ? 'image captured' : 'image missing'}.`;
      status.dataset.tone = 'error';
    } else {
      status.textContent = result.captureVerificationSupported === false
        ? `${migakuCreatorOpened ? 'Migaku Card Creator opened after the cue finished. ' : migakuSendUnavailable ? 'The cue finished; use Migaku’s Send to Card Creator action. ' : 'The cue finished; Migaku lookup remains open. '}ASBPlayer accepted the cue, but this version cannot confirm audio or image.`
        : usesStremioCapture
          ? 'Capture completed, but audio or image is missing.'
          : 'ASBPlayer accepted the cue, but its API cannot confirm audio or image.';
      status.dataset.tone = '';
    }
    if (capturedFiles.length) mediaTransfer.hidden = false;
    captureInProgress = false;
    activeMigakuToken = null;
    releaseMineButton();
  };
  document.addEventListener('stremio-addon-bridge:capture-result', captureResult);
  mediaTransfer.addEventListener('dragstart', (event) => {
    if (!capturedFiles.length || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'copy';
    for (const file of capturedFiles) event.dataTransfer.items.add(file);
  });
  let panelClosed = false;
  const closePanel = () => {
    panel.hidden = true;
    header.hidden = false;
    settingsMenu.hidden = true;
    edgeRestore.hidden = true;
    transcriptButton.setAttribute('aria-pressed', 'false');
    transcriptButton.setAttribute('aria-label', 'Open subtitle browser');
    setSplitLayout(false);
    showToolbar();
  };
  const hideSubtitleBrowserHeader = () => {
    header.hidden = true;
    settingsMenu.hidden = true;
    settingsButton.setAttribute('aria-expanded', 'false');
    moreSettingsButton.setAttribute('aria-expanded', 'false');
    edgeRestore.hidden = false;
    setSplitLayout(true);
  };
  const disposePanel = () => {
    if (panelClosed) return;
    panelClosed = true;
    try {
      clearInterval(window.__stremioMigakuCueTimer);
      clearTimeout(window.__stremioMigakuToolbarTimer);
      clearTimeout(scrollTimer);
      if (overlaySyncFrame) window.cancelAnimationFrame(overlaySyncFrame);
      document.removeEventListener('stremio-addon-bridge:capture-result', captureResult);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.visualViewport?.removeEventListener('resize', onVisualViewportChange);
      window.visualViewport?.removeEventListener('scroll', onVisualViewportChange);
      playerRoot.removeEventListener('pointermove', onPlayerActivity);
      playerRoot.removeEventListener('pointerdown', onPlayerActivity);
      playerRoot.removeEventListener('touchstart', onPlayerActivity);
      playerRoot.removeEventListener('focusin', onPlayerActivity);
      window.removeEventListener('resize', updatePlayerLayout);
      video.removeEventListener('resize', updatePlayerLayout);
      layoutObserver.disconnect();
      controlsMutationObserver?.disconnect();
      controlBarLayer?.removeEventListener('transitionend', onControlsTransition);
      dockObserver.disconnect();
      cancelMigakuParser();
      window.clearTimeout(migakuDiscoveryTimeout);
      migakuLanguageObserver?.disconnect();
      migakuDiscoveryObserver?.disconnect();
      clearTimeout(captureTimeout);
      captureInProgress = false;
      activeMigakuToken = null;
      releaseMineButton();
      for (const [frame, state] of frameStyles) {
        if (!frame.isConnected) continue;
        try {
          for (const [property, [value, priority]] of Object.entries({
            'z-index': state.zIndex,
            display: state.display,
            visibility: state.visibility,
            'pointer-events': state.pointerEvents,
          })) {
            if (value) frame.style.setProperty(property, value, priority);
            else frame.style.removeProperty(property);
          }
        } catch { /* Still close the panel if ASBPlayer replaced an iframe during cleanup. */ }
      }
    } finally {
      for (const [layer, properties] of layoutBaseline) {
        for (const [property, value] of Object.entries(properties)) {
          if (value) layer.style.setProperty(property, value);
          else layer.style.removeProperty(property);
        }
      }
      if (playerRootPosition) playerRoot.style.setProperty('position', playerRootPosition);
      else playerRoot.style.removeProperty('position');
      if (migakuShadowHost?.isConnected && originalMigakuLayer) {
        if (originalMigakuLayer.position) migakuShadowHost.style.setProperty('position', originalMigakuLayer.position);
        else migakuShadowHost.style.removeProperty('position');
        if (originalMigakuLayer.zIndex) migakuShadowHost.style.setProperty('z-index', originalMigakuLayer.zIndex, originalMigakuLayer.priority);
        else migakuShadowHost.style.removeProperty('z-index');
        if (originalMigakuLayer.overflow) migakuShadowHost.style.setProperty('overflow', originalMigakuLayer.overflow, originalMigakuLayer.overflowPriority);
        else migakuShadowHost.style.removeProperty('overflow');
      }
      uiHost.remove();
    }
  };
  panel.__stremioCleanup = disposePanel;
  uiHost.__stremioCleanup = disposePanel;
  close.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closePanel();
  }, { capture: true });
  hideHeader.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    hideSubtitleBrowserHeader();
  }, { capture: true });

  window.__stremioMigakuCueTimer = setInterval(() => {
    lowerAsbFrames();
    const next = activeAt(video.currentTime * 1000 - subtitleOffsetMs);
    if (next !== active) setActiveCue(next);
    if (scrollTimer) clearTimeout(scrollTimer);
  }, 250);
  setActiveCue(activeAt(video.currentTime * 1000 - subtitleOffsetMs));
  if (config.autoOpen) {
    panel.hidden = false;
    header.hidden = false;
    edgeRestore.hidden = true;
    transcriptButton.setAttribute('aria-pressed', 'true');
    transcriptButton.setAttribute('aria-label', 'Close subtitle browser');
    setSplitLayout(true);
    syncToolbarPosition();
    syncSubtitleOverlayPosition();
  }
  return { ok: true, cueCount: rows.length, pairedCount: rows.filter((row) => row.secondary).length };
}
