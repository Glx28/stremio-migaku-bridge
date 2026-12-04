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

export function normalizeSubtitleWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function prepareNativeMigakuCueNode(element, sentence, language = '') {
  for (const className of [...element.classList]) {
    if (className.startsWith('-mgk-') || className === 'migaku-sentence' || className === 'migaku-sentence-group') {
      element.classList.remove(className);
    }
  }
  for (const attribute of [...element.attributes]) {
    if (attribute.name.startsWith('data-mgk-')) element.removeAttribute(attribute.name);
  }
  element.lang = language;
  element.textContent = normalizeSubtitleWhitespace(sentence);
  element.classList.add('migaku-sentence-group', 'migaku-sentence', 'notranslate');
  return element;
}

export function hasNativeMigakuParse(element) {
  return Boolean(element?.classList?.contains('-mgk-parsed-sentence')
    && [...(element.querySelectorAll?.('.migaku-token') || [])]
      .some((token) => token.hasAttribute('data-mgk-known-status')));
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

export function shouldPreparseMigakuCue(cue, currentTimeMs, leadMs = 8000) {
  if (!cue || !Number.isFinite(cue.row?.start) || !Number.isFinite(currentTimeMs)
    || !Number.isFinite(leadMs) || leadMs < 0) return false;
  const timeUntilCue = cue.row.start - currentTimeMs;
  return timeUntilCue >= 0 && timeUntilCue <= leadMs;
}

export function toggleCueBookmarks(bookmarkedCueIds, selectedCueIds) {
  if (!(bookmarkedCueIds instanceof Set)) throw new TypeError('A bookmark Set is required.');
  const selected = [...new Set((Array.isArray(selectedCueIds) ? selectedCueIds : [])
    .filter((id) => typeof id === 'string' && id.length))];
  if (!selected.length) return { removed: false, count: 0 };
  const remove = selected.every((id) => bookmarkedCueIds.has(id));
  for (const id of selected) {
    if (remove) bookmarkedCueIds.delete(id);
    else bookmarkedCueIds.add(id);
  }
  return { removed: remove, count: selected.length };
}

export function migakuTokenSurfaceText(token) {
  const migakuTerm = String(token?.dataset?.mgkTerm || '').split(',').map((term) => term.trim()).find(Boolean);
  if (migakuTerm) return migakuTerm;
  const surface = token?.querySelector?.('.migaku-surface')?.textContent || token?.textContent || '';
  return String(surface).replace(/\s+/g, ' ').trim();
}

export function summarizeMigakuDomTokens(tokens) {
  const unknownTerms = new Set();
  let tracked = false;
  let learning = false;
  let knownTokens = 0;
  let tokenCount = 0;
  let firstUnknownFrequency = null;
  let firstUnknownHasCard = false;
  for (const token of Array.isArray(tokens) ? tokens : []) {
    if (token?.parentElement?.closest?.('.migaku-token')) continue;
    const data = token?.dataset || {};
    const status = String(data.mgkKnownStatus || '').toUpperCase();
    if (!status) continue;
    knownTokens += 1;
    tokenCount += 1;
    const classes = token.classList;
    if (status === 'LEARNING') learning = true;
    if (data.mgkTracked === 'true' || classes?.contains('-mgk-tracked')) tracked = true;
    if (status !== 'UNKNOWN') continue;
    const terms = String(data.mgkTerm || '').split(',').map((term) => term.trim()).filter(Boolean);
    const term = String(data.mgkDictForm || terms[0] || migakuTokenSurfaceText(token)).trim();
    if (!term) continue;
    if (!unknownTerms.size) {
      const nested = [...(token?.querySelectorAll?.('.migaku-token') || [])];
      const frequency = [data.mgkFreq, ...nested.map((child) => child.dataset?.mgkFreq)]
        .map((value) => Number.parseInt(value, 10)).find(Number.isFinite);
      firstUnknownFrequency = Number.isFinite(frequency) ? frequency : null;
      firstUnknownHasCard = data.mgkHasCard === 'true' || classes?.contains('-mgk-has-card') === true
        || nested.some((child) => child.classList?.contains('-mgk-has-card'));
    }
    unknownTerms.add(term);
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

export function chooseSubtitleBrowserLayout({
  width, height, videoWidth, videoHeight, railWidth = 500,
  orientationMode = 'auto', bottomPanelHeightPercent = 30,
}) {
  const viewportWidth = Number.isFinite(width) && width > 0 ? width : 0;
  const viewportHeight = Number.isFinite(height) && height > 0 ? height : 0;
  const fallback = viewportHeight > viewportWidth && viewportWidth < 800 ? 'bottom' : 'side';
  const aspect = videoWidth > 0 && videoHeight > 0 ? videoWidth / videoHeight : viewportWidth / viewportHeight;
  if (!viewportWidth || !viewportHeight || !Number.isFinite(aspect) || aspect <= 0) {
    return {
      orientation: orientationMode === 'vertical' ? 'bottom' : orientationMode === 'horizontal' ? 'side' : fallback,
      sideWidth: 0,
      bottomHeight: 0,
      sideVideoArea: 0,
      bottomVideoArea: 0,
    };
  }
  const mobileForcedSideMinimum = orientationMode === 'horizontal' && viewportWidth <= 560
    ? Math.min(280, viewportWidth * 0.72) : 200;
  const sideWidth = Math.min(viewportWidth, 560, Math.max(mobileForcedSideMinimum,
    Math.min(Number(railWidth) || 500, viewportWidth * 0.46)));
  const minSubtitleHeight = Math.min(viewportHeight * 0.58, Math.max(180, viewportHeight * 0.3));
  const bottomVideoHeight = Math.min(
    viewportHeight - minSubtitleHeight,
    Math.max(viewportHeight * 0.28, viewportWidth / aspect),
  );
  const automaticBottomHeight = viewportHeight - bottomVideoHeight;
  const fittedArea = (boxWidth, boxHeight) => {
    const renderedWidth = Math.min(boxWidth, boxHeight * aspect);
    return renderedWidth * Math.min(boxHeight, renderedWidth / aspect);
  };
  const sideVideoArea = fittedArea(Math.max(0, viewportWidth - sideWidth), viewportHeight);
  const bottomVideoArea = fittedArea(viewportWidth, bottomVideoHeight);
  const automaticOrientation = bottomVideoArea > sideVideoArea * 1.06 ? 'bottom' : 'side';
  const orientation = orientationMode === 'vertical' ? 'bottom'
    : orientationMode === 'horizontal' ? 'side' : automaticOrientation;
  const configuredPanelPercent = Number.isFinite(Number(bottomPanelHeightPercent)) && Number(bottomPanelHeightPercent)
    ? Number(bottomPanelHeightPercent) : 30;
  const customBottomHeight = Math.min(
    viewportHeight * 0.78,
    Math.max(Math.min(140, viewportHeight * 0.42), viewportHeight * configuredPanelPercent / 100),
  );
  const renderedVideoHeight = Math.min(viewportHeight, viewportWidth / aspect);
  const letterboxSpaceBelow = Math.max(0, viewportHeight - renderedVideoHeight);
  const bottomHeight = orientation === 'bottom'
    ? Math.min(viewportHeight * 0.82, Math.max(customBottomHeight, letterboxSpaceBelow - Math.max(48, viewportHeight * 0.06)))
    : automaticBottomHeight;
  return { orientation, sideWidth, bottomHeight, sideVideoArea, bottomVideoArea };
}

export function mountCuePanel(config) {
  // chrome.scripting serializes this function without module scope. Keep every
  // helper used by the injected panel inside the function body.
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
    const mobileForcedSideMinimum = orientationMode === 'horizontal' && viewportWidth <= 560
      ? Math.min(280, viewportWidth * 0.72) : 200;
    const sideWidth = Math.min(viewportWidth, 560, Math.max(mobileForcedSideMinimum,
      Math.min(railWidth, viewportWidth * 0.46)));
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
      Math.max(Math.min(140, viewportHeight * 0.42), viewportHeight * bottomPanelHeightPercent / 100),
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
  const tokenSurfaceText = (token) => {
    const migakuTerm = String(token?.dataset?.mgkTerm || '').split(',').map((term) => term.trim()).find(Boolean);
    return normalizeText(migakuTerm || token?.querySelector?.('.migaku-surface')?.textContent || token?.textContent || '');
  };
  const prepareNativeMigakuCueNode = (element, sentence, language = '') => {
    for (const className of [...element.classList]) {
      if (className.startsWith('-mgk-') || className === 'migaku-sentence' || className === 'migaku-sentence-group') {
        element.classList.remove(className);
      }
    }
    for (const attribute of [...element.attributes]) {
      if (attribute.name.startsWith('data-mgk-')) element.removeAttribute(attribute.name);
    }
    element.lang = language;
    element.textContent = normalizeText(sentence);
    element.classList.add('migaku-sentence-group', 'migaku-sentence', 'notranslate');
    return element;
  };
  const hasNativeMigakuParse = (element) => Boolean(element?.classList?.contains('-mgk-parsed-sentence')
    && [...(element.querySelectorAll?.('.migaku-token') || [])]
      .some((token) => token.hasAttribute('data-mgk-known-status')));
  const summarizeMigakuDomTokens = (tokens) => {
    const unknownTerms = new Set();
    let tracked = false;
    let learning = false;
    let knownTokens = 0;
    let tokenCount = 0;
    let firstUnknownFrequency = null;
    let firstUnknownHasCard = false;
    for (const token of Array.isArray(tokens) ? tokens : []) {
      if (token?.parentElement?.closest?.('.migaku-token')) continue;
      const data = token?.dataset || {};
      const status = String(data.mgkKnownStatus || '').toUpperCase();
      if (!status) continue;
      knownTokens += 1;
      tokenCount += 1;
      const classes = token.classList;
      if (status === 'LEARNING') learning = true;
      if (data.mgkTracked === 'true' || classes?.contains('-mgk-tracked')) tracked = true;
      if (status !== 'UNKNOWN') continue;
      const terms = String(data.mgkTerm || '').split(',').map((term) => term.trim()).filter(Boolean);
      const term = String(data.mgkDictForm || terms[0] || tokenSurfaceText(token)).trim();
      if (!term) continue;
      if (!unknownTerms.size) {
        const nested = [...(token?.querySelectorAll?.('.migaku-token') || [])];
        const frequency = [data.mgkFreq, ...nested.map((child) => child.dataset?.mgkFreq)]
          .map((value) => Number.parseInt(value, 10)).find(Number.isFinite);
        firstUnknownFrequency = Number.isFinite(frequency) ? frequency : null;
        firstUnknownHasCard = data.mgkHasCard === 'true' || classes?.contains('-mgk-has-card') === true
          || nested.some((child) => child.classList?.contains('-mgk-has-card'));
      }
      unknownTerms.add(term);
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
  };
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
    reason: 'Stremio returned no timed target subtitle cues.',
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
  document.querySelectorAll('#stremio-migaku-player-toolbar').forEach((toolbar) => toolbar.remove());
  document.getElementById('stremio-migaku-cue-browser')?.__stremioCleanup?.();
  document.getElementById('stremio-migaku-cue-browser')?.remove();
  document.querySelectorAll('#stremio-migaku-cue-browser-style').forEach((oldStyle) => oldStyle.remove());
  const migakuRoot = document.getElementById('MigakuShadowDom')?.shadowRoot;
  migakuRoot?.querySelector('#stremio-migaku-cue-browser')?.__stremioCleanup?.();
  migakuRoot?.querySelector('#stremio-migaku-cue-browser')?.remove();
  migakuRoot?.querySelector('#stremio-migaku-cue-browser-style')?.remove();
  migakuRoot?.querySelector('#stremio-migaku-player-toolbar')?.remove();
  clearInterval(window.__stremioMigakuCueTimer);

  let injectedViewportMeta = null;
  const viewportMeta = document.querySelector('meta[name="viewport"]');
  const screenWidth = Number(window.screen?.width) || 0;
  const screenHeight = Number(window.screen?.height) || 0;
  const phoneScreen = Math.min(screenWidth, screenHeight) <= 560
    && Math.max(screenWidth, screenHeight) <= 1200;
  if (!viewportMeta && phoneScreen && window.innerWidth > screenWidth * 1.05) {
    injectedViewportMeta = document.createElement('meta');
    injectedViewportMeta.name = 'viewport';
    injectedViewportMeta.content = 'width=device-width, initial-scale=1';
    injectedViewportMeta.dataset.stremioMigakuViewport = 'true';
    document.head?.append(injectedViewportMeta);
  }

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
    #stremio-migaku-cue-browser[hidden],#stremio-migaku-player-toolbar[hidden],#stremio-migaku-subtitle-overlay[hidden],#stremio-migaku-cue-browser .smb-return[hidden],#stremio-migaku-cue-browser .smb-secondary-toggle[hidden]{display:none!important}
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
    #stremio-migaku-cue-browser .smb-tracks{display:flex;flex:0 0 auto;align-items:center;gap:6px;flex-wrap:wrap;padding:4px 12px;border-bottom:1px solid #2c2047;color:#d6cee5;font-size:11px}
    #stremio-migaku-cue-browser .smb-track{max-width:100%;overflow:hidden;padding:3px 8px;border:1px solid #443260;border-radius:999px;background:#211838;text-overflow:ellipsis;white-space:nowrap}
    #stremio-migaku-cue-browser .smb-track[data-role=target]{border-color:#795b9a;color:#f0defe;background:#35234f}
    #stremio-migaku-cue-browser .smb-filterbar{display:flex;flex:0 0 auto;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid #2c2047}
    #stremio-migaku-cue-browser .smb-filterbar select{min-width:0;flex:1;height:38px;padding:0 8px;border:1px solid #584574;border-radius:9px;color:#f2eaff;background:#241a3d;font:600 12px system-ui}
    #stremio-migaku-cue-browser .smb-filter-action{min-height:38px;padding:0 9px;border:1px solid #584574;border-radius:9px;color:#eee4fb;background:#30254f;font-size:11px;font-weight:700;white-space:nowrap}
    #stremio-migaku-cue-browser .smb-filter-action:disabled{opacity:.5;cursor:default}
    #stremio-migaku-cue-browser .smb-filter-count{flex:0 0 auto;color:#bcb1d0;font-size:10px;white-space:nowrap}
    #stremio-migaku-player-toolbar .smb-return{display:grid;flex:0 0 40px;width:40px;min-width:40px;height:40px;place-items:center;padding:0;border:1.5px solid #bd6eff;border-radius:50%;color:#f0ddff;background:#ffffff12;box-shadow:0 0 0 2px #bd6eff24}
    #stremio-migaku-player-toolbar .smb-return svg{width:19px;height:19px}
    #stremio-migaku-player-toolbar .smb-return[data-out-of-sync="true"]{border-color:#e6cbff;background:#49376c;box-shadow:0 0 0 3px #bd6eff3d}
    #stremio-migaku-player-toolbar .smb-return[hidden]{display:none}
    #stremio-migaku-cue-browser .smb-secondary-toggle{display:inline-flex;align-items:center;gap:6px;margin-left:auto;color:#c9bfd9;font-size:11px;white-space:nowrap;cursor:pointer}
    #stremio-migaku-cue-browser .smb-secondary-toggle input{width:14px;height:14px;margin:0;accent-color:var(--mg-violet)}
    #stremio-migaku-cue-browser .smb-list{min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;padding:6px 10px calc(8px + env(safe-area-inset-bottom,0px));scrollbar-color:#76579d #170f2a;scrollbar-width:thin}
    #stremio-migaku-cue-browser .smb-card{position:relative;margin:0 0 4px;padding:9px 10px;border:1px solid var(--mg-border);border-radius:12px;background:#17112b;content-visibility:auto;contain-intrinsic-size:auto 120px;transition:background-color 130ms ease,border-color 130ms ease}
    #stremio-migaku-cue-browser .smb-card[hidden]{display:none!important}
    #stremio-migaku-cue-browser .smb-card:hover{background:#211939;border-color:#574476}
    #stremio-migaku-cue-browser .smb-card[data-current=true]{border-color:var(--mg-border-active);background:var(--mg-surface-active)}
    #stremio-migaku-cue-browser .smb-row{display:grid;grid-template-columns:minmax(0,1fr) 128px;align-items:center;gap:5px}
    #stremio-migaku-cue-browser[data-narrow-side="true"] .smb-copy{grid-column:1/-1}
    #stremio-migaku-cue-browser .smb-card[data-selected=true]{border-color:#bd6eff;background:#30204f;box-shadow:inset 3px 0 #bd6eff}
    #stremio-migaku-cue-browser .smb-copy{min-width:0}
    #stremio-migaku-cue-browser .smb-card,#stremio-migaku-cue-browser .smb-row,#stremio-migaku-cue-browser .smb-copy,#stremio-migaku-cue-browser .smb-target,#stremio-migaku-cue-browser .smb-target *,#stremio-migaku-subtitle-overlay,#stremio-migaku-subtitle-overlay .smb-overlay-target,#stremio-migaku-subtitle-overlay .smb-overlay-target *{overflow:visible!important}
    #stremio-migaku-cue-browser .smb-actions{display:flex;grid-column:2;grid-row:1;flex-direction:column;align-items:center;justify-self:end;gap:2px;width:128px;min-width:128px}
    #stremio-migaku-cue-browser .smb-mine{display:grid;width:48px;height:48px;min-width:48px;min-height:48px;place-items:center;padding:0;border:1px solid #584574;border-radius:10px;color:#f4eaff;background:#30254f;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-mine svg{width:16px;height:16px;pointer-events:none}
    #stremio-migaku-cue-browser .smb-mine:hover{border-color:var(--mg-violet);background:#49376c}
    #stremio-migaku-cue-browser .smb-mine:disabled{opacity:.58;cursor:wait}
    #stremio-migaku-cue-browser .smb-target{display:block;color:var(--mg-text);font-size:var(--smb-target-font-size,24px);font-weight:500;line-height:1.38;overflow-wrap:anywhere;user-select:text!important;-webkit-user-select:text!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token,#stremio-migaku-cue-browser .smb-target .migaku-token>.migaku-ruby,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-fragment,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-surface *{font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token .migaku-reading{font-size:.55em!important;line-height:1!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token .migaku-reading rt,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-reading rp{font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended .migaku-surface{padding:0 .08em;border-radius:2px;color:#17112b!important;background:#fff!important;box-decoration-break:clone;-webkit-box-decoration-break:clone}
    #stremio-migaku-cue-browser .smb-secondary{display:block;margin-top:5px;color:#aaa1bf;font-size:var(--smb-secondary-font-size,16px);font-weight:450;line-height:1.3;overflow-wrap:anywhere}
    #stremio-migaku-cue-browser .smb-secondary[hidden]{display:none}
    #stremio-migaku-cue-browser .smb-time{display:flex;flex:0 0 128px;width:128px;min-width:128px;max-width:128px;flex-direction:column;align-items:center;justify-self:center;gap:1px;color:#f1e9fb;font:750 28px/1.1 ui-monospace,SFMono-Regular,Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;word-break:keep-all;overflow-wrap:normal}
    #stremio-migaku-cue-browser .smb-time-jump{display:grid;place-items:center;flex:0 0 128px;width:128px;min-width:128px;max-width:128px;min-height:30px;padding:1px 3px;border:0;border-radius:5px;color:inherit;background:transparent;font:inherit;font-variant-numeric:tabular-nums;text-align:center;white-space:nowrap;word-break:keep-all;overflow-wrap:normal;cursor:pointer;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-time-jump:hover{text-decoration:underline;color:#fff}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-row{grid-template-columns:minmax(0,1fr) 128px;grid-template-rows:auto;align-items:center;gap:2px 5px}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-copy{grid-column:1;grid-row:1}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-actions{grid-column:2;grid-row:1;justify-self:end}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-time{flex-direction:column;align-items:center;justify-content:center;gap:0}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-time-jump{flex-basis:128px;width:128px;min-width:128px;max-width:128px;min-height:28px;padding:0 1px;font-size:inherit}
    #stremio-migaku-cue-browser[data-layout-orientation="side"][data-narrow-side="true"] .smb-row{grid-template-columns:minmax(0,1fr) 128px;grid-template-rows:auto auto}
    #stremio-migaku-cue-browser[data-layout-orientation="side"][data-narrow-side="true"] .smb-copy{grid-column:1/-1;grid-row:1}
    #stremio-migaku-cue-browser[data-layout-orientation="side"][data-narrow-side="true"] .smb-actions{grid-column:2;grid-row:2;justify-self:end}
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
    #stremio-migaku-player-toolbar{position:absolute;z-index:3;top:max(12px,env(safe-area-inset-top,0px));left:50%;display:flex;align-items:center;gap:3px;max-width:calc(100vw - 16px);overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain;transform:translateX(-50%);padding:5px 7px;border:1px solid #ffffff36;border-radius:999px;background:#130d28d9;box-shadow:0 3px 14px #0008;backdrop-filter:blur(10px);pointer-events:auto;opacity:1;transition:opacity 520ms ease}
    #stremio-migaku-player-toolbar::-webkit-scrollbar{display:none}
    #stremio-migaku-player-toolbar[data-visible="false"]{opacity:0;pointer-events:none}
    #stremio-migaku-player-toolbar button{display:grid;flex:0 0 36px;width:36px;height:36px;place-items:center;padding:0;border:0;border-radius:50%;color:#fff;background:transparent;font:600 13px/1 system-ui;cursor:pointer;touch-action:manipulation;transition:transform 110ms ease,background-color 110ms ease}
    #stremio-migaku-player-toolbar button:hover,#stremio-migaku-player-toolbar button[aria-pressed="true"]{background:#ffffff24}
    #stremio-migaku-player-toolbar button:active{transform:scale(.9);background:#bd6eff66}
    #stremio-migaku-player-toolbar button:focus-visible{outline:2px solid #bd6eff;outline-offset:1px}
    #stremio-migaku-player-toolbar svg{width:18px;height:18px;pointer-events:none}
    #stremio-migaku-player-toolbar .smb-offset{width:54px;border-radius:8px;color:#e9dfff;font:600 11px ui-monospace,monospace}
    #stremio-migaku-player-settings .smb-offset-settings{display:flex;align-items:center;gap:5px}
    #stremio-migaku-player-settings .smb-offset-settings output{min-width:48px;text-align:center;color:#e9dfff;font:600 11px ui-monospace,monospace}
    #stremio-migaku-player-settings{position:absolute;z-index:4;top:60px;left:50%;width:min(320px,calc(100vw - 16px));max-width:calc(100vw - 16px);max-height:min(70vh,560px);overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;transform:translateX(-50%);padding:10px;border:1px solid #584574;border-radius:14px;background:#202047f2;color:#fff;box-shadow:0 8px 28px #0009;font:13px/1.4 system-ui;pointer-events:auto}
    #stremio-migaku-player-settings[hidden]{display:none}
    #stremio-migaku-player-settings .smb-setting-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;min-height:48px;padding:4px 2px;color:#e5ddef}
    #stremio-migaku-player-settings label.smb-setting-row{cursor:pointer}
    #stremio-migaku-player-settings .smb-setting-row>span:first-child{min-width:0;line-height:1.3}
    #stremio-migaku-player-settings .smb-setting-controls{display:flex;align-items:center;gap:6px}
    #stremio-migaku-player-settings input[type=checkbox]{-webkit-appearance:checkbox!important;appearance:auto!important;display:inline-block!important;position:static!important;width:18px!important;height:18px!important;min-width:18px!important;min-height:18px!important;flex:0 0 18px;margin:0!important;opacity:1!important;visibility:visible!important;pointer-events:auto!important;accent-color:#bd6eff}
    #stremio-migaku-player-settings button{display:inline-grid;place-items:center;box-sizing:border-box;width:48px!important;height:48px!important;min-width:48px!important;min-height:48px!important;flex:0 0 48px;overflow:visible!important;padding:0;border:1px solid #584574;border-radius:8px;color:#fff;background:#30254f;pointer-events:auto!important;position:relative;z-index:1;touch-action:manipulation;user-select:none;-webkit-user-select:none;transition:transform 110ms ease,background-color 110ms ease,box-shadow 110ms ease}
    #stremio-migaku-player-settings button:active{transform:scale(.92);background:#63448f;box-shadow:0 0 0 3px #bd6eff3d}
    #stremio-migaku-player-settings button::before,#stremio-migaku-player-settings button::after{pointer-events:none!important}
    #stremio-migaku-player-settings select{box-sizing:border-box;width:100%;max-width:100%;min-width:0;min-height:44px;padding:0 10px;border:1px solid #584574;border-radius:10px;color:#fff;background:#30254f;font:inherit;pointer-events:auto;touch-action:manipulation}
    #stremio-migaku-player-settings output{min-width:48px;text-align:center;color:#e9dfff;font:600 12px ui-monospace,monospace}
    #stremio-migaku-player-settings[data-anchor=browser]{left:auto;right:8px;transform:none}
    #stremio-migaku-cue-browser .smb-close,#stremio-migaku-cue-browser .smb-hide-header,#stremio-migaku-cue-browser .smb-more-settings{display:grid;flex:0 0 48px;box-sizing:border-box;width:48px!important;height:48px!important;min-width:48px!important;min-height:48px!important;place-items:center;padding:0;border-radius:8px;pointer-events:auto!important;touch-action:manipulation;position:relative;z-index:1}
    #stremio-migaku-cue-browser .smb-close svg,#stremio-migaku-cue-browser .smb-hide-header svg,#stremio-migaku-cue-browser .smb-more-settings svg{width:18px;height:18px;pointer-events:none}
    #stremio-migaku-edge-restore{width:56px;height:56px;min-width:56px;min-height:56px;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-player-toolbar button{width:48px;height:48px;min-width:48px;min-height:48px;pointer-events:auto!important;touch-action:manipulation;position:relative;z-index:1}
    #stremio-migaku-player-toolbar button svg{pointer-events:none}
    #stremio-migaku-player-settings[data-anchor=browser]{overflow-y:auto;overscroll-behavior:contain}
    @media(max-width:560px){#stremio-migaku-cue-browser{width:100%;min-width:0;border-left:0}#stremio-migaku-player-toolbar{gap:0;padding:3px}#stremio-migaku-player-toolbar button{flex-basis:48px;width:48px;height:48px}#stremio-migaku-cue-browser .smb-row{grid-template-columns:minmax(0,1fr) 128px;gap:3px}#stremio-migaku-cue-browser .smb-mine{width:48px;height:48px;min-height:48px}#stremio-migaku-cue-browser .smb-time{font-size:28px}#stremio-migaku-cue-browser .smb-target{font-size:var(--smb-target-font-size,30px)}}
    @media(hover:none) and (pointer:coarse){#stremio-migaku-cue-browser .smb-filterbar select,#stremio-migaku-cue-browser .smb-filter-action{min-height:48px}#stremio-migaku-cue-browser .smb-mine{width:48px;height:48px;min-width:48px;min-height:48px}#stremio-migaku-cue-browser .smb-time-jump{min-height:44px}#stremio-migaku-player-settings select{min-height:48px}#stremio-migaku-player-toolbar button:active,#stremio-migaku-cue-browser .smb-filter-action:active{background:#63448f;box-shadow:0 0 0 3px #bd6eff3d}}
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
  overlayTarget.lang = migakuLanguage;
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
  let panelVisibilityRevision = 0;
  const header = document.createElement('header');
  header.id = 'stremio-migaku-cue-header';
  header.className = 'smb-header notranslate migaku-app';
  header.setAttribute('translate', 'no');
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
  header.append(titleRow, parserAlert);

  const trackBar = document.createElement('div');
  trackBar.className = 'smb-tracks notranslate migaku-app';
  trackBar.setAttribute('translate', 'no');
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
  returnButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 7v5h-5M4 17v-5h5M5.64 5.64A9 9 0 0 1 20 12M4 12a9 9 0 0 0 14.36 6.36"/></svg>';
  returnButton.setAttribute('aria-label', 'Return subtitle browser to the current video cue');
  returnButton.title = 'Return to current video cue';
  returnButton.hidden = true;

  const list = document.createElement('div');
  list.className = 'smb-list';
  list.setAttribute('role', 'list');
  const elements = [];
  let refreshCueList = () => {};
  const hasMigakuRecommendedSentence = (target) => target.classList.contains('-mgk-recommended-sentence')
    || target.classList.contains('-mgk-recommended')
    || [...target.querySelectorAll('.migaku-token')].some((token) => token.classList.contains('-mgk-recommended'));
  let filteredCueItems = () => elements;
  let cueListRefreshFrame = 0;
  const filterBar = document.createElement('div');
  filterBar.className = 'smb-filterbar notranslate migaku-app';
  filterBar.setAttribute('translate', 'no');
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
  const filterCount = document.createElement('span');
  filterCount.className = 'smb-filter-count';
  filterCount.setAttribute('aria-live', 'polite');
  filterBar.append(filterSelect, selectFilteredButton, clearSelectionButton, mineSelectedButton, filterCount);
  const bookmarkScope = `${location.origin}${location.pathname}${location.hash}|${config.title || ''}|${config.targetLabel || ''}`;
  const bookmarkStorageKey = `smbCueBookmarks:${encodeURIComponent(bookmarkScope).slice(0, 220)}`;
  const bookmarkedCueIds = new Set();
  let bookmarkSelectedButton = null;
  let currentVisibleCount = 0;
  void chrome.storage.local.get(bookmarkStorageKey).then((stored) => {
    const saved = stored?.[bookmarkStorageKey];
    if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') bookmarkedCueIds.add(id);
    refreshCueList();
  }).catch(() => {});
  const updateSelectionCount = () => {
    const selectedItems = elements.filter((item) => item.selected);
    const selectedCount = selectedItems.length;
    filterCount.textContent = `${currentVisibleCount} cues · ${selectedCount} selected`;
    clearSelectionButton.disabled = selectedCount === 0;
    selectFilteredButton.disabled = currentVisibleCount === 0;
    mineSelectedButton.disabled = selectedCount === 0;
    if (bookmarkSelectedButton) {
      bookmarkSelectedButton.disabled = selectedCount === 0;
      const allBookmarked = selectedCount > 0
        && selectedItems.every((item) => bookmarkedCueIds.has(item.id));
      const label = allBookmarked ? 'Remove bookmarks from selected subtitles' : 'Bookmark selected subtitles';
      bookmarkSelectedButton.setAttribute('aria-label', label);
      bookmarkSelectedButton.title = label;
    }
  };
  let filterParseGeneration = 0;
  const parseCueFilterInChunks = async (value, generation) => {
    const chunkSize = 32;
    for (let offset = 0; offset < elements.length; offset += chunkSize) {
      if (generation !== filterParseGeneration || panel.hidden || filterSelect.value !== value) return false;
      const end = Math.min(elements.length, offset + chunkSize);
      await Promise.all(elements.slice(offset, end)
        .map((item) => ensureMigakuTokens(item).catch(() => null)));
      if (generation !== filterParseGeneration || panel.hidden || filterSelect.value !== value) return false;
      if (end < elements.length) {
        status.textContent = `Asking Migaku to parse subtitle cues… ${end.toLocaleString()} / ${elements.length.toLocaleString()}`;
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
    }
    return true;
  };
  const statusFilter = new Set(['recommended', 'one-unknown', 'unique-one-unknown', 'unknowns-1-plus', 'unknowns-2-plus', 'tracked', 'learning', 'all-known']);
  filterSelect.addEventListener('change', async () => {
    const value = filterSelect.value;
    const generation = ++filterParseGeneration;
    filterSelect.disabled = false;
    if (value === 'recommended') {
      status.textContent = 'Asking Migaku to identify recommended sentences…';
      status.dataset.tone = '';
    }
    if (statusFilter.has(value)) {
      status.textContent = value === 'recommended'
        ? 'Asking Migaku to identify recommended sentences…'
        : 'Asking Migaku to parse subtitles for this filter…';
      status.dataset.tone = '';
      try {
        filteredCueItems();
        const complete = await parseCueFilterInChunks(value, generation);
        if (!complete) return;
        if (filterSelect.value === value && status.dataset.smbParserWarning !== 'true') status.textContent = '';
      } catch (error) {
        if (filterSelect.value === value) {
          filterSelect.value = 'all';
          status.textContent = error?.message || 'Migaku could not prepare this filter.';
          status.dataset.tone = 'error';
        }
      } finally {
        if (generation === filterParseGeneration) {
          filterSelect.disabled = false;
          filteredCueItems();
          refreshCueList();
        }
      }
    } else {
      status.textContent = '';
      refreshCueList();
    }
  });
  selectFilteredButton.addEventListener('click', () => {
    for (const item of filteredCueItems()) {
      item.selected = true;
      item.card.dataset.selected = 'true';
    }
    refreshCueList();
  });
  clearSelectionButton.addEventListener('click', () => {
    for (const item of elements) {
      item.selected = false;
      delete item.card.dataset.selected;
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
  let promoteParsedCueToOverlay = () => false;
  let parserVisibilityObserver = null;
  let migakuMarkerObserver = null;
  let parserFlushTimer = 0;
  let cancelMigakuParser = () => {};
  parserRetryButton.addEventListener('click', () => retryMigakuParsing());

  const dock = document.createElement('footer');
  dock.className = 'smb-dock notranslate migaku-app';
  dock.setAttribute('translate', 'no');
  dock.hidden = true;
  dock.append(status);
  const syncDockVisibility = () => {
    status.title = status.textContent.trim();
    dock.hidden = !status.textContent.trim();
  };
  const dockObserver = new MutationObserver(syncDockVisibility);
  dockObserver.observe(status, { childList: true, characterData: true, subtree: true });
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
    const actions = document.createElement('div');
    actions.className = 'smb-actions';
    const mine = document.createElement('button');
    mine.type = 'button';
    mine.className = 'smb-mine notranslate migaku-app';
    mine.setAttribute('translate', 'no');
    mine.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 2.75h6.2l3.8 3.8v3.7M11 2.9v4h4M5 2.75v14.5h5m6.5-3.75v5M14 16h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    mine.title = 'Mine sentence';
    mine.setAttribute('aria-label', 'Mine sentence');

    let target = document.createElement('span');
    target.className = 'smb-target';
    target.classList.add('notranslate');
    target.lang = migakuLanguage;
    // Migaku observes document text. Mounting every cue at once makes it scan
    // the entire track on open, so distant cue text stays outside the DOM.
    target.dataset.smbMigakuTextState = 'unmounted';
    let clickedMigakuToken = null;
    let suppressNextCardClick = false;
    card.addEventListener('click', (event) => {
      if (suppressNextCardClick) {
        suppressNextCardClick = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const token = event.composedPath().find((entry) => entry?.nodeType === 1
        && entry.classList?.contains('migaku-token'));
      if (token && target.contains(token)) clickedMigakuToken = token;
    }, true);
    const time = document.createElement('div');
    time.className = 'smb-time notranslate migaku-app';
    time.setAttribute('translate', 'no');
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
    actions.append(mine, time);
    copy.append(target);
    if (row.secondary) {
      const second = document.createElement('span');
      second.className = 'smb-secondary notranslate migaku-app';
      second.setAttribute('translate', 'no');
      second.lang = config.secondaryLanguage || '';
      second.__stremioSecondaryText = normalizeText(row.secondary);
      second.hidden = true;
      copy.append(second);
    }
    rowLayout.append(copy, actions);
    card.append(rowLayout);
    list.append(card);
    const cueItem = { id, row, card, target, mineButton: mine, selected: false };
    let holdTimer = 0;
    let holdX = 0;
    let holdY = 0;
    const cancelHold = () => { window.clearTimeout(holdTimer); holdTimer = 0; };
    card.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button,.smb-time-jump')
        || (event.pointerType === 'mouse' && event.button !== 0)) return;
      holdX = event.clientX;
      holdY = event.clientY;
      cancelHold();
      holdTimer = window.setTimeout(() => {
        holdTimer = 0;
        cueItem.selected = !cueItem.selected;
        card.dataset.selected = String(cueItem.selected);
        suppressNextCardClick = true;
        window.setTimeout(() => { suppressNextCardClick = false; }, 1000);
        refreshCueList();
      }, 520);
    });
    card.addEventListener('pointermove', (event) => {
      if (Math.hypot(event.clientX - holdX, event.clientY - holdY) > 10) cancelHold();
    }, { passive: true });
    card.addEventListener('pointerup', cancelHold, { passive: true });
    card.addEventListener('pointercancel', cancelHold, { passive: true });
    card.addEventListener('pointerleave', cancelHold, { passive: true });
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

  const mountCueText = (item) => {
    if (!item || item.target.dataset.smbMigakuTextState !== 'unmounted') return;
    item.target.replaceChildren(document.createTextNode(normalizeText(item.row.target)));
    item.target.dataset.smbMigakuTextState = 'mounted';
    item.target.dataset.smbMigakuParseState = 'idle';
  };
  const cueStats = (item) => {
    try { return JSON.parse(item.target.dataset.smbMigakuStats || 'null'); }
    catch { return null; }
  };
  filteredCueItems = () => {
    const filter = filterSelect.value;
    const visible = [];
    const seenUnknownTerms = new Set();
    for (const item of elements) {
      let matches = false;
      switch (filter) {
        case 'all': matches = true; break;
        case 'bookmarked': matches = bookmarkedCueIds.has(item.id); break;
        case 'selected': matches = item.selected; break;
        case 'recommended': matches = hasMigakuRecommendedSentence(item.target); break;
        case 'one-unknown': {
          const stats = cueStats(item);
          matches = item.target.dataset.smbMigakuParseState === 'ready' && Boolean(stats) && stats.unknownCount === 1;
          break;
        }
        case 'unique-one-unknown': {
          const stats = cueStats(item);
          const parsed = item.target.dataset.smbMigakuParseState === 'ready' && Boolean(stats);
          const term = parsed && stats.unknownCount === 1 ? stats.unknownTerms[0] : '';
          matches = Boolean(term) && !seenUnknownTerms.has(term);
          if (term) seenUnknownTerms.add(term);
          break;
        }
        case 'unknowns-1-plus':
        case 'unknowns-2-plus':
        case 'tracked':
        case 'learning':
        case 'all-known': {
          const stats = cueStats(item);
          const parsed = item.target.dataset.smbMigakuParseState === 'ready' && Boolean(stats);
          if (filter === 'unknowns-1-plus') matches = parsed && stats.unknownCount >= 1;
          else if (filter === 'unknowns-2-plus') matches = parsed && stats.unknownCount >= 2;
          else if (filter === 'tracked') matches = parsed && stats.tracked;
          else if (filter === 'learning') matches = parsed && stats.learning;
          else matches = parsed && stats.allKnown;
          break;
        }
        default: matches = true;
      }
      if (item.card.hidden === matches) item.card.hidden = !matches;
      if (matches) visible.push(item);
    }
    const bookmarkedOption = filterSelect.querySelector('option[value="bookmarked"]');
    if (bookmarkedOption) bookmarkedOption.textContent = `Bookmarked (${bookmarkedCueIds.size})`;
    currentVisibleCount = visible.length;
    updateSelectionCount();
    return visible;
  };
  refreshCueList = () => {
    if (cueListRefreshFrame) return;
    cueListRefreshFrame = window.requestAnimationFrame(() => {
      cueListRefreshFrame = 0;
      filteredCueItems();
    });
  };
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
  const syncBrowserCueFontSizes = (size) => {
    if (Number.isFinite(size) && size > 0) panel.style.setProperty('--smb-target-font-size', `${size}px`);
  };
  if (elements.length) {
    const parseQueue = [];
    const parseResults = new Map();
    const parseRequests = new Map();
    const parseFailures = new Map();
    const lateParseObservers = new Map();
    const activeParseCancellers = new Set();
    const nearViewportItems = new Set();
    const parseConcurrency = 1;
    const parseBatchSize = 4;
    let parseBatchTimer = 0;
    let activeMigakuParses = 0;
    let parseGeneration = 0;
    const targetToItem = new WeakMap(elements.map((item) => [item.target, item]));
    const nativeMigakuTokens = (target) => [...target.querySelectorAll('.migaku-token')]
      .filter((token) => !token.parentElement?.closest?.('.migaku-token'));
    const summarizeNativeMigakuTokens = (tokens) => {
      return summarizeMigakuDomTokens(tokens);
    };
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
    const markNativeMigakuParseReady = (request, tokens = nativeMigakuTokens(request.target)) => {
      const { target, language } = request;
      target.dataset.smbMigakuStats = JSON.stringify(summarizeNativeMigakuTokens(tokens));
      target.dataset.smbMigakuParseState = 'ready';
      target.dataset.smbMigakuLanguage = language;
      parseFailures.delete(target);
      delete target.dataset.smbMigakuParseError;
      const item = targetToItem.get(target);
      if (item === active) promoteParsedCueToOverlay(item);
    };
    const clearLateParseObservers = () => {
      for (const { observer, timer } of lateParseObservers.values()) {
        observer.disconnect();
        window.clearTimeout(timer);
      }
      lateParseObservers.clear();
    };
    const watchForLateMigakuParse = (request) => {
      const { target, language, generation } = request;
      const previous = lateParseObservers.get(target);
      if (previous) {
        previous.observer.disconnect();
        window.clearTimeout(previous.timer);
        lateParseObservers.delete(target);
      }
      if (lateParseObservers.size >= 12) {
        const [oldestTarget, oldest] = lateParseObservers.entries().next().value;
        oldest.observer.disconnect();
        window.clearTimeout(oldest.timer);
        lateParseObservers.delete(oldestTarget);
      }
      let observer;
      const stop = () => {
        observer?.disconnect();
        const current = lateParseObservers.get(target);
        if (current?.observer === observer) {
          window.clearTimeout(current.timer);
          lateParseObservers.delete(target);
        }
      };
      const recover = () => {
        if (generation !== parseGeneration || !target.isConnected) return stop();
        if (String(target.lang || '') !== language || !hasNativeMigakuParse(target)) return;
        stop();
        markNativeMigakuParseReady(request);
        updateParserStatus();
        refreshCueList();
      };
      observer = new MutationObserver(recover);
      observer.observe(target, { childList: true, subtree: true, attributes: true, characterData: true });
      const timer = window.setTimeout(stop, 30000);
      lateParseObservers.set(target, { observer, timer });
      recover();
    };
    const awaitNativeMigakuParse = (request) => new Promise((resolve, reject) => {
      const { target, language, sentence, generation } = request;
      let settled = false;
      let settleTimer = 0;
      let timeout = 0;
      let observer;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(settleTimer);
        window.clearTimeout(timeout);
        observer?.disconnect();
        activeParseCancellers.delete(cancel);
        callback(value);
      };
      const fail = (message) => finish(reject, new Error(message));
      const cancel = () => fail('Subtitle browser closed.');
      const check = () => {
        if (generation !== parseGeneration) return fail('Migaku parsing was refreshed.');
        if (!target.isConnected) return fail('Subtitle cue is no longer available.');
        if (!hasNativeMigakuParse(target)) {
          window.clearTimeout(settleTimer);
          settleTimer = 0;
          return;
        }
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
          if (hasNativeMigakuParse(target)) finish(resolve, nativeMigakuTokens(target));
          else check();
        }, 180);
      };
      observer = new MutationObserver(check);
      observer.observe(target, { childList: true, subtree: true, attributes: true, characterData: true });
      activeParseCancellers.add(cancel);
      timeout = window.setTimeout(() => fail('Migaku did not render parsed tokens for this subtitle cue.'), 20000);
      target.dataset.smbMigakuParseState = 'waiting';
      target.dataset.smbMigakuLanguage = language;
      prepareNativeMigakuCueNode(target, sentence, language);
      check();
    });
    const failMigakuParse = (request, error) => {
      const { target, generation } = request;
      if (generation === parseGeneration) {
        if (String(target.lang || '') === request.language && hasNativeMigakuParse(target)) {
          markNativeMigakuParseReady(request);
          request.resolve(nativeMigakuTokens(target));
          updateParserStatus();
          refreshCueList();
          return;
        }
        const message = String(error?.message || 'Migaku parser request failed.');
        target.dataset.smbMigakuParseState = 'error';
        target.dataset.smbMigakuParseError = message;
        parseFailures.set(target, message);
        watchForLateMigakuParse(request);
      }
      request.reject(error);
    };
    const runNativeMigakuParseBatch = async (requests) => {
      for (const request of requests) {
        if (!request.target.isConnected) {
          failMigakuParse(request, new Error('Subtitle cue is no longer available.'));
          continue;
        }
        if (!request.language) {
          failMigakuParse(request, new Error('Waiting for Migaku to select a language.'));
        }
      }
      const activeRequests = requests.filter((request) => request.target.isConnected && request.language);
      const results = await Promise.allSettled(activeRequests.map(awaitNativeMigakuParse));
      results.forEach((result, index) => {
        const request = activeRequests[index];
        if (result.status === 'rejected') {
          failMigakuParse(request, result.reason);
          return;
        }
        const { target, language } = request;
        const tokens = result.value;
        markNativeMigakuParseReady(request, tokens);
        request.resolve(tokens);
      });
      updateParserStatus();
      if (statusFilter.has(filterSelect.value)) refreshCueList();
    };
    const pumpMigakuParseQueue = () => {
      if (parseBatchTimer || !parseQueue.length) return;
      parseBatchTimer = window.setTimeout(() => {
        parseBatchTimer = 0;
        for (let index = parseQueue.length - 1; index >= 0; index -= 1) {
          const request = parseQueue[index];
          if (!request.visibilityDriven || request.item === active || nearViewportItems.has(request.item)) continue;
          parseQueue.splice(index, 1);
          if (request.target.dataset.smbMigakuParseState === 'queued') {
            request.target.dataset.smbMigakuParseState = 'unmounted';
          }
          request.reject(new Error('Cue left the Migaku parse prefetch window.'));
        }
        while (activeMigakuParses < parseConcurrency && parseQueue.length) {
          const first = parseQueue.shift();
          const requests = [first];
          while (requests.length < parseBatchSize && parseQueue[0]
            && parseQueue[0].language === first.language && parseQueue[0].generation === first.generation) {
            requests.push(parseQueue.shift());
          }
          activeMigakuParses += 1;
          void runNativeMigakuParseBatch(requests).catch((error) => {
            for (const request of requests) failMigakuParse(request, error);
            updateParserStatus();
            refreshCueList();
          }).finally(() => {
            activeMigakuParses -= 1;
            pumpMigakuParseQueue();
          });
        }
      }, 16);
    };
    ensureMigakuTokens = (item, { priority = false, visibilityDriven = false } = {}) => {
      const target = item.target;
      mountCueText(item);
      const sentence = normalizeText(item.row.target);
      const language = String(document.getElementById('MigakuShadowDom')?.getAttribute('data-mgk-lang-selected') || migakuLanguage || '');
      if (!language) return Promise.reject(new Error('Waiting for Migaku to select a language.'));
      if (target.dataset.smbMigakuParseState === 'ready' && target.dataset.smbMigakuLanguage === language) {
        return Promise.resolve(nativeMigakuTokens(target));
      }
      const existingTokens = nativeMigakuTokens(target);
      if (String(target.lang || '') === language
        && existingTokens.some((token) => token.hasAttribute('data-mgk-known-status'))) {
        target.dataset.smbMigakuLanguage = language;
        target.dataset.smbMigakuParseState = 'ready';
        target.dataset.smbMigakuStats = JSON.stringify(summarizeNativeMigakuTokens(existingTokens));
        parseFailures.delete(target);
        delete target.dataset.smbMigakuParseError;
        refreshCueList();
        return Promise.resolve(existingTokens);
      }
      const pending = parseResults.get(target);
      if (pending) {
        const request = parseRequests.get(target);
        if (request && (!visibilityDriven || priority)) request.visibilityDriven = false;
        if (priority) {
          const queuedIndex = parseQueue.findIndex((request) => request.target === target);
          if (queuedIndex > 0) parseQueue.unshift(parseQueue.splice(queuedIndex, 1)[0]);
        }
        return pending;
      }
      const generation = parseGeneration;
      let queuedRequest;
      const promise = new Promise((resolve, reject) => {
        target.dataset.smbMigakuParseState = 'queued';
        queuedRequest = { item, target, language, sentence, generation, resolve, reject,
          visibilityDriven: visibilityDriven && !priority };
        parseRequests.set(target, queuedRequest);
        if (priority) parseQueue.unshift(queuedRequest);
        else parseQueue.push(queuedRequest);
        pumpMigakuParseQueue();
      }).finally(() => {
        if (parseRequests.get(target) === queuedRequest) parseRequests.delete(target);
        if (parseResults.get(target) === promise) parseResults.delete(target);
      });
      parseResults.set(target, promise);
      return promise;
    };
    const parseLookAheadPx = Math.round(Math.min(180, Math.max(80,
      (window.visualViewport?.height || window.innerHeight || 800) * 0.08)));
    migakuMarkerObserver = typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
        if (filterSelect.value !== 'recommended') return;
        const markerChanged = records.some((record) => {
          const current = typeof record.target.className === 'string' ? record.target.className : '';
          return current.includes('-mgk-recommended') || String(record.oldValue || '').includes('-mgk-recommended');
        });
        if (markerChanged) refreshCueList();
      })
      : null;
    migakuMarkerObserver?.observe(list, {
      attributes: true, attributeFilter: ['class'], attributeOldValue: true, subtree: true,
    });
    parserVisibilityObserver = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const item = targetToItem.get(entry.target);
          if (!item) continue;
          if (!entry.isIntersecting) {
            nearViewportItems.delete(item);
            continue;
          }
          nearViewportItems.add(item);
          mountCueText(item);
          void ensureMigakuTokens(item, { visibilityDriven: true }).catch(() => {});
        }
      }, { root: list, rootMargin: `${parseLookAheadPx}px 0px`, threshold: 0.01 })
      : null;
    cancelMigakuParser = () => {
      parserVisibilityObserver?.disconnect();
      parserVisibilityObserver = null;
      migakuMarkerObserver?.disconnect();
      migakuMarkerObserver = null;
      window.clearTimeout(parserFlushTimer);
      window.clearTimeout(parseBatchTimer);
      parseBatchTimer = 0;
      clearLateParseObservers();
      parseGeneration += 1;
      for (const cancel of [...activeParseCancellers]) cancel();
      if (cueListRefreshFrame) window.cancelAnimationFrame(cueListRefreshFrame);
      cueListRefreshFrame = 0;
      for (const request of parseQueue.splice(0)) request.reject(new Error('Subtitle browser closed.'));
      parseResults.clear();
      parseRequests.clear();
    };
    if (parserVisibilityObserver) {
      for (const item of elements) parserVisibilityObserver.observe(item.target);
    } else {
      for (const item of elements.slice(0, 12)) void ensureMigakuTokens(item).catch(() => {});
    }
    const visibleCueItems = () => {
      if (nearViewportItems.size) return [...nearViewportItems];
      // Observer delivers its initial visibility entries asynchronously.
      return elements.slice(0, Math.min(12, elements.length));
    };
    retryMigakuParsing = () => {
      ensureMigakuLanguageWatch();
      parseGeneration += 1;
      clearLateParseObservers();
      window.clearTimeout(parseBatchTimer);
      parseBatchTimer = 0;
      for (const cancel of [...activeParseCancellers]) cancel();
      for (const request of parseQueue.splice(0)) request.reject(new Error('Migaku parsing was refreshed.'));
      parseResults.clear();
      parseRequests.clear();
      parseFailures.clear();
      status.textContent = '';
      delete status.dataset.tone;
      delete status.dataset.smbParserWarning;
      updateParserStatus();
      for (const item of elements) {
        item.target.replaceChildren();
        item.target.dataset.smbMigakuTextState = 'unmounted';
        item.target.dataset.smbMigakuParseState = 'unmounted';
        delete item.target.dataset.smbMigakuLanguage;
        delete item.target.dataset.smbMigakuParseError;
        item.target.lang = migakuLanguage;
      }
      refreshOverlaySentence(activeOverlaySentence, active?.id || '', true);
      const parseItems = visibleCueItems().filter((item) => item !== active);
      if (active) parseItems.unshift(active);
      for (const item of parseItems) {
        void ensureMigakuTokens(item, {
          priority: item === active,
          visibilityDriven: item !== active && Boolean(parserVisibilityObserver),
        })
          .then(() => { if (item === active) promoteParsedCueToOverlay(item); })
          .catch(() => {});
      }
      syncSubtitleOverlayPosition();
    };

    const syncMigakuLanguage = (host) => {
      const selectedLanguage = host?.getAttribute('data-mgk-lang-selected') || '';
      if (selectedLanguage === migakuLanguage) return;
      migakuLanguage = selectedLanguage;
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

  let active;
  let playbackCue;
  let scrollTimer;
  let followPlayback = true;
  let autoHideToolbar = true;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scrollCurrent = () => {
    const cue = playbackCue || active;
    if (!cue || panel.hidden) return;
    const listBounds = list.getBoundingClientRect();
    const cueBounds = cue.card.getBoundingClientRect();
    if (cueBounds.top < listBounds.top) list.scrollTop -= listBounds.top - cueBounds.top;
    else if (cueBounds.bottom > listBounds.bottom) list.scrollTop += cueBounds.bottom - listBounds.bottom;
    syncReturnButtonVisibility();
  };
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
    const automaticOverlayFontSize = Math.min(72, Math.max(18,
      Math.min(videoBounds.width * 0.052, videoBounds.height * 0.085)));
    subtitleOverlay.style.fontSize = `${(subtitleOverlayFontSize || automaticOverlayFontSize) / cssScaleY}px`;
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
  refreshOverlaySentence = (sentence, cueId = '', force = false) => {
    const normalizedSentence = normalizeText(sentence);
    if (normalizedSentence === activeOverlaySentence && overlayTarget.isConnected
      && overlayTarget.lang === migakuLanguage && (!cueId || overlayTarget.dataset.smbCueId === cueId) && !force) return;
    activeOverlaySentence = normalizedSentence;
    const nextTarget = document.createElement('span');
    nextTarget.className = 'smb-overlay-target';
    nextTarget.lang = migakuLanguage;
    nextTarget.dataset.smbCueId = cueId;
    nextTarget.textContent = activeOverlaySentence;
    overlayParserObserver.disconnect();
    overlayTarget.replaceWith(nextTarget);
    overlayTarget = nextTarget;
    overlayParserObserver.observe(overlayTarget, {
      attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true,
    });
    syncSubtitleOverlayPosition();
  };
  promoteParsedCueToOverlay = (cue) => {
    const source = cue?.target;
    const tokens = source?.querySelectorAll?.('.migaku-token');
    if (!source?.classList?.contains('-mgk-parsed-sentence')
      || source.dataset.smbMigakuLanguage !== migakuLanguage
      || ![...(tokens || [])].some((token) => token.hasAttribute('data-mgk-known-status'))) return false;
    if (overlayTarget.dataset.smbCueId === cue.id
      && overlayTarget.classList.contains('-mgk-parsed-sentence')) return true;
    const nextTarget = source.cloneNode(true);
    nextTarget.classList.remove('smb-target');
    nextTarget.classList.add('smb-overlay-target');
    nextTarget.lang = migakuLanguage;
    nextTarget.dataset.smbCueId = cue.id;
    nextTarget.style.removeProperty('font-size');
    nextTarget.style.removeProperty('line-height');
    overlayParserObserver.disconnect();
    overlayTarget.replaceWith(nextTarget);
    overlayTarget = nextTarget;
    activeOverlaySentence = normalizeText(cue.row.target);
    overlayParserObserver.observe(overlayTarget, {
      attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true,
    });
    syncSubtitleOverlayPosition();
    return true;
  };
  const setActiveCue = (cue) => {
    if (cue === active) return;
    active?.card.removeAttribute('aria-current');
    active?.card.removeAttribute('data-current');
    active = cue;
    refreshOverlaySentence(cue?.row?.target || '', cue?.id || '');
    overlaySecondary.textContent = cue && secondaryInput.checked ? normalizeText(cue.row.secondary) : '';
    overlaySecondary.hidden = !overlaySecondary.textContent;
    subtitleOverlay.hidden = !cue;
    syncSubtitleOverlayPosition();
    if (active) {
      void ensureMigakuTokens(active, { priority: true })
        .then(() => { if (active === cue) promoteParsedCueToOverlay(cue); })
        .catch(() => {});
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
  const nearestCueAt = (milliseconds) => {
    let low = 0;
    let high = elements.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (elements[middle].row.start < milliseconds) low = middle + 1;
      else high = middle;
    }
    const previous = elements[low - 1];
    const next = elements[low];
    if (!previous) return next;
    if (!next) return previous;
    const previousDistance = Math.max(0, milliseconds - previous.row.end);
    const nextDistance = Math.max(0, next.row.start - milliseconds);
    return previousDistance <= nextDistance ? previous : next;
  };
  const nextCueAfter = (milliseconds) => {
    let low = 0;
    let high = elements.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (elements[middle].row.start <= milliseconds) low = middle + 1;
      else high = middle;
    }
    return elements[low];
  };
  let preparseCueId = '';
  const preparseUpcomingCue = (cue) => {
    if (!cue) {
      preparseCueId = '';
      return;
    }
    if (preparseCueId === cue.id) return;
    preparseCueId = cue.id;
    void ensureMigakuTokens(cue, { priority: true }).catch(() => {});
  };
  const videoLayer = video.closest('[class*="video-container"]') || video.parentElement;
  const controlBarLayer = playerRoot.querySelector('[class*="control-bar-layer"]');
  const layoutLayers = [videoLayer, controlBarLayer].filter(Boolean);
  const layoutBaseline = new Map(layoutLayers.map((layer) => [layer, Object.fromEntries(
    ['position', 'left', 'right', 'top', 'bottom', 'width', 'height'].map((property) => [property, layer.style.getPropertyValue(property)]),
  )]));
  let subtitleOffsetMs = 0;
  let subtitleFontSize = 0;
  let subtitleOverlayFontSize = 0;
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
      delete panel.dataset.layoutOrientation;
      delete panel.dataset.narrowSide;
      return;
    }
    const layout = chooseLayout(bounds);
    panel.dataset.layoutOrientation = layout.orientation;
    panel.dataset.narrowSide = String(layout.orientation === 'side' && layout.sideWidth < 320);
    const subtitleAreaWidth = layout.orientation === 'side' && layout.sideWidth ? layout.sideWidth : bounds.width;
    const autoFontSize = Math.min(64, Math.max(32, subtitleAreaWidth * 0.1));
    const preferredFontSize = subtitleFontSize || autoFontSize;
    const responsiveFontSize = preferredFontSize;
    const responsiveSecondaryFontSize = Math.max(12, Math.min(16, responsiveFontSize * 0.72));
    const responsiveTextStyle = `--smb-target-font-size:${responsiveFontSize}px;--smb-secondary-font-size:${responsiveSecondaryFontSize}px;`;
    syncBrowserCueFontSizes(responsiveFontSize);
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
      const originalControlsLayout = layoutBaseline.get(controlBarLayer);
      for (const property of ['top', 'bottom']) {
        const value = originalControlsLayout?.[property] || '';
        if (value) controlBarLayer.style.setProperty(property, value);
        else controlBarLayer.style.removeProperty(property);
      }
    }
  };
  const toolbar = document.createElement('nav');
  toolbar.id = 'stremio-migaku-player-toolbar';
  toolbar.classList.add('notranslate', 'migaku-app');
  toolbar.setAttribute('translate', 'no');
  toolbar.setAttribute('aria-label', 'Stremio language learning controls');
  toolbar.dataset.visible = 'true';
  const toolbarButton = (name, label, glyph, title = label) => {
    const button = document.createElement('button');
    button.dataset.action = name;
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = title;
    button.innerHTML = glyph;
    toolbar.append(button);
    return button;
  };
  const icon = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const mineCurrentButton = toolbarButton('mine', 'Mine current sentence', icon('<path d="M5 3h9l5 5v5M14 3v5h5M5 3v18h7m5-5v7m-3.5-3.5h7"/>'));
  bookmarkSelectedButton = toolbarButton('bookmark', 'Bookmark selected subtitles', icon('<path d="M6 4.5h12v15l-6-3.8-6 3.8z"/>'));
  const transcriptButton = toolbarButton('transcript', 'Open subtitle browser', icon('<path d="M4 5h16M4 10h16M4 15h10M4 20h10"/>'));
  transcriptButton.setAttribute('aria-pressed', 'false');
  const settingsButton = toolbarButton('settings', 'Learning settings', icon('<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="#202047"/><circle cx="15" cy="12" r="2" fill="#202047"/><circle cx="11" cy="18" r="2" fill="#202047"/>'));
  toolbar.append(returnButton);
  const settingsMenu = document.createElement('section');
  settingsMenu.id = 'stremio-migaku-player-settings';
  settingsMenu.classList.add('notranslate', 'migaku-app');
  settingsMenu.setAttribute('translate', 'no');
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
  orientationInput.classList.add('notranslate');
  orientationInput.setAttribute('translate', 'no');
  for (const [value, label] of [
    ['auto', 'Automatic'],
    ['horizontal', 'Horizontal · beside video'],
    ['vertical', 'Vertical · below video'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    option.classList.add('notranslate');
    option.setAttribute('translate', 'no');
    orientationInput.append(option);
  }
  makeSetting('Orientation', orientationInput);
  const followInput = document.createElement('input');
  followInput.type = 'checkbox';
  followInput.checked = true;
  followInput.setAttribute('aria-label', 'Follow playback');
  makeSetting('Follow playback', followInput, true);
  const autoHideToolbarInput = document.createElement('input');
  autoHideToolbarInput.type = 'checkbox';
  autoHideToolbarInput.checked = true;
  autoHideToolbarInput.setAttribute('aria-label', 'Auto-hide floating toolbar');
  makeSetting('Auto-hide floating toolbar', autoHideToolbarInput, true);
  const toolbarSecondaryInput = document.createElement('input');
  toolbarSecondaryInput.type = 'checkbox';
  toolbarSecondaryInput.checked = secondaryInput.checked;
  toolbarSecondaryInput.disabled = secondaryToggle.hidden;
  toolbarSecondaryInput.setAttribute('aria-label', 'Show secondary subtitles');
  makeSetting('Show secondary subtitles', toolbarSecondaryInput, true);
  const fontControls = document.createElement('span');
  fontControls.className = 'smb-setting-controls';
  const fontDown = document.createElement('button');
  fontDown.type = 'button'; fontDown.className = 'smb-stepper'; fontDown.textContent = '−'; fontDown.setAttribute('aria-label', 'Decrease subtitle text size');
  const fontValue = document.createElement('output');
  fontValue.setAttribute('aria-live', 'polite');
  fontValue.textContent = 'Auto';
  const fontUp = document.createElement('button');
  fontUp.type = 'button'; fontUp.className = 'smb-stepper'; fontUp.textContent = '+'; fontUp.setAttribute('aria-label', 'Increase subtitle text size');
  const fontAuto = document.createElement('button');
  fontAuto.type = 'button'; fontAuto.className = 'smb-stepper'; fontAuto.textContent = 'Auto'; fontAuto.setAttribute('aria-label', 'Reset subtitle browser size to automatic');
  fontControls.append(fontDown, fontValue, fontUp, fontAuto);
  const browserFontSetting = makeSetting('Subtitles', fontControls);
  const overlayFontControls = document.createElement('span');
  overlayFontControls.className = 'smb-setting-controls';
  const overlayFontDown = document.createElement('button');
  overlayFontDown.type = 'button'; overlayFontDown.className = 'smb-stepper'; overlayFontDown.textContent = '−'; overlayFontDown.setAttribute('aria-label', 'Decrease on-screen subtitle size');
  const overlayFontValue = document.createElement('output');
  overlayFontValue.setAttribute('aria-live', 'polite');
  overlayFontValue.textContent = 'Auto';
  const overlayFontUp = document.createElement('button');
  overlayFontUp.type = 'button'; overlayFontUp.className = 'smb-stepper'; overlayFontUp.textContent = '+'; overlayFontUp.setAttribute('aria-label', 'Increase on-screen subtitle size');
  const overlayFontAuto = document.createElement('button');
  overlayFontAuto.type = 'button'; overlayFontAuto.className = 'smb-stepper'; overlayFontAuto.textContent = 'Auto'; overlayFontAuto.setAttribute('aria-label', 'Reset on-screen subtitle size to automatic');
  overlayFontControls.append(overlayFontDown, overlayFontValue, overlayFontUp, overlayFontAuto);
  const overlayFontSetting = makeSetting('Subtitle', overlayFontControls);
  settingsMenu.insertBefore(overlayFontSetting, browserFontSetting);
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
  const offsetSettingsReset = document.createElement('button');
  offsetSettingsReset.type = 'button'; offsetSettingsReset.className = 'smb-stepper'; offsetSettingsReset.textContent = '↺';
  offsetSettingsReset.setAttribute('aria-label', 'Reset subtitle timing offset');
  const offsetSettingsRight = document.createElement('button');
  offsetSettingsRight.type = 'button'; offsetSettingsRight.className = 'smb-stepper'; offsetSettingsRight.textContent = '›'; offsetSettingsRight.setAttribute('aria-label', 'Move subtitles later');
  offsetSettings.append(offsetSettingsLeft, offsetSettingsValue, offsetSettingsRight, offsetSettingsReset);
  makeSetting('Subtitle timing', offsetSettings);
  const settingsClose = document.createElement('button');
  settingsClose.type = 'button'; settingsClose.className = 'smb-settings-close'; settingsClose.textContent = 'Done';
  settingsClose.style.cssText = 'width:100%;margin-top:8px';
  settingsMenu.append(settingsClose);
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
    if (settingsMenu.hidden) return;
    const anchor = settingsMenu.dataset.anchor;
    const panelRect = panel.getBoundingClientRect();
    const toolbarRect = toolbar.getBoundingClientRect();
    const rootRect = playerRoot.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportLeft = viewport?.offsetLeft || 0;
    const viewportTop = viewport?.offsetTop || 0;
    const viewportWidth = viewport?.width || document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = viewport?.height || document.documentElement.clientHeight || window.innerHeight;
    const safeTop = viewportTop + 8;
    const safeBottom = viewportTop + viewportHeight - 8;
    const menuWidth = Math.max(0, Math.min(320, viewportWidth - 16));
    const menuHeight = Math.max(0, Math.min(560, viewportHeight - 16));
    const desiredLeft = anchor === 'browser'
      ? panelRect.right - menuWidth - 12
      : toolbarRect.left + (toolbarRect.width - menuWidth) / 2;
    const left = Math.max(viewportLeft + 8, Math.min(desiredLeft, viewportLeft + viewportWidth - menuWidth - 8));
    let desiredTop = anchor === 'browser'
      ? panelRect.top + Math.min(56, panelRect.height * 0.2)
      : toolbarRect.bottom + 8;
    let maxHeight = Math.min(menuHeight, Math.max(0, safeBottom - desiredTop));
    if (anchor !== 'browser' && maxHeight < Math.min(180, menuHeight)) {
      const aboveHeight = Math.max(0, toolbarRect.top - safeTop - 8);
      if (aboveHeight > maxHeight) {
        maxHeight = Math.min(menuHeight, aboveHeight);
        desiredTop = toolbarRect.top - maxHeight - 8;
      }
    }
    const top = Math.max(safeTop, Math.min(desiredTop, safeBottom - maxHeight));
    const rootScaleX = rootRect.width / Math.max(1, playerRoot.offsetWidth);
    const rootScaleY = rootRect.height / Math.max(1, playerRoot.offsetHeight);
    const scaleX = Number.isFinite(rootScaleX) && rootScaleX > 0 ? rootScaleX : 1;
    const scaleY = Number.isFinite(rootScaleY) && rootScaleY > 0 ? rootScaleY : 1;
    settingsMenu.style.width = `${menuWidth / scaleX}px`;
    settingsMenu.style.left = `${(left - rootRect.left) / scaleX}px`;
    settingsMenu.style.right = 'auto';
    settingsMenu.style.top = `${(top - rootRect.top) / scaleY}px`;
    settingsMenu.style.maxHeight = `${Math.max(0, Math.min(maxHeight, safeBottom - top)) / scaleY}px`;
    settingsMenu.style.transform = 'none';
  };
  const toggleSettings = (anchor) => {
    const opening = settingsMenu.hidden;
    if (opening) {
      settingsMenu.dataset.anchor = anchor;
      settingsMenu.hidden = false;
      positionSettingsMenu();
      if (anchor !== 'browser' && anchor !== 'toolbar') {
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
  let returnButtonSyncFrame = 0;
  const syncReturnButtonVisibility = () => {
    const cue = playbackCue || active;
    const listBounds = list.getBoundingClientRect();
    const cueBounds = cue?.card?.getBoundingClientRect();
    const cueCenter = cueBounds ? (cueBounds.top + cueBounds.bottom) / 2 : NaN;
    const outOfSync = Boolean(cue && !panel.hidden && Number.isFinite(cueCenter)
      && (cueCenter < listBounds.top || cueCenter > listBounds.bottom));
    returnButton.dataset.outOfSync = String(outOfSync);
    returnButton.hidden = toolbar.dataset.visible !== 'true' || panel.hidden || header.hidden
      || !outOfSync;
  };
  const scheduleReturnButtonVisibilitySync = () => {
    if (returnButtonSyncFrame) return;
    returnButtonSyncFrame = window.requestAnimationFrame(() => {
      returnButtonSyncFrame = 0;
      syncReturnButtonVisibility();
    });
  };
  const showToolbar = () => {
    toolbar.dataset.visible = 'true';
    syncReturnButtonVisibility();
    clearTimeout(window.__stremioMigakuToolbarTimer);
    if (autoHideToolbar && !video.paused && settingsMenu.hidden && !toolbar.contains(document.activeElement)) {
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
    panelVisibilityRevision += 1;
    panel.hidden = !panel.hidden;
    // The floating header restore control only applies while the browser is
    // open. Closing and reopening through the toolbar always returns to the
    // normal header state.
    header.hidden = false;
    edgeRestore.hidden = true;
    settingsMenu.hidden = true;
    settingsButton.setAttribute('aria-expanded', 'false');
    moreSettingsButton.setAttribute('aria-expanded', 'false');
    transcriptButton.setAttribute('aria-pressed', String(!panel.hidden));
    transcriptButton.setAttribute('aria-label', panel.hidden ? 'Open subtitle browser' : 'Close subtitle browser');
    setSplitLayout(!panel.hidden);
    syncToolbarPosition();
    syncReturnButtonVisibility();
    if (!panel.hidden && followPlayback) requestAnimationFrame(scrollCurrent);
    showToolbar();
  });
  followInput.addEventListener('change', () => {
    followPlayback = followInput.checked;
    if (followPlayback) scrollCurrent();
    syncReturnButtonVisibility();
    void chrome.storage.local.set({ followPlayback: followPlayback }).catch(() => {});
  });
  autoHideToolbarInput.addEventListener('change', () => {
    autoHideToolbar = autoHideToolbarInput.checked;
    void chrome.storage.local.set({ autoHideToolbar }).catch(() => {});
    if (!autoHideToolbar) {
      clearTimeout(window.__stremioMigakuToolbarTimer);
      toolbar.dataset.visible = 'true';
      syncReturnButtonVisibility();
    } else showToolbar();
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
    const measured = Number.parseFloat(getComputedStyle(panel).getPropertyValue('--smb-target-font-size'));
    subtitleFontSize = Math.max(14, Math.min(180, (subtitleFontSize || measured || 36) + amount));
    fontValue.textContent = subtitleFontSize + 'px';
    panel.style.setProperty('--smb-target-font-size', `${subtitleFontSize}px`);
    syncBrowserCueFontSizes(subtitleFontSize);
    void chrome.storage.local.set({ subtitleFontSize }).catch(() => {});
  };
  const changeOverlaySubtitleFontSize = (amount) => {
    const measured = Number.parseFloat(getComputedStyle(subtitleOverlay).fontSize);
    subtitleOverlayFontSize = Math.max(12, Math.min(160, (subtitleOverlayFontSize || measured || 28) + amount));
    overlayFontValue.textContent = `${subtitleOverlayFontSize}px`;
    syncSubtitleOverlayPosition();
    void chrome.storage.local.set({ subtitleOverlayFontSize }).catch(() => {});
  };
  const resetSubtitleBrowserFontSize = () => {
    subtitleFontSize = 0;
    fontValue.textContent = 'Auto';
    panel.style.removeProperty('--smb-target-font-size');
    if (!panel.hidden) setSplitLayout(true);
    void chrome.storage.local.set({ subtitleFontSize: 0 }).catch(() => {});
  };
  const resetOverlaySubtitleFontSize = () => {
    subtitleOverlayFontSize = 0;
    overlayFontValue.textContent = 'Auto';
    syncSubtitleOverlayPosition();
    void chrome.storage.local.set({ subtitleOverlayFontSize: 0 }).catch(() => {});
  };
  orientationMode = 'auto';
  void chrome.storage.local.get({
    followPlayback: true,
    autoHideToolbar: true,
    subtitleFontSize: 0,
    subtitleOverlayFontSize: 0,
    subtitleBrowserWidth: 500,
    subtitleOffsetMs: 0,
    subtitleBrowserOrientation: 'auto',
    subtitlePanelHeightPercent: 30,
  }).then((prefs) => {
    followInput.checked = prefs.followPlayback !== false;
    followPlayback = followInput.checked;
    autoHideToolbarInput.checked = prefs.autoHideToolbar !== false;
    autoHideToolbar = autoHideToolbarInput.checked;
    railWidth = Math.max(320, Math.min(560, Number(prefs.subtitleBrowserWidth) || 500));
    subtitleOffsetMs = Math.max(-10_000, Math.min(10_000, Number(prefs.subtitleOffsetMs) || 0));
    subtitleFontSize = Number.isFinite(Number(prefs.subtitleFontSize)) && Number(prefs.subtitleFontSize) > 0
      ? Math.max(14, Math.min(120, Number(prefs.subtitleFontSize))) : 0;
    fontValue.textContent = subtitleFontSize ? subtitleFontSize + 'px' : 'Auto';
    subtitleOverlayFontSize = Number.isFinite(Number(prefs.subtitleOverlayFontSize)) && Number(prefs.subtitleOverlayFontSize) > 0
      ? Math.max(12, Math.min(96, Number(prefs.subtitleOverlayFontSize))) : 0;
    overlayFontValue.textContent = subtitleOverlayFontSize ? `${subtitleOverlayFontSize}px` : 'Auto';
    orientationMode = ['auto', 'horizontal', 'vertical'].includes(prefs.subtitleBrowserOrientation)
      ? prefs.subtitleBrowserOrientation : 'auto';
    orientationInput.value = orientationMode;
    bottomPanelHeightPercent = Math.max(20, Math.min(65, Number(prefs.subtitlePanelHeightPercent) || 30));
    updatePanelHeightLabel();
    if (subtitleFontSize) panel.style.setProperty('--smb-target-font-size', `${subtitleFontSize}px`);
    else panel.style.removeProperty('--smb-target-font-size');
    updateOffsetLabel();
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    positionSettingsMenu();
    syncReturnButtonVisibility();
    if (followPlayback && !panel.hidden) requestAnimationFrame(scrollCurrent);
  }).catch(() => {});
  const updateOffsetLabel = () => {
    const seconds = subtitleOffsetMs / 1000;
    const displayValue = seconds === 0 ? '±0.00' : `${seconds > 0 ? '+' : ''}${seconds.toFixed(2)}`;
    offsetSettingsValue.textContent = `${seconds === 0 ? '0.00' : `${seconds > 0 ? '+' : ''}${seconds.toFixed(2)}`}s`;
    offsetSettingsReset.setAttribute('aria-label', `Reset subtitle timing offset, currently ${seconds.toFixed(2)} seconds`);
  };
  const updateOffset = (amount) => {
    subtitleOffsetMs = Math.max(-10_000, Math.min(10_000, subtitleOffsetMs + amount));
    updateOffsetLabel();
    void chrome.storage.local.set({ subtitleOffsetMs }).catch(() => {});
  };
  offsetSettingsLeft.addEventListener('click', () => updateOffset(-250));
  offsetSettingsRight.addEventListener('click', () => updateOffset(250));
  offsetSettingsReset.addEventListener('click', () => { subtitleOffsetMs = 0; updateOffsetLabel(); void chrome.storage.local.set({ subtitleOffsetMs: 0 }).catch(() => {}); });
  fontDown.addEventListener('click', () => changeSubtitleFontSize(-2));
  fontUp.addEventListener('click', () => changeSubtitleFontSize(2));
  fontAuto.addEventListener('click', resetSubtitleBrowserFontSize);
  overlayFontDown.addEventListener('click', () => changeOverlaySubtitleFontSize(-2));
  overlayFontUp.addEventListener('click', () => changeOverlaySubtitleFontSize(2));
  overlayFontAuto.addEventListener('click', resetOverlaySubtitleFontSize);
  widthDown.addEventListener('click', () => changePanelWidth(-32));
  widthUp.addEventListener('click', () => changePanelWidth(32));
  heightDown.addEventListener('click', () => changePanelHeight(-5));
  heightUp.addEventListener('click', () => changePanelHeight(5));
  mineCurrentButton.addEventListener('click', () => {
    if (active?.card) active.card.querySelector('.smb-mine')?.click();
    else { status.textContent = 'No subtitle is active at the current playback position.'; status.dataset.tone = 'error'; panel.hidden = false; setSplitLayout(true); }
    showToolbar();
  });
  bookmarkSelectedButton.addEventListener('click', () => {
    const selectedItems = elements.filter((item) => item.selected);
    if (!selectedItems.length) return;
    const result = toggleCueBookmarks(bookmarkedCueIds, selectedItems.map((item) => item.id));
    void chrome.storage.local.set({ [bookmarkStorageKey]: [...bookmarkedCueIds] }).catch(() => {});
    refreshCueList();
    status.textContent = result.removed
      ? `Removed bookmarks from ${result.count} selected subtitle${result.count === 1 ? '' : 's'}.`
      : `Bookmarked ${result.count} selected subtitle${result.count === 1 ? '' : 's'}.`;
    status.dataset.tone = 'success';
    showToolbar();
  });
  const updatePlayerLayout = () => {
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    syncSubtitleOverlayPosition();
    positionSettingsMenu();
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
  list.addEventListener('scroll', scheduleReturnButtonVisibilitySync, { passive: true });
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
  let captureInProgress = false;
  let activeMineButton = null;
  let captureTimeout;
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
    requestCueText = String(cueText).slice(0, 5000);
    requestTranslation = normalizeText(translation).slice(0, 5000);
    requestCueStartMs = startMs;
    requestCueEndMs = endMs;
    requestVideoStartTime = video.currentTime;
    pendingCaptureId = crypto.randomUUID();
    status.textContent = 'Capturing this sentence from Stremio…';
    status.dataset.tone = '';
    void captureStremioCue(pendingCaptureId, startMs, endMs, requestCueText);
    return completion;
  };
  const captureStremioCue = async (requestId, startMs, endMs, cueText) => {
    let recordingStarted = false;
    let resumePlaybackAfterFailure = false;
    const wasPaused = video.paused;
    const clearPending = () => {
      if (pendingCaptureId === requestId) pendingCaptureId = '';
      clearTimeout(captureTimeout);
    };
    try {
      const captureState = await chrome.runtime.sendMessage({ type: 'tab-audio-capture-status' });
      if (!captureState?.running) {
        throw new Error('Audio capture is not active. Click the Native extension icon once on this Stremio tab, then retry.');
      }
    let usesMediaSource = captureState.mode === 'media-source';
      const targetTime = startMs / 1000;
      if (!usesMediaSource && (Math.abs(video.currentTime - targetTime) >= 0.08 || video.seeking)) {
        const seekDeadline = Date.now() + 20_000;
        // Hold playback at the cue while the browser completes the seek. If the
        // video keeps running, a fast seek can pass the narrow readiness window
        // before this loop observes it and falsely report a seek failure.
        if (!wasPaused) resumePlaybackAfterFailure = true;
        video.pause();
        video.currentTime = targetTime;
        while (video.seeking || Math.abs(video.currentTime - targetTime) >= 0.12 || video.readyState < 2) {
          if (Date.now() >= seekDeadline) throw new Error('Stremio did not seek to the selected sentence.');
          await new Promise((resolve) => window.setTimeout(resolve, 40));
        }
        const frameDeadline = performance.now() + 2500;
        const resumeForFrame = video.paused;
        const frameMuteState = video.muted;
        try {
          // A paused seek can leave the last decoded frame on screen. Briefly
          // play muted so Chrome submits the cue frame to the compositor.
          if (resumeForFrame) {
            video.muted = true;
            await video.play();
          }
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
        } finally {
          if (resumeForFrame) {
            video.pause();
            video.muted = frameMuteState;
          }
        }
      }
      if (!usesMediaSource && !video.paused) {
        video.pause();
        resumePlaybackAfterFailure = !wasPaused;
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
        resumePlaybackAfterFailure = false;
        status.textContent = 'Recording sentence audio from Stremio…';
        const postRollMs = Number.isFinite(started.postRollMs) ? Math.max(0, started.postRollMs) : 0;
        const recordingEndMs = endMs + postRollMs;
        const captureStartedAt = performance.now();
        const fallbackPlaybackRate = Number(video.playbackRate) > 0 ? Number(video.playbackRate) : 1;
        const playbackRate = Number(started.playbackRate) > 0 ? Number(started.playbackRate) : fallbackPlaybackRate;
        const captureStartMs = Math.max(0, startMs - (Number.isFinite(started.preRollMs) ? started.preRollMs : 0));
        const expectedWallMs = (recordingEndMs - captureStartMs) / playbackRate;
        const initialTimeoutMs = Number.isFinite(started.initialMs)
          ? started.initialMs : Math.max(12_000, expectedWallMs + 10_000);
        const hardTimeoutMs = Number.isFinite(started.hardLimitMs)
          ? Math.max(initialTimeoutMs, started.hardLimitMs) : expectedWallMs + 120_000;
        let deadline = captureStartedAt + initialTimeoutMs;
        const hardDeadline = captureStartedAt + hardTimeoutMs;
        let lastDeadlineCheckAt = captureStartedAt;
        let bufferingSince = 0;
        const markBuffering = () => {
          if (!video.paused && !video.ended && !bufferingSince) bufferingSince = performance.now();
        };
        const markPlaybackResumed = () => { bufferingSince = 0; };
        video.addEventListener('waiting', markBuffering);
        video.addEventListener('stalled', markBuffering);
        video.addEventListener('playing', markPlaybackResumed);
        video.addEventListener('canplay', markPlaybackResumed);
        try {
          while (video.currentTime * 1000 < recordingEndMs) {
            const now = performance.now();
            if (video.ended) break;
            if (!video.paused && video.readyState < 3) markBuffering();
            if (bufferingSince) deadline = Math.min(hardDeadline, deadline + Math.max(0, now - lastDeadlineCheckAt));
            lastDeadlineCheckAt = now;
            if (now >= deadline) break;
            await new Promise((resolve) => window.setTimeout(resolve, 80));
          }
        } finally {
          video.removeEventListener('waiting', markBuffering);
          video.removeEventListener('stalled', markBuffering);
          video.removeEventListener('playing', markPlaybackResumed);
          video.removeEventListener('canplay', markPlaybackResumed);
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
      else if (resumePlaybackAfterFailure) await video.play().catch(() => {});
      clearPending();
      captureInProgress = false;
      activeMigakuToken = null;
      releaseMineButton();
      status.textContent = error.message || 'Could not capture this Stremio sentence.';
      status.dataset.tone = 'error';
      settleCueCapture({ ok: false, error: status.textContent });
    }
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
      } catch (error) {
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
    status.textContent = 'Cue captured. Sending it to Migaku Memory…';
    if (activeMineButton) {
      activeMineButton.setAttribute('aria-label', 'Sending sentence to Migaku Memory');
      activeMineButton.title = 'Sending sentence to Migaku Memory';
    }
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
  };
  let panelClosed = false;
  const closePanel = () => {
    panelVisibilityRevision += 1;
    filterParseGeneration += 1;
    filterSelect.disabled = false;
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
    syncReturnButtonVisibility();
  };
  const disposePanel = () => {
    if (panelClosed) return;
    panelClosed = true;
    try {
      clearInterval(window.__stremioMigakuCueTimer);
      clearTimeout(window.__stremioMigakuToolbarTimer);
      clearTimeout(scrollTimer);
      if (overlaySyncFrame) window.cancelAnimationFrame(overlaySyncFrame);
      if (returnButtonSyncFrame) window.cancelAnimationFrame(returnButtonSyncFrame);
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
      injectedViewportMeta?.remove();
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
    const time = video.currentTime * 1000 - subtitleOffsetMs;
    const next = activeAt(time);
    const previousPlaybackCue = playbackCue;
    playbackCue = next || nearestCueAt(time);
    if (next !== active) setActiveCue(next);
    else if (playbackCue !== previousPlaybackCue) syncReturnButtonVisibility();
    if (followPlayback && playbackCue && playbackCue !== previousPlaybackCue) scrollCurrent();
    const upcomingCue = nextCueAfter(time);
    preparseUpcomingCue(shouldPreparseMigakuCue(upcomingCue, time) ? upcomingCue : null);
    if (scrollTimer) clearTimeout(scrollTimer);
  }, 250);
  const initialTime = video.currentTime * 1000 - subtitleOffsetMs;
  const initialActiveCue = activeAt(initialTime);
  playbackCue = initialActiveCue || nearestCueAt(initialTime);
  setActiveCue(initialActiveCue);
  const initialUpcomingCue = nextCueAfter(initialTime);
  preparseUpcomingCue(shouldPreparseMigakuCue(initialUpcomingCue, initialTime) ? initialUpcomingCue : null);
  if (config.autoOpen) {
    const autoOpenRevision = ++panelVisibilityRevision;
    panel.hidden = false;
    header.hidden = false;
    edgeRestore.hidden = true;
    transcriptButton.setAttribute('aria-pressed', 'true');
    transcriptButton.setAttribute('aria-label', 'Close subtitle browser');
    setSplitLayout(true);
    syncToolbarPosition();
    syncSubtitleOverlayPosition();
    syncReturnButtonVisibility();
    if (followPlayback) requestAnimationFrame(() => requestAnimationFrame(scrollCurrent));
    // The player can finish its own refresh/layout work just after this
    // injected mount. Reassert the requested open state once that settles,
    // unless the user explicitly toggled or closed the browser in between.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (panelVisibilityRevision !== autoOpenRevision || !panel.isConnected) return;
      panel.hidden = false;
      header.hidden = false;
      edgeRestore.hidden = true;
      transcriptButton.setAttribute('aria-pressed', 'true');
      transcriptButton.setAttribute('aria-label', 'Close subtitle browser');
      setSplitLayout(true);
      syncToolbarPosition();
      syncSubtitleOverlayPosition();
      syncReturnButtonVisibility();
    }));
  }
  return { ok: true, cueCount: rows.length, pairedCount: rows.filter((row) => row.secondary).length };
}
