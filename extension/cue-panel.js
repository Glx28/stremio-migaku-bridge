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

export function removeBracketedSubtitleText(text) {
  const source = String(text || '');
  const pairs = new Map([['(', ')'], ['[', ']'], ['（', '）'], ['［', '］'], ['【', '】']]);
  let output = '';
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (!pairs.has(character)) {
      output += character;
      continue;
    }
    const stack = [pairs.get(character)];
    let closeIndex = -1;
    for (let cursor = index + 1; cursor < source.length; cursor += 1) {
      const nested = source[cursor];
      if (pairs.has(nested)) stack.push(pairs.get(nested));
      else if (nested === stack.at(-1)) {
        stack.pop();
        if (!stack.length) { closeIndex = cursor; break; }
      }
    }
    if (closeIndex >= 0) index = closeIndex;
    else output += character;
  }
  return normalizeSubtitleWhitespace(output).replace(/\s+([,.;:!?，。！？、])/gu, '$1');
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
  return Boolean((element?.classList?.contains('-mgk-parsed-sentence')
    || element?.classList?.contains('-mgk-parsed-group'))
    && [...(element.querySelectorAll?.('.migaku-token') || [])]
      .some((token) => token.hasAttribute('data-mgk-known-status')));
}

export function hasMigakuStartedParsing(element) {
  const markers = ['-mgk-processing', '-mgk-processed', '-mgk-parsed-sentence', '-mgk-parsed-group'];
  return Boolean(markers.some((marker) => element?.classList?.contains(marker))
    || element?.hasAttribute?.('data-mgk-ready')
    || element?.hasAttribute?.('data-mgk-processing')
    || element?.querySelector?.('.migaku-token'));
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

export function computeMigakuParseLookAheadPx(viewportHeight) {
  const height = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  return Math.round(Math.min(3200, Math.max(1000, height * 2.5)));
}

export function computeMigakuParsePrefetchMargins(viewportHeight, direction = 'down') {
  const height = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const ahead = Math.round(Math.min(4800, Math.max(1200, height * 3.5)));
  const behind = Math.round(Math.min(1200, Math.max(240, height * 0.75)));
  return direction === 'up'
    ? { top: ahead, bottom: behind }
    : { top: behind, bottom: ahead };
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
  const minUsefulPanelHeight = viewportWidth <= 1100
    ? Math.min(280, Math.max(240, viewportHeight * 0.46))
    : Math.min(200, viewportHeight * 0.35);
  const automaticOrientation = viewportHeight - bottomVideoHeight >= minUsefulPanelHeight
    && bottomVideoArea > sideVideoArea * 1.06 ? 'bottom' : 'side';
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

export function computeVideoAdjacentPanelBounds(videoRect, viewport, {
  minWidth = 280,
  maxWidth = 500,
  mediaWidth = 0,
  mediaHeight = 0,
} = {}) {
  const viewportWidth = Number(viewport?.width);
  const viewportHeight = Number(viewport?.height);
  const rectLeft = Number(videoRect?.left ?? 0);
  const rectRight = Number(videoRect?.right);
  const top = Number(videoRect?.top);
  const videoBottom = Number(videoRect?.bottom);
  if (![viewportWidth, viewportHeight, rectLeft, rectRight, top, videoBottom].every(Number.isFinite)
    || viewportWidth <= 0 || viewportHeight <= 0) return null;
  const aspect = Number(mediaWidth) > 0 && Number(mediaHeight) > 0
    ? Number(mediaWidth) / Number(mediaHeight) : 0;
  const rectWidth = Math.max(0, rectRight - rectLeft);
  const rectHeight = Math.max(0, videoBottom - top);
  const containWidth = aspect > 0 && rectHeight > 0
    ? Math.min(rectWidth, rectHeight * aspect) : rectWidth;
  const contentLeft = rectLeft + (rectWidth - containWidth) / 2;
  const contentRight = contentLeft + containWidth;
  const rightGap = Math.max(0, viewportWidth - contentRight);
  const leftGap = Math.max(0, contentLeft);
  const useRight = rightGap >= minWidth || rightGap >= leftGap;
  const left = useRight ? contentRight : contentLeft - Math.min(maxWidth, leftGap);
  const width = Math.floor(Math.min(maxWidth, useRight ? rightGap : leftGap));
  const mobileLandscape = viewportWidth <= 1000 && viewportHeight <= 520;
  const height = mobileLandscape
    ? Math.floor(viewportHeight - Math.max(0, top))
    : Math.floor(Math.min(videoBottom, viewportHeight) - Math.max(0, top));
  if (width < minWidth || height < 160) return null;
  return { left: Math.ceil(left), top: Math.max(0, Math.floor(top)), width, height };
}

export function computeCrunchyrollOverlayBounds(viewport, preferredPanelWidth = 500) {
  const width = Number(viewport?.width);
  const height = Number(viewport?.height);
  if (![width, height, preferredPanelWidth].every(Number.isFinite) || width <= 16 || height < 176) return null;
  const narrow = width < 920;
  const requestedWidth = Math.max(280, Math.min(560, preferredPanelWidth));
  const panelWidth = narrow ? width : Math.min(requestedWidth, width - 640);
  const panelHeight = Math.floor(Math.max(160, Math.min(narrow ? height * 0.56 : height * 0.72, height - 16)));
  return {
    orientation: narrow ? 'bottom' : 'side',
    left: narrow ? 0 : Math.max(8, width - panelWidth - 8),
    top: narrow ? Math.max(0, Math.floor(height - panelHeight)) : Math.max(8, Math.floor((height - panelHeight) / 2)),
    width: panelWidth,
    height: panelHeight,
  };
}

export function computeCrunchyrollFullscreenSplit(viewport, maxPanelWidth = 500) {
  const width = Number(viewport?.width);
  const height = Number(viewport?.height);
  if (![width, height, maxPanelWidth].every(Number.isFinite) || width < 920 || height < 400) return null;
  const requestedWidth = Math.max(280, Math.min(560, maxPanelWidth));
  const panelWidth = Math.min(requestedWidth, width - 640);
  if (panelWidth < 280) return null;
  return { playerWidth: width - panelWidth, panelLeft: width - panelWidth, panelWidth, height };
}

export function mountCuePanel(config) {
  // chrome.scripting serializes this function without module scope. Keep every
  // helper used by the injected panel inside the function body.
  const shouldPreparseMigakuCue = (cue, currentTimeMs, leadMs = 8000) => {
    if (!cue || !Number.isFinite(cue.row?.start) || !Number.isFinite(currentTimeMs)
      || !Number.isFinite(leadMs) || leadMs < 0) return false;
    const timeUntilCue = cue.row.start - currentTimeMs;
    return timeUntilCue >= 0 && timeUntilCue <= leadMs;
  };
  const toggleCueBookmarks = (bookmarkedCueIds, selectedCueIds) => {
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
  };
  const sourceLabel = String(config.sourceLabel || 'Stremio');
  const adjacentPanelBounds = (videoRect, viewport, mediaSize, preferredPanelWidth = 500) => {
    const viewportWidth = Number(viewport?.width);
    const viewportHeight = Number(viewport?.height);
    const rectLeft = Number(videoRect?.left ?? 0);
    const rectRight = Number(videoRect?.right);
    const top = Number(videoRect?.top);
    const videoBottom = Number(videoRect?.bottom);
    if (![viewportWidth, viewportHeight, rectLeft, rectRight, top, videoBottom].every(Number.isFinite)
      || viewportWidth <= 0 || viewportHeight <= 0) return null;
    const mediaWidth = Number(mediaSize?.width);
    const mediaHeight = Number(mediaSize?.height);
    const aspect = mediaWidth > 0 && mediaHeight > 0 ? mediaWidth / mediaHeight : 0;
    const rectWidth = Math.max(0, rectRight - rectLeft);
    const rectHeight = Math.max(0, videoBottom - top);
    const containWidth = aspect > 0 && rectHeight > 0 ? Math.min(rectWidth, rectHeight * aspect) : rectWidth;
    const contentLeft = rectLeft + (rectWidth - containWidth) / 2;
    const contentRight = contentLeft + containWidth;
    const rightGap = Math.max(0, viewportWidth - contentRight);
    const leftGap = Math.max(0, contentLeft);
    const useRight = rightGap >= 280 || rightGap >= leftGap;
    const maxPanelWidth = Math.max(280, Math.min(560, Number(preferredPanelWidth) || 500));
    const left = useRight ? contentRight : contentLeft - Math.min(maxPanelWidth, leftGap);
    const width = Math.floor(Math.min(maxPanelWidth, useRight ? rightGap : leftGap));
    const mobileLandscape = viewportWidth <= 1000 && viewportHeight <= 520;
    const height = mobileLandscape
      ? Math.floor(viewportHeight - Math.max(0, top))
      : Math.floor(Math.min(videoBottom, viewportHeight) - Math.max(0, top));
    if (width < 280 || height < 160) return null;
    return { left: Math.ceil(left), top: Math.max(0, Math.floor(top)), width, height };
  };
  const crunchyrollOverlayBounds = (viewport, preferredPanelWidth = 500) => {
    const width = Number(viewport?.width);
    const height = Number(viewport?.height);
    if (![width, height, preferredPanelWidth].every(Number.isFinite) || width <= 16 || height < 176) return null;
    const narrow = width < 920;
    const requestedWidth = Math.max(280, Math.min(560, preferredPanelWidth));
    const panelWidth = narrow ? width : Math.min(requestedWidth, width - 640);
    const panelHeight = Math.floor(Math.max(160, Math.min(narrow ? height * 0.56 : height * 0.72, height - 16)));
    return {
      orientation: narrow ? 'bottom' : 'side',
      left: narrow ? 0 : Math.max(8, width - panelWidth - 8),
      top: narrow ? Math.max(0, Math.floor(height - panelHeight)) : Math.max(8, Math.floor((height - panelHeight) / 2)),
      width: panelWidth,
      height: panelHeight,
    };
  };
  const crunchyrollFullscreenSplit = (viewport, maxPanelWidth = 500) => {
    const width = Number(viewport?.width);
    const height = Number(viewport?.height);
    if (![width, height, maxPanelWidth].every(Number.isFinite) || width < 920 || height < 400) return null;
    const requestedWidth = Math.max(280, Math.min(560, maxPanelWidth));
    const panelWidth = Math.min(requestedWidth, width - 640);
    if (panelWidth < 280) return null;
    return { playerWidth: width - panelWidth, panelLeft: width - panelWidth, panelWidth, height };
  };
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
    const minUsefulPanelHeight = viewportWidth <= 1100
      ? Math.min(280, Math.max(240, viewportHeight * 0.46))
      : Math.min(200, viewportHeight * 0.35);
    const automaticOrientation = viewportHeight - bottomVideoHeight >= minUsefulPanelHeight
      && bottomArea > sideArea * 1.06 ? 'bottom' : 'side';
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
  const removeBracketedText = (text) => {
    const source = String(text || '');
    const pairs = new Map([['(', ')'], ['[', ']'], ['（', '）'], ['［', '］'], ['【', '】']]);
    let output = '';
    for (let index = 0; index < source.length; index += 1) {
      const character = source[index];
      if (!pairs.has(character)) {
        output += character;
        continue;
      }
      const stack = [pairs.get(character)];
      let closeIndex = -1;
      for (let cursor = index + 1; cursor < source.length; cursor += 1) {
        const nested = source[cursor];
        if (pairs.has(nested)) stack.push(pairs.get(nested));
        else if (nested === stack.at(-1)) {
          stack.pop();
          if (!stack.length) { closeIndex = cursor; break; }
        }
      }
      if (closeIndex >= 0) index = closeIndex;
      else output += character;
    }
    return normalizeText(output).replace(/\s+([,.;:!?，。！？、])/gu, '$1');
  };
  let stripBracketedSubtitleText = false;
  const cueText = (text) => stripBracketedSubtitleText ? removeBracketedText(text) : normalizeText(text);
  const applyBrowserCueFontSize = (target) => {
    target?.style?.setProperty('font-size', 'var(--smb-target-font-size, 24px)');
  };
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
  // Prefer the explicitly selected primary subtitle language. If the track has
  // no usable language, fall back to Migaku's active language.
  // This is language metadata only: all tokenization and word status stay Migaku-owned.
  const selectedTrackLanguage = String(config.targetLanguage || '').trim();
  const trackLanguage = /^und(?:-|$)/i.test(selectedTrackLanguage) ? '' : selectedTrackLanguage;
  const initialMigakuLanguage = document.getElementById('MigakuShadowDom')
    ?.getAttribute('data-mgk-lang-selected') || '';
  // The user chose the learning subtitle track in the bridge. Its language is
  // authoritative for these cues; a stale/global Migaku language selection
  // must not turn Chinese text into Japanese readings (or vice versa).
  let migakuLanguage = trackLanguage || initialMigakuLanguage;
  let migakuLanguageSource = trackLanguage ? 'track' : initialMigakuLanguage ? 'migaku' : '';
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
  const hasNativeMigakuParse = (element) => Boolean((element?.classList?.contains('-mgk-parsed-sentence')
    || element?.classList?.contains('-mgk-parsed-group'))
    && [...(element.querySelectorAll?.('.migaku-token') || [])]
      .some((token) => token.hasAttribute('data-mgk-known-status')));
  const hasMigakuStartedParsing = (element) => {
    const markers = ['-mgk-processing', '-mgk-processed', '-mgk-parsed-sentence', '-mgk-parsed-group'];
    return Boolean(markers.some((marker) => element?.classList?.contains(marker))
      || element?.hasAttribute?.('data-mgk-ready')
      || element?.hasAttribute?.('data-mgk-processing')
      || element?.querySelector?.('.migaku-token'));
  };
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
  if (!video) return { ok: false, reason: `No ${config.sourceLabel || 'Stremio'} video is ready.` };

  const rows = Array.isArray(config.rows) ? config.rows : [];
  if (!rows.length) return {
    ok: false,
    reason: `${config.sourceLabel || 'Stremio'} returned no timed target subtitle cues.`,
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
  document.querySelectorAll('#stremio-migaku-subtitle-layer').forEach((layer) => layer.remove());
  document.querySelectorAll('#stremio-migaku-player-toolbar').forEach((toolbar) => toolbar.remove());
  for (const oldPanel of document.querySelectorAll('#stremio-migaku-cue-browser')) {
    try { oldPanel.__stremioCleanup?.(); } catch { /* Remove duplicate panel even if an old hook failed. */ }
    oldPanel.remove();
  }
  document.querySelectorAll('#stremio-migaku-cue-browser-style').forEach((oldStyle) => oldStyle.remove());
  const migakuRoot = document.getElementById('MigakuShadowDom')?.shadowRoot;
  migakuRoot?.querySelector('#stremio-migaku-cue-browser')?.__stremioCleanup?.();
  migakuRoot?.querySelector('#stremio-migaku-cue-browser')?.remove();
  migakuRoot?.querySelector('#stremio-migaku-cue-browser-style')?.remove();
  migakuRoot?.querySelector('#stremio-migaku-player-toolbar')?.remove();
  clearInterval(window.__stremioMigakuCueTimer);

  let injectedViewportMeta = null;
  let createdViewportMeta = false;
  let originalViewportMetaContent = null;
  const viewportMeta = document.querySelector('meta[name="viewport"]');
  const screenWidth = Number(window.screen?.width) || 0;
  const screenHeight = Number(window.screen?.height) || 0;
  const phoneScreen = Math.min(screenWidth, screenHeight) <= 560
    && Math.max(screenWidth, screenHeight) <= 1200;
  const viewportHasDeviceWidth = /(?:^|,)\s*width\s*=\s*device-width(?:\s*(?:,|$))/i
    .test(viewportMeta?.getAttribute('content') || '');
  if (phoneScreen && window.innerWidth > screenWidth * 1.05 && !viewportHasDeviceWidth) {
    injectedViewportMeta = viewportMeta || document.createElement('meta');
    if (viewportMeta) originalViewportMetaContent = viewportMeta.getAttribute('content');
    else {
      createdViewportMeta = true;
      injectedViewportMeta.name = 'viewport';
      document.head?.append(injectedViewportMeta);
    }
    injectedViewportMeta.content = 'width=device-width, initial-scale=1';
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
    #stremio-migaku-cue-browser[hidden],#stremio-migaku-player-toolbar[hidden],#stremio-migaku-cue-browser .smb-return[hidden],#stremio-migaku-cue-browser .smb-secondary-toggle[hidden],#stremio-migaku-cue-browser .smb-mine[hidden],#stremio-migaku-cue-browser .smb-filter-action[hidden]{display:none!important}
    #stremio-migaku-cue-browser *{box-sizing:border-box}
    #stremio-migaku-cue-browser button{font:inherit;cursor:pointer}
    #stremio-migaku-cue-browser button:focus-visible,#stremio-migaku-cue-browser a:focus-visible{outline:2px solid var(--mg-violet);outline-offset:2px}
    #stremio-migaku-cue-browser .smb-header{flex:0 0 auto;padding:8px 12px 6px;border-bottom:1px solid var(--mg-border);background:color-mix(in srgb,var(--mg-surface) 90%,transparent)}
    #stremio-migaku-cue-browser .smb-parser-alert{display:flex;align-items:center;gap:8px;margin:5px 0 2px;padding:8px 9px;border:1px solid #a83a4c;border-radius:9px;color:#ff7888;background:#39131e;font-size:13px;font-weight:800;line-height:1.3}
    #stremio-migaku-cue-browser .smb-parser-alert[hidden]{display:none!important}
    #stremio-migaku-cue-browser .smb-parser-alert span{min-width:0;flex:1}
    #stremio-migaku-cue-browser[data-narrow-side="true"] .smb-parser-alert{flex-wrap:wrap;gap:6px;font-size:12px}
    #stremio-migaku-cue-browser[data-narrow-side="true"] .smb-parser-alert span{flex:1 0 100%;width:100%}
    #stremio-migaku-cue-browser[data-narrow-side="true"] .smb-parser-retry{min-height:40px;margin-left:auto}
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
    #stremio-migaku-cue-browser .smb-card,#stremio-migaku-cue-browser .smb-row,#stremio-migaku-cue-browser .smb-copy,#stremio-migaku-cue-browser .smb-target,#stremio-migaku-cue-browser .smb-target *{overflow:visible!important}
    #stremio-migaku-cue-browser .smb-actions{display:flex;grid-column:2;grid-row:1;flex-direction:column;align-items:center;justify-self:end;gap:2px;width:128px;min-width:128px}
    #stremio-migaku-cue-browser .smb-mine{display:grid;width:48px;height:48px;min-width:48px;min-height:48px;place-items:center;padding:0;border:1px solid #584574;border-radius:10px;color:#f4eaff;background:#30254f;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-mine svg{width:16px;height:16px;pointer-events:none}
    #stremio-migaku-cue-browser .smb-mine:hover{border-color:var(--mg-violet);background:#49376c}
    #stremio-migaku-cue-browser .smb-mine:disabled{opacity:.58;cursor:wait}
    #stremio-migaku-cue-browser .smb-target{display:block;color:var(--mg-text);font-size:var(--smb-target-font-size,24px);font-weight:500;line-height:1.38;overflow-wrap:anywhere;user-select:text!important;-webkit-user-select:text!important}
    #stremio-migaku-cue-browser .smb-target:not(.-mgk-parsed-sentence):not(.-mgk-parsed-group),#stremio-migaku-cue-browser .smb-target:not(.-mgk-parsed-sentence):not(.-mgk-parsed-group) *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;background-color:transparent!important}
    #stremio-migaku-cue-browser .smb-target:not(.-mgk-parsed-sentence):not(.-mgk-parsed-group)::after{content:'…';color:#b69bda!important;-webkit-text-fill-color:#b69bda!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token{display:inline-flex!important;flex-direction:column!important;align-items:center!important;vertical-align:bottom!important;max-width:100%!important;white-space:normal!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token>.migaku-ruby{display:flex!important;flex-direction:column!important;align-items:center!important;max-width:100%!important;white-space:normal!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token *{white-space:normal!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token,#stremio-migaku-cue-browser .smb-target .migaku-token>.migaku-ruby,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-fragment,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-surface *{font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token .migaku-reading{display:block!important;width:max-content!important;min-width:0!important;max-width:100%!important;height:auto!important;opacity:1!important;visibility:visible!important;font-size:.55em!important;line-height:1!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token .migaku-reading rt{display:block!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token .migaku-surface{display:block!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token .migaku-reading rt,#stremio-migaku-cue-browser .smb-target .migaku-token .migaku-reading rp{font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended .migaku-surface{padding:0 .08em;border-radius:2px;color:#17112b!important;background:#fff!important;box-decoration-break:clone;-webkit-box-decoration-break:clone}
    /* Migaku 1.33.0.5 browser.css palette, scoped to Migaku's own token metadata. */
    #stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="h"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="h"] .migaku-reading rt{color:#2880ff!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="a"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="a"] .migaku-reading rt{color:#fe4670!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="n"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="n"] .migaku-reading rt{color:#fba335!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="o"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="o"] .migaku-reading rt{color:#38b8a1!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="k"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token[data-mgk-pitch="k"] .migaku-reading rt{color:#8d4bf6!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="h"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="h"] .migaku-reading rt{color:#2880ff!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="a"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="a"] .migaku-reading rt{color:#fe4670!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="n"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="n"] .migaku-reading rt{color:#fba335!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="o"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="o"] .migaku-reading rt{color:#38b8a1!important}
    #stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="k"] .migaku-surface,#stremio-migaku-cue-browser .smb-target .migaku-token.-mgk-recommended[data-mgk-pitch="k"] .migaku-reading rt{color:#8d4bf6!important}
    #stremio-migaku-cue-browser .smb-target .migaku-surface [data-mgk-mandarin-tone="1"],#stremio-migaku-cue-browser .smb-target .migaku-reading [data-mgk-mandarin-tone="1"]{color:#fe4670!important}
    #stremio-migaku-cue-browser .smb-target .migaku-surface [data-mgk-mandarin-tone="2"],#stremio-migaku-cue-browser .smb-target .migaku-reading [data-mgk-mandarin-tone="2"]{color:#fba335!important}
    #stremio-migaku-cue-browser .smb-target .migaku-surface [data-mgk-mandarin-tone="3"],#stremio-migaku-cue-browser .smb-target .migaku-reading [data-mgk-mandarin-tone="3"]{color:#38b8a1!important}
    #stremio-migaku-cue-browser .smb-target .migaku-surface [data-mgk-mandarin-tone="4"],#stremio-migaku-cue-browser .smb-target .migaku-reading [data-mgk-mandarin-tone="4"]{color:#2880ff!important}
    #stremio-migaku-cue-browser .smb-target .migaku-surface [data-mgk-mandarin-tone="5"],#stremio-migaku-cue-browser .smb-target .migaku-reading [data-mgk-mandarin-tone="5"]{color:#66669c!important}
    #stremio-migaku-subtitle-overlay{position:absolute;z-index:1;display:block;transform:translate(-50%,-100%);width:max-content;max-width:min(88%,1100px);max-height:38%;overflow:hidden;padding:2px 8px;color:#fff;text-align:center;font:600 clamp(18px,3.5vw,40px)/1.25 Arial,sans-serif;text-wrap:balance;background:transparent;-webkit-text-stroke:1px #000;paint-order:stroke fill;pointer-events:none;text-shadow:0 1px 2px #000,0 0 4px #000;user-select:none;-webkit-user-select:none}
    #stremio-migaku-subtitle-overlay[hidden]{display:none!important}
    #stremio-migaku-subtitle-overlay .smb-overlay-target{display:block;color:inherit;font-size:inherit!important;line-height:inherit!important;overflow-wrap:anywhere;white-space:normal!important}
    #stremio-migaku-subtitle-layer #stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token{display:inline-flex!important;flex-direction:column!important;align-items:center!important;vertical-align:bottom!important;max-width:100%!important;white-space:normal!important;font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-subtitle-layer #stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token>.migaku-ruby{display:flex!important;flex-direction:column!important;align-items:center!important;max-width:100%!important;white-space:normal!important}
    #stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token *{white-space:normal!important;font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token .migaku-reading{display:block!important;width:max-content!important;min-width:0!important;max-width:100%!important;height:auto!important;opacity:1!important;visibility:visible!important;font-size:.55em!important;line-height:1!important}
    #stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token .migaku-reading rt{display:block!important}
    #stremio-migaku-subtitle-layer #stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token .migaku-surface{display:block!important}
    #stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token .migaku-reading rt,#stremio-migaku-subtitle-overlay .smb-overlay-target .migaku-token .migaku-reading rp{font-size:inherit!important;line-height:inherit!important}
    #stremio-migaku-subtitle-overlay .migaku-token.-mgk-recommended .migaku-surface{padding:0 .08em;border-radius:2px;color:#17112b!important;background:#fff!important;box-decoration-break:clone;-webkit-box-decoration-break:clone}
    #stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="h"] .migaku-surface,#stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="h"] .migaku-reading rt{color:#2880ff!important}
    #stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="a"] .migaku-surface,#stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="a"] .migaku-reading rt{color:#fe4670!important}
    #stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="n"] .migaku-surface,#stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="n"] .migaku-reading rt{color:#fba335!important}
    #stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="o"] .migaku-surface,#stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="o"] .migaku-reading rt{color:#38b8a1!important}
    #stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="k"] .migaku-surface,#stremio-migaku-subtitle-overlay .migaku-token[data-mgk-pitch="k"] .migaku-reading rt{color:#8d4bf6!important}
    #stremio-migaku-subtitle-overlay .migaku-surface [data-mgk-mandarin-tone="1"],#stremio-migaku-subtitle-overlay .migaku-reading [data-mgk-mandarin-tone="1"]{color:#fe4670!important}
    #stremio-migaku-subtitle-overlay .migaku-surface [data-mgk-mandarin-tone="2"],#stremio-migaku-subtitle-overlay .migaku-reading [data-mgk-mandarin-tone="2"]{color:#fba335!important}
    #stremio-migaku-subtitle-overlay .migaku-surface [data-mgk-mandarin-tone="3"],#stremio-migaku-subtitle-overlay .migaku-reading [data-mgk-mandarin-tone="3"]{color:#38b8a1!important}
    #stremio-migaku-subtitle-overlay .migaku-surface [data-mgk-mandarin-tone="4"],#stremio-migaku-subtitle-overlay .migaku-reading [data-mgk-mandarin-tone="4"]{color:#2880ff!important}
    #stremio-migaku-subtitle-overlay .migaku-surface [data-mgk-mandarin-tone="5"],#stremio-migaku-subtitle-overlay .migaku-reading [data-mgk-mandarin-tone="5"]{color:#66669c!important}
    #stremio-migaku-subtitle-overlay .smb-overlay-secondary{display:block;margin-top:2px;color:#fff;font-size:.82em;font-weight:500}
    #stremio-migaku-subtitle-overlay .migaku-token{pointer-events:auto;cursor:pointer}
    #stremio-migaku-cue-browser .smb-secondary{display:block;margin-top:5px;color:#aaa1bf;font-size:var(--smb-secondary-font-size,16px);font-weight:450;line-height:1.3;overflow-wrap:anywhere}
    #stremio-migaku-cue-browser .smb-secondary[hidden]{display:none}
    #stremio-migaku-cue-browser .smb-time{display:flex;flex:0 0 auto;width:128px;min-width:128px;max-width:128px;flex-direction:column;align-items:center;justify-self:center;gap:1px;color:#f1e9fb;font:750 28px/1.1 ui-monospace,SFMono-Regular,Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;word-break:keep-all;overflow-wrap:normal}
    #stremio-migaku-cue-browser .smb-time-jump{display:grid;place-items:center;flex:0 0 auto;width:128px;min-width:128px;max-width:128px;min-height:30px;padding:1px 3px;border:0;border-radius:5px;color:inherit;background:transparent;font:inherit;font-variant-numeric:tabular-nums;text-align:center;white-space:nowrap;word-break:keep-all;overflow-wrap:normal;cursor:pointer;pointer-events:auto!important;touch-action:manipulation}
    #stremio-migaku-cue-browser .smb-time-jump:hover{text-decoration:underline;color:#fff}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-row{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto;align-items:start;gap:2px}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-copy{grid-column:1/-1;grid-row:1}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-actions{grid-column:1/-1;grid-row:2;display:flex;flex-direction:row;align-items:center;justify-self:end;gap:6px;width:auto;min-width:0}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-time{width:auto;min-width:0;max-width:none;flex-direction:row;align-items:center;justify-content:flex-end;gap:2px;font-size:16px}
    #stremio-migaku-cue-browser[data-layout-orientation="side"] .smb-time-jump{flex:0 0 auto;width:auto;min-width:60px;max-width:none;min-height:28px;padding:0 3px;font-size:inherit}
    #stremio-migaku-cue-browser[data-layout-orientation="side"][data-narrow-side="true"] .smb-row{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto}
    #stremio-migaku-cue-browser[data-layout-orientation="side"][data-narrow-side="true"] .smb-copy{grid-column:1/-1;grid-row:1}
    #stremio-migaku-cue-browser[data-layout-orientation="side"][data-narrow-side="true"] .smb-actions{grid-column:1/-1;grid-row:2;justify-self:end}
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
  subtitleOverlay.setAttribute('aria-live', 'off');
  subtitleOverlay.hidden = true;
  let overlayTarget = document.createElement('span');
  overlayTarget.className = 'smb-overlay-target';
  const overlaySecondary = document.createElement('span');
  overlaySecondary.className = 'smb-overlay-secondary notranslate';
  overlaySecondary.setAttribute('translate', 'no');
  overlaySecondary.lang = config.secondaryLanguage || '';
  overlaySecondary.hidden = !config.secondaryLabel;
  subtitleOverlay.append(overlayTarget, overlaySecondary);
  const subtitleLayer = document.createElement('div');
  subtitleLayer.id = 'stremio-migaku-subtitle-layer';
  subtitleLayer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:visible;isolation:isolate;';
  subtitleLayer.append(subtitleOverlay);
  document.documentElement.append(subtitleLayer);
  let refreshActiveOverlay = () => {};

  const panel = document.createElement('aside');
  panel.id = 'stremio-migaku-cue-browser';
  panel.dataset.bridgeToken = String(config.bridgeToken || '');
  // Lets the popup detect pages that still hold a prior renderer closure.
  panel.dataset.smbRendererRevision = '13';
  panel.dataset.smbSourcePagePath = String(config.sourcePagePath || '');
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
  };
  secondaryInput.addEventListener('change', () => {
    setSecondaryVisibility(secondaryInput.checked);
    refreshActiveOverlay(active);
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
  mineSelectedButton.hidden = config.captureEnabled === false;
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
        if (filterSelect.value === value) status.textContent = '';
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
  let parserWarningMessage = '';
  const syncParserAlert = () => {
    const message = parserWarningMessage;
    const isMigakuParseError = Boolean(message);
    const narrow = panel.dataset.narrowSide === 'true';
    parserAlertText.textContent = !isMigakuParseError ? '' : narrow
      ? message.replace(/Migaku did not parse (\d+) subtitle cues?.*/i, 'Migaku could not parse $1 cues. Check language.')
      : message;
    parserRetryButton.textContent = narrow ? 'Retry parse' : 'Retry Migaku parse';
    parserAlert.hidden = !isMigakuParseError;
  };
  let retryMigakuParsing = () => {};
  let ensureMigakuLanguageWatch = () => {};
  let ensureMigakuTokens = async () => { throw new Error('Migaku parser is not ready.'); };
  let parserVisibilityObserver = null;
  let parserVisibleObserver = null;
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
  dockObserver.observe(status, {
    attributes: true, attributeFilter: ['data-smb-parser-warning'],
    childList: true, characterData: true, subtree: true,
  });
  rows.forEach((row, index) => {
    const id = String(row.id || `${row.start}:${row.end}:${index}`);
    const card = document.createElement('article');
    card.className = 'smb-card';
    card.dataset.cueId = id;
    card.dataset.startMs = String(row.start);
    card.dataset.endMs = String(row.end);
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
    mine.hidden = config.captureEnabled === false;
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
      if (!cueText(row.target)) {
        status.textContent = 'No subtitle text remains after removing bracketed content.';
        status.dataset.tone = 'error';
        return { ok: false, error: status.textContent };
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
      return await requestCueCapture(row.start + subtitleOffsetMs, row.end + subtitleOffsetMs,
        cueText(row.target), mine, normalizeText(row.secondary));
    };
    mine.addEventListener('click', (event) => { void cueItem.mineSentence(event); });
    elements.push(cueItem);
  });

  const mountCueText = (item) => {
    if (!item || item.target.dataset.smbMigakuTextState !== 'unmounted') return;
    item.target.replaceChildren(document.createTextNode(cueText(item.row.target)));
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
    const activeParseCancellers = new Set();
    const nearViewportItems = new Set();
    const visibleViewportItems = new Set();
    const parseConcurrency = 1;
    const parseBatchSize = 4;
    let parseBatchTimer = 0;
    let activeMigakuParses = 0;
    let parseGeneration = 0;
    let migakuRelayUnavailable = false;
    let automaticMigakuRetryTimer = 0;
    let automaticMigakuRetryCount = 0;
    const automaticMigakuRetryDelaysMs = [1200, 3500, 8000, 14000];
    const scheduleAutomaticMigakuRetry = () => {
      if (automaticMigakuRetryTimer || automaticMigakuRetryCount >= automaticMigakuRetryDelaysMs.length) return;
      const delayMs = automaticMigakuRetryDelaysMs[automaticMigakuRetryCount];
      automaticMigakuRetryTimer = window.setTimeout(() => {
        automaticMigakuRetryTimer = 0;
        automaticMigakuRetryCount += 1;
        retryMigakuParsing();
      }, delayMs);
    };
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
        if ([...reasons.keys()].some((message) => /relay is unavailable|did not parse this subtitle on the current page/i.test(message))) {
          scheduleAutomaticMigakuRetry();
        }
        const detail = [...reasons].slice(0, 2).map(([message, amount]) => `${message} (${amount})`).join('; ');
        parserWarningMessage = `Migaku did not parse ${count} subtitle cue${count === 1 ? '' : 's'}${detail ? `: ${detail}` : ''}. Verify Migaku's selected language, then retry.`;
      } else parserWarningMessage = '';
      syncParserAlert();
    };
    const markNativeMigakuParseReady = (request, tokens = nativeMigakuTokens(request.target)) => {
      const { target, language } = request;
      target.dataset.smbMigakuStats = JSON.stringify(summarizeNativeMigakuTokens(tokens));
      target.dataset.smbMigakuParseState = 'ready';
      target.dataset.smbMigakuLanguage = language;
      parseFailures.delete(target);
      delete target.dataset.smbMigakuParseError;
      if (!parseFailures.size) {
        automaticMigakuRetryCount = 0;
        window.clearTimeout(automaticMigakuRetryTimer);
        automaticMigakuRetryTimer = 0;
      }
      const item = targetToItem.get(target);
      if (item) refreshActiveOverlay(item);
    };
    const nativeMigakuParseProbeMs = 80;
    const awaitNativeMigakuParse = (request, timeoutMs = 1100) => new Promise((resolve) => {
      if (hasNativeMigakuParse(request.target) && String(request.target.lang || '') === request.language) {
        resolve(nativeMigakuTokens(request.target));
        return;
      }
      let settled = false;
      let timer = 0;
      let ownershipProbeTimer = 0;
      let nativeParseClaimed = hasMigakuStartedParsing(request.target);
      const finish = (tokens) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.clearTimeout(ownershipProbeTimer);
        observer.disconnect();
        activeParseCancellers.delete(cancel);
        resolve(tokens);
      };
      const cancel = () => finish(null);
      const observer = new MutationObserver(() => {
        if (String(request.target.lang || '') === request.language && hasNativeMigakuParse(request.target)) {
          finish(nativeMigakuTokens(request.target));
        } else if (!nativeParseClaimed && hasMigakuStartedParsing(request.target)) {
          nativeParseClaimed = true;
          window.clearTimeout(ownershipProbeTimer);
        }
      });
      activeParseCancellers.add(cancel);
      observer.observe(request.target, {
        attributes: true, attributeFilter: ['class', 'lang'], childList: true, subtree: true,
      });
      timer = window.setTimeout(() => finish(null), timeoutMs);
      if (!nativeParseClaimed) {
        ownershipProbeTimer = window.setTimeout(() => finish(null), Math.min(nativeMigakuParseProbeMs, timeoutMs));
      }
    });
    const migakuRelayRequest = (methodName, detail, timeoutMs = 3000) => new Promise((resolve, reject) => {
      const msgId = `stremio-migaku-${crypto.randomUUID()}`;
      let settled = false;
      let timer = 0;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        document.removeEventListener('MigakuBridgeRelay--Receive', onReceive);
        activeParseCancellers.delete(cancel);
        callback(value);
      };
      const cancel = () => finish(reject, new Error('Migaku parsing was refreshed.'));
      const onReceive = (event) => {
        const response = event.detail || {};
        if (response.msgId !== msgId) return;
        if (response.error) finish(reject, new Error('Migaku parser returned an error.'));
        else {
          migakuRelayUnavailable = false;
          finish(resolve, response.payload);
        }
      };
      document.addEventListener('MigakuBridgeRelay--Receive', onReceive);
      activeParseCancellers.add(cancel);
      timer = window.setTimeout(() => {
        migakuRelayUnavailable = true;
        finish(reject, new Error('Migaku parser relay is unavailable on this page.'));
      }, timeoutMs);
      document.dispatchEvent(new CustomEvent('MigakuBridgeRelay--Send', { detail: {
        msgId,
        msgKey: 'DirectToCore',
        payload: { methodName, detail },
      } }));
    });
    const renderMigakuTokenResults = (target, sentence, parsedTokens, language) => {
      if (!Array.isArray(parsedTokens) || !parsedTokens.length) throw new Error('Migaku returned no word tokens.');
      const languageCode = String(language || '').toLowerCase().replace(/_/g, '-').split('-')[0];
      const parts = [];
      let cursor = 0;
      const appendText = (text) => {
        if (!text) return;
        parts.push(document.createTextNode(text));
      };
      for (const entry of parsedTokens) {
        const data = entry?.tokenData || {};
        const surface = String(data.surface ?? '');
        const start = Number(data.start);
        if (!surface) continue;
        const offset = Number.isInteger(start) ? start : cursor;
        if (offset < cursor || sentence.slice(offset, offset + surface.length) !== surface) {
          throw new Error('Migaku parser output did not match this subtitle cue.');
        }
        appendText(sentence.slice(cursor, offset));
        const terms = Array.isArray(data.terms) ? data.terms : [];
        // Migaku can return spaces and punctuation as status-bearing entries
        // without dictionary terms. Preserve text and offsets, but avoid
        // rendering them as false UNKNOWN words with underlines.
        if (!terms.some((term) => term?.term) && data.unrecognized !== true) {
          appendText(surface);
          cursor = offset + surface.length;
          continue;
        }
        const token = document.createElement('span');
        token.className = 'migaku-token';
        const firstTerm = terms.find((term) => term?.term) || terms[0] || {};
        const wordInfo = entry?.wordInfo || {};
        const setData = (name, value) => {
          if (value !== undefined && value !== null && String(value).length) token.dataset[name] = String(value);
        };
        setData('mgkTerm', terms.map((term) => String(term?.term || '')).filter(Boolean).join(','));
        setData('mgkTermReading', terms.map((term) => String(term?.reading || '')).filter(Boolean).join(','));
        setData('mgkSurfaceReading', firstTerm.surfaceReading || '');
        setData('mgkDictForm', wordInfo.dictForm || firstTerm.term || surface);
        setData('mgkPartOfSpeech', wordInfo.partOfSpeech || terms.map((term) => term?.pos || '').filter(Boolean).join(','));
        setData('mgkKnownStatus', wordInfo.knownStatus);
        setData('mgkTracked', wordInfo.tracked === true ? 'true' : 'false');
        setData('mgkHasCard', wordInfo.hasCard === true ? 'true' : 'false');
        setData('mgkSecondary', wordInfo.secondary || '');
        setData('mgkFreq', entry.frequency ?? wordInfo.freq ?? '');
        if (entry.force?.recommended === true && Number.isFinite(entry.frequency)) token.classList.add('-mgk-recommended');
        if (data.unrecognized === true) token.classList.add('-mgk-blacklisted');
        if (data.forceReading === true) token.classList.add('-mgk-force-show-reading');
        const pitch = Array.isArray(firstTerm.pitches) ? firstTerm.pitches[0] : firstTerm.pitches;
        if (languageCode === 'ja' && typeof pitch === 'string' && pitch) token.dataset.mgkPitch = pitch.replace(/[0-9]/g, '');
        const ruby = document.createElement('ruby');
        ruby.className = 'migaku-ruby';
        const reading = document.createElement('span');
        const isMandarin = languageCode === 'zh' || languageCode === 'cmn';
        const isCantonese = languageCode === 'yue';
        reading.className = `migaku-reading -mgk-fragment${isMandarin || isCantonese ? ' -mgk-cn-fragment' : ''}`;
        const readingText = String(firstTerm.surfaceReading || firstTerm.reading || '');
        if (readingText) {
          const rt = document.createElement('rt');
          rt.textContent = readingText;
          reading.append(rt);
          ruby.append(reading);
        } else token.classList.add('-mgk-no-readings');
        const content = document.createElement('span');
        content.className = 'migaku-fragment -mgk-content';
        const visibleSurface = document.createElement('span');
        visibleSurface.className = `migaku-surface${isMandarin || isCantonese ? ' -mgk-cn-fragment' : ''}`;
        const numberedReading = String(firstTerm.reading || '').trim().split(/\s+/).filter(Boolean);
        const chars = [...surface];
        const tones = languageCode === 'zh' && numberedReading.length === chars.length
          ? numberedReading.map((syllable) => /[1-5]$/.test(syllable) ? syllable.slice(-1) : '') : [];
        if (tones.length && tones.every(Boolean)) {
          chars.forEach((character, index) => {
            const char = document.createElement('span');
            char.dataset.mgkMandarinTone = tones[index];
            char.textContent = character;
            visibleSurface.append(char);
          });
        } else visibleSurface.textContent = surface;
        content.append(visibleSurface);
        const spacer = document.createElement('span');
        spacer.className = 'migaku-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        spacer.textContent = '\u200b';
        content.append(spacer);
        ruby.append(content);
        token.append(ruby);
        parts.push(token);
        cursor = offset + surface.length;
      }
      appendText(sentence.slice(cursor));
      target.replaceChildren(...parts);
      const renderedSentence = [...target.childNodes].map((node) => node.nodeType === Node.ELEMENT_NODE
        && node.classList.contains('migaku-token')
        ? node.querySelector('.migaku-surface')?.textContent || ''
        : node.textContent || '').join('');
      if (renderedSentence !== sentence) throw new Error('Migaku token markup did not preserve the selected subtitle cue.');
      target.lang = language;
      target.classList.add('migaku-sentence', 'migaku-sentence-group', '-mgk-parsed-sentence');
      target.dataset.smbMigakuLanguage = language;
      target.dataset.smbMigakuParseState = 'ready';
      target.dataset.smbMigakuStats = JSON.stringify(summarizeMigakuDomTokens([...target.querySelectorAll('.migaku-token')]));
      applyBrowserCueFontSize(target);
      const item = targetToItem.get(target);
      if (item) refreshActiveOverlay(item);
      return [...target.querySelectorAll('.migaku-token')];
    };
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
      if (!activeRequests.length) return;
      for (const request of activeRequests) {
        request.target.dataset.smbMigakuParseState = 'waiting';
        request.target.dataset.smbMigakuLanguage = request.language;
      }
      const relayRequests = [];
      for (const request of activeRequests) {
        if (hasNativeMigakuParse(request.target) && String(request.target.lang || '') === request.language) {
          const tokens = nativeMigakuTokens(request.target);
          markNativeMigakuParseReady(request, tokens);
          request.resolve(tokens);
        } else relayRequests.push(request);
      }
      if (relayRequests.length) {
        const nativeResults = await Promise.all(relayRequests.map((request) => awaitNativeMigakuParse(request)));
        const pendingRelayRequests = [];
        relayRequests.forEach((request, index) => {
          const tokens = nativeResults[index];
          if (tokens?.length && request.generation === parseGeneration
            && request.target.isConnected && request.target.dataset.smbMigakuLanguage === request.language) {
            markNativeMigakuParseReady(request, tokens);
            request.resolve(tokens);
          } else pendingRelayRequests.push(request);
        });
        relayRequests.length = 0;
        relayRequests.push(...pendingRelayRequests);
      }
      if (relayRequests.length && !migakuRelayUnavailable) {
        const callMigaku = (texts) => migakuRelayRequest('EnhancedTokenProcessor_getEnhancedTokenMany', {
          lang: relayRequests[0].language,
          texts,
          config: {},
        });
        let parsedBatch;
        try {
          parsedBatch = await callMigaku(relayRequests.map((request) => request.sentence));
        } catch { parsedBatch = null; }
        if (!Array.isArray(parsedBatch) || parsedBatch.length !== relayRequests.length) {
          parsedBatch = await Promise.all(relayRequests.map(async (request) => {
            let lastError;
            for (let attempt = 0; attempt < 2; attempt += 1) {
              try {
                const single = await callMigaku([request.sentence]);
                if (Array.isArray(single) && single.length === 1 && Array.isArray(single[0]) && single[0].length) return single[0];
                lastError = new Error('Migaku returned no word tokens for this subtitle cue.');
              } catch (error) { lastError = error; }
              if (attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 250));
            }
            return { error: lastError || new Error('Migaku parser returned an invalid result.') };
          }));
        } else {
          parsedBatch = await Promise.all(parsedBatch.map(async (tokens, index) => {
            if (Array.isArray(tokens) && tokens.length) return tokens;
            const request = relayRequests[index];
            let lastError = new Error('Migaku returned no word tokens for this subtitle cue.');
            for (let attempt = 0; attempt < 2; attempt += 1) {
              if (attempt) await new Promise((resolve) => window.setTimeout(resolve, 250));
              try {
                const single = await callMigaku([request.sentence]);
                if (Array.isArray(single) && single.length === 1 && Array.isArray(single[0]) && single[0].length) return single[0];
              } catch (error) { lastError = error; }
            }
            return { error: lastError };
          }));
        }
        relayRequests.forEach((request, index) => {
          const result = parsedBatch[index];
          if (result?.error) {
            failMigakuParse(request, result.error);
            return;
          }
          if (!Array.isArray(result) || !result.length) {
            failMigakuParse(request, new Error('Migaku returned no word tokens for this subtitle cue.'));
            return;
          }
          try {
            const tokens = renderMigakuTokenResults(request.target, request.sentence, result, request.language);
            parseFailures.delete(request.target);
            delete request.target.dataset.smbMigakuParseError;
            request.resolve(tokens);
          } catch (error) { failMigakuParse(request, error); }
        });
      } else if (relayRequests.length) {
        for (const request of relayRequests) failMigakuParse(request, new Error('Migaku did not parse this subtitle on the current page.'));
      }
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
      const sentence = cueText(item.row.target);
      if (!sentence) {
        target.replaceChildren();
        target.dataset.smbMigakuParseState = 'empty-after-filter';
        target.dataset.smbMigakuTextState = 'mounted';
        return Promise.resolve([]);
      }
      const language = String(migakuLanguage || document.getElementById('MigakuShadowDom')?.getAttribute('data-mgk-lang-selected') || '');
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
        if (request && !visibilityDriven) request.visibilityDriven = false;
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
          visibilityDriven };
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
    const parseViewportHeight = window.visualViewport?.height || window.innerHeight || 800;
    // mountCuePanel is serialized into the Stremio page, so keep this helper
    // local instead of closing over the module-level testable equivalent.
    const getParsePrefetchMargins = (height, direction) => {
      const viewportHeight = Number.isFinite(height) && height > 0 ? height : 800;
      const ahead = Math.round(Math.min(4800, Math.max(1200, viewportHeight * 3.5)));
      const behind = Math.round(Math.min(1200, Math.max(240, viewportHeight * 0.75)));
      return direction === 'up'
        ? { top: ahead, bottom: behind }
        : { top: behind, bottom: ahead };
    };
    let parseScrollDirection = 'down';
    let parseDirectionAnchor = Number(list.scrollTop) || 0;
    let parsePrefetchMargins = getParsePrefetchMargins(parseViewportHeight, parseScrollDirection);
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
    const handleParserVisibilityEntries = (entries) => {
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
      };
    const resetParserVisibilityObserver = () => {
      if (typeof IntersectionObserver !== 'function') return;
      nearViewportItems.clear();
      parserVisibilityObserver?.disconnect();
      parserVisibilityObserver = new IntersectionObserver(handleParserVisibilityEntries, {
        root: list,
        rootMargin: `${parsePrefetchMargins.top}px 0px ${parsePrefetchMargins.bottom}px 0px`,
        threshold: 0.01,
      });
      for (const item of elements) parserVisibilityObserver.observe(item.target);
    };
    const updateParsePrefetchDirection = () => {
      const scrollTop = Number(list.scrollTop) || 0;
      const delta = scrollTop - parseDirectionAnchor;
      const directionThreshold = Math.max(36, parseViewportHeight * 0.05);
      if (Math.abs(delta) < directionThreshold) return;
      parseDirectionAnchor = scrollTop;
      const nextDirection = delta > 0 ? 'down' : 'up';
      if (nextDirection === parseScrollDirection) return;
      parseScrollDirection = nextDirection;
      parsePrefetchMargins = getParsePrefetchMargins(parseViewportHeight, parseScrollDirection);
      resetParserVisibilityObserver();
    };
    if (typeof IntersectionObserver === 'function') {
      resetParserVisibilityObserver();
      list.addEventListener('scroll', updateParsePrefetchDirection, { passive: true });
    }
    parserVisibleObserver = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
        const visibleEntries = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.boundingClientRect.top - a.boundingClientRect.top);
        for (const entry of entries) {
          const item = targetToItem.get(entry.target);
          if (!item) continue;
          if (!entry.isIntersecting) visibleViewportItems.delete(item);
        }
        for (const entry of visibleEntries) {
          const item = targetToItem.get(entry.target);
          if (!item) continue;
          visibleViewportItems.add(item);
          nearViewportItems.add(item);
          mountCueText(item);
          // Priority queueing lets rows already prefetched offscreen move ahead
          // of farther rows as soon as they enter the real viewport.
          void ensureMigakuTokens(item, { priority: true, visibilityDriven: true }).catch(() => {});
        }
      }, { root: list, rootMargin: '0px', threshold: 0.01 })
      : null;
    cancelMigakuParser = () => {
      window.clearTimeout(automaticMigakuRetryTimer);
      automaticMigakuRetryTimer = 0;
      parserVisibilityObserver?.disconnect();
      parserVisibilityObserver = null;
      parserVisibleObserver?.disconnect();
      parserVisibleObserver = null;
      list.removeEventListener('scroll', updateParsePrefetchDirection);
      visibleViewportItems.clear();
      migakuMarkerObserver?.disconnect();
      migakuMarkerObserver = null;
      window.clearTimeout(parserFlushTimer);
      window.clearTimeout(parseBatchTimer);
      parseBatchTimer = 0;
      parseGeneration += 1;
      for (const cancel of [...activeParseCancellers]) cancel();
      if (cueListRefreshFrame) window.cancelAnimationFrame(cueListRefreshFrame);
      cueListRefreshFrame = 0;
      for (const request of parseQueue.splice(0)) request.reject(new Error('Subtitle browser closed.'));
      parseResults.clear();
      parseRequests.clear();
    };
    if (parserVisibilityObserver) {
      for (const item of elements) parserVisibleObserver?.observe(item.target);
    } else {
      for (const item of elements.slice(0, 12)) void ensureMigakuTokens(item).catch(() => {});
    }
    const visibleCueItems = () => {
      if (visibleViewportItems.size) return [...visibleViewportItems];
      // Observer delivers its initial visibility entries asynchronously.
      return elements.slice(0, Math.min(12, elements.length));
    };
    retryMigakuParsing = () => {
      ensureMigakuLanguageWatch();
      window.clearTimeout(automaticMigakuRetryTimer);
      automaticMigakuRetryTimer = 0;
      parseGeneration += 1;
      // A timeout is scoped to this mount attempt. Explicit retry must re-probe
      // Migaku's receiver instead of leaving this page permanently disabled.
      migakuRelayUnavailable = false;
      window.clearTimeout(parseBatchTimer);
      parseBatchTimer = 0;
      for (const cancel of [...activeParseCancellers]) cancel();
      for (const request of parseQueue.splice(0)) request.reject(new Error('Migaku parsing was refreshed.'));
      parseResults.clear();
      parseRequests.clear();
      parseFailures.clear();
      parserWarningMessage = '';
      status.textContent = '';
      delete status.dataset.tone;
      syncParserAlert();
      updateParserStatus();
      for (const item of elements) {
        item.target.replaceChildren();
        item.target.dataset.smbMigakuTextState = 'unmounted';
        item.target.dataset.smbMigakuParseState = 'unmounted';
        delete item.target.dataset.smbMigakuLanguage;
        delete item.target.dataset.smbMigakuParseError;
        item.target.lang = migakuLanguage;
      }
      // Keep the current subtitle visible as plain source text while Migaku
      // reparses. If the relay fails, the user still sees the cue on screen.
      if (active) renderOnScreenSubtitle(active);
      const parseItems = visibleCueItems().filter((item) => item !== active);
      if (active) parseItems.unshift(active);
      for (const item of parseItems) {
        void ensureMigakuTokens(item, {
          priority: item === active,
          visibilityDriven: item !== active && Boolean(parserVisibilityObserver),
        })
          .catch(() => {});
      }
    };

    const syncMigakuLanguage = (host) => {
      const selectedLanguage = host?.getAttribute('data-mgk-lang-selected') || '';
      const nextLanguage = trackLanguage || selectedLanguage;
      const nextSource = trackLanguage ? 'track' : selectedLanguage ? 'migaku' : '';
      if (nextLanguage === migakuLanguage && nextSource === migakuLanguageSource) return;
      migakuLanguage = nextLanguage;
      migakuLanguageSource = nextSource;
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
  let subtitleVerticalOffsetPercent = 0;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let overlayLayoutFrame = 0;
  const syncSubtitleOverlayPosition = () => {
    if (!subtitleOverlay.isConnected) return;
    const videoBounds = video.getBoundingClientRect();
    if (videoBounds.width < 32 || videoBounds.height < 32) {
      subtitleOverlay.hidden = true;
      return;
    }
    const controls = playerRoot.querySelector('[class*="control-bar-layer"]');
    const controlsStyle = controls ? getComputedStyle(controls) : null;
    const controlsVisible = controls && controlsStyle?.display !== 'none'
      && controlsStyle?.visibility !== 'hidden' && Number(controlsStyle?.opacity ?? 1) > 0.05;
    const controlTops = controlsVisible ? [...controls.querySelectorAll('button,[role="button"],input')]
      .flatMap((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden'
          && Number(style.opacity || 1) > 0.05 && rect.top > videoBounds.top + videoBounds.height * 0.5
          && rect.top < videoBounds.bottom ? [rect.top] : [];
      }) : [];
    const controlsBounds = controlsVisible ? controls.getBoundingClientRect() : null;
    const controlsTop = controlTops.length ? Math.min(...controlTops)
      : controlsBounds?.width > 0 && controlsBounds?.height > 0 ? controlsBounds.top : videoBounds.bottom;
    const margin = Math.max(8, Math.min(22, videoBounds.height * 0.025));
    let captionTop = null;
    if (location.hostname === 'web.stremio.com') {
      // Stremio's native caption layer is an absolutely positioned sibling of
      // the video with generated classes. Search the video wrapper, not the
      // full player tree (which also contains thousands of cue-browser nodes).
      // Detect its bounds instead of hard-coding generated classes.
      const captionRoot = video.parentElement || playerRoot;
      for (const element of captionRoot.querySelectorAll('div')) {
        if (element === uiHost || element.contains(uiHost) || uiHost.contains(element)) continue;
        const text = element.textContent?.trim() || '';
        if (!text || text.length > 240) continue;
        const bounds = element.getBoundingClientRect();
        if (bounds.width < videoBounds.width * 0.55 || bounds.height < 24
          || bounds.height > videoBounds.height * 0.25
          || bounds.top < videoBounds.top + videoBounds.height * 0.62
          || bounds.bottom > videoBounds.bottom + 4) continue;
        const style = getComputedStyle(element);
        if (style.position !== 'absolute' || style.display === 'none'
          || style.visibility === 'hidden' || Number(style.opacity || 1) < 0.05) continue;
        captionTop = captionTop === null ? bounds.top : Math.min(captionTop, bounds.top);
      }
    }
    const baseBottom = Math.min(videoBounds.bottom - margin,
      controlsVisible ? controlsTop - margin : videoBounds.bottom - margin);
    const captionLimitedBottom = Number.isFinite(captionTop)
      ? Math.min(baseBottom, captionTop - margin)
      : baseBottom;
    const verticalOffset = videoBounds.height * subtitleVerticalOffsetPercent / 100;
    const bottomLimit = controlsVisible ? controlsTop - margin : videoBounds.bottom - margin;
    const safeBottomLimit = Number.isFinite(captionTop) ? Math.min(bottomLimit, captionTop - margin) : bottomLimit;
    const bottom = Math.max(videoBounds.top + margin + 24,
      Math.min(captionLimitedBottom + verticalOffset, safeBottomLimit));
    const availableHeight = Math.max(0, bottom - videoBounds.top - margin);
    if (availableHeight < 24) {
      subtitleOverlay.hidden = true;
      return;
    }
    // Geometry updates can happen between cues. Do not turn the empty overlay
    // into a tiny visible box; only an active cue may expose it.
    subtitleOverlay.hidden = !active;
    subtitleOverlay.style.left = `${videoBounds.left + videoBounds.width / 2}px`;
    subtitleOverlay.style.maxWidth = `${Math.min(1100, videoBounds.width * 0.9)}px`;
    subtitleOverlay.style.maxHeight = `${Math.min(videoBounds.height * 0.38, availableHeight)}px`;
    subtitleOverlay.style.fontSize = `${Math.min(40, Math.max(18, Math.min(videoBounds.width * 0.04, videoBounds.height * 0.065)))}px`;
    subtitleOverlay.style.top = `${bottom}px`;
  };
  const scheduleSubtitleOverlayPosition = () => {
    if (overlayLayoutFrame) return;
    overlayLayoutFrame = window.requestAnimationFrame(() => {
      overlayLayoutFrame = 0;
      syncSubtitleOverlayPosition();
    });
  };
  const renderOnScreenSubtitle = (cue) => {
    if (!cue) {
      subtitleOverlay.hidden = true;
      return;
    }
    const parsedReady = cue.target.dataset.smbMigakuParseState === 'ready'
      && cue.target.dataset.smbMigakuLanguage === migakuLanguage;
    let visibleTarget;
    if (parsedReady) {
      visibleTarget = cue.target.cloneNode(true);
      visibleTarget.classList.remove('smb-target');
      visibleTarget.classList.add('smb-overlay-target');
      visibleTarget.style.removeProperty('font-size');
      for (const attribute of [...visibleTarget.attributes]) {
        if (attribute.name.startsWith('data-smb-')) visibleTarget.removeAttribute(attribute.name);
      }
    } else {
      // Keep subtitles visible while Migaku initializes or retries. This is
      // plain source text only; Migaku remains the sole parser and replaces it
      // with its parsed DOM once that result is ready.
      visibleTarget = document.createElement('span');
      visibleTarget.className = 'smb-overlay-target notranslate';
      visibleTarget.setAttribute('translate', 'no');
      visibleTarget.textContent = cueText(cue.row.target);
    }
    visibleTarget.removeAttribute('id');
    visibleTarget.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
    overlayTarget.replaceWith(visibleTarget);
    overlayTarget = visibleTarget;
    overlayTarget.lang = migakuLanguage;
    overlaySecondary.textContent = secondaryInput.checked ? normalizeText(cue.row.secondary) : '';
    overlaySecondary.hidden = !overlaySecondary.textContent;
    subtitleOverlay.hidden = false;
    syncSubtitleOverlayPosition();
  };
  refreshActiveOverlay = (cue) => {
    if (cue === active) renderOnScreenSubtitle(cue);
  };
  subtitleOverlay.addEventListener('click', (event) => {
    const clicked = event.composedPath().find((node) => node?.nodeType === 1
      && node.classList?.contains('migaku-token'));
    if (!clicked || !active) return;
    const visibleTokens = [...overlayTarget.querySelectorAll('.migaku-token')];
    const index = visibleTokens.indexOf(clicked);
    const sourceToken = active.target.querySelectorAll('.migaku-token')[index];
    if (!sourceToken) return;
    event.preventDefault();
    event.stopPropagation();
    sourceToken.click();
  });
  const scrollCurrent = () => {
    const cue = playbackCue || active;
    if (!cue || panel.hidden) return;
    const listBounds = list.getBoundingClientRect();
    const cueBounds = cue.card.getBoundingClientRect();
    if (cueBounds.top < listBounds.top) list.scrollTop -= listBounds.top - cueBounds.top;
    else if (cueBounds.bottom > listBounds.bottom) list.scrollTop += cueBounds.bottom - listBounds.bottom;
    syncReturnButtonVisibility();
  };
  let followScrollRevision = 0;
  const scheduleFollowPlaybackScroll = () => {
    const revision = ++followScrollRevision;
    let settledFrames = 0;
    const waitForLayout = () => window.requestAnimationFrame(() => {
      if (revision !== followScrollRevision || !followPlayback || panel.hidden || !panel.isConnected) return;
      settledFrames += 1;
      if (settledFrames < 3) waitForLayout();
      else scrollCurrent();
    });
    waitForLayout();
  };
  const setActiveCue = (cue) => {
    if (cue === active) return;
    active?.card.removeAttribute('aria-current');
    active?.card.removeAttribute('data-current');
    active = cue;
    if (active) {
      const selectedCue = active;
      renderOnScreenSubtitle(selectedCue);
      void ensureMigakuTokens(selectedCue, { priority: true })
        .then(() => refreshActiveOverlay(selectedCue))
        .catch(() => { if (active === selectedCue) renderOnScreenSubtitle(selectedCue); });
      active.card.setAttribute('aria-current', 'true');
      active.card.dataset.current = 'true';
      if (followPlayback) scrollCurrent();
    } else subtitleOverlay.hidden = true;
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
  const crunchyrollTimeline = config.layoutMode === 'video-adjacent'
    ? playerRoot.querySelector('.timeline-container') : null;
  const crunchyrollControlsLayer = crunchyrollTimeline?.parentElement?.parentElement?.parentElement?.parentElement || null;
  const layoutLayers = [...new Set([playerRoot, videoLayer, controlBarLayer, crunchyrollControlsLayer].filter(Boolean))];
  const layoutBaseline = new Map(layoutLayers.map((layer) => [layer, Object.fromEntries(
    ['position', 'left', 'right', 'top', 'bottom', 'width', 'height'].map((property) => [property, layer.style.getPropertyValue(property)]),
  )]));
  let layoutBaselinePlayerRect = playerRoot.getBoundingClientRect();
  let layoutBaselineViewport = { width: window.innerWidth, height: window.innerHeight };
  let videoLayoutApplied = false;
  const restoreVideoLayout = () => {
    for (const [layer, properties] of layoutBaseline) {
      for (const [property, value] of Object.entries(properties)) {
        if (value) layer.style.setProperty(property, value);
        else layer.style.removeProperty(property);
      }
    }
  };
  let subtitleOffsetMs = 0;
  let subtitleFontSize = 0;
  let railWidth = 500;
  let panelWidthControlEnabled = false;
  let updatePanelWidthControls = () => {};
  let orientationMode = 'auto';
  let bottomPanelHeightPercent = 30;
  const applySplitLayout = (opened) => {
    if (window.innerWidth !== layoutBaselineViewport.width || window.innerHeight !== layoutBaselineViewport.height) {
      if (videoLayoutApplied) {
        restoreVideoLayout();
        videoLayoutApplied = false;
      }
      layoutBaselinePlayerRect = playerRoot.getBoundingClientRect();
      layoutBaselineViewport = { width: window.innerWidth, height: window.innerHeight };
    }
    const bounds = playerRoot.getBoundingClientRect();
    if (!opened) {
      updatePanelWidthControls(false);
      restoreVideoLayout();
      videoLayoutApplied = false;
      if (panel.parentElement !== uiHost) uiHost.append(panel);
      panel.style.cssText = '';
      delete panel.dataset.layoutOrientation;
      delete panel.dataset.narrowSide;
      return;
    }
    if (config.layoutMode === 'video-adjacent') {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const fullscreenRoot = document.fullscreenElement;
      const panelRoot = fullscreenRoot && fullscreenRoot !== document.documentElement
        && fullscreenRoot !== document.body ? fullscreenRoot : document.body;
      const overlay = crunchyrollOverlayBounds(viewport, railWidth);
      const playerSplit = overlay && !documentFullscreen
        ? crunchyrollFullscreenSplit(viewport, railWidth)
        : null;
      // The video layer itself shrinks in side mode. Base split geometry on
      // the unmodified player rectangle so ResizeObserver cannot alternate
      // between the original letterbox gap and the resized player width.
      const playerRect = videoLayoutApplied ? layoutBaselinePlayerRect : playerRoot.getBoundingClientRect();
      const canReservePlayerWidth = playerSplit
        && playerRect.width >= playerSplit.playerWidth + 32
        && playerRect.right >= playerSplit.panelLeft + 280;
      let adjacent = adjacentPanelBounds(video.getBoundingClientRect(), viewport, {
        width: video.videoWidth,
        height: video.videoHeight,
      }, railWidth);
      // After the first split, the resized video itself appears to leave a
      // right-side gap. Keep the player split authoritative on later
      // ResizeObserver passes instead of restoring the baseline layout.
      // Prefer a real player split whenever the available letterbox gap is
      // narrower than the requested rail. Otherwise the width stepper only
      // changes the preferred value while the panel remains pinned to the
      // old gap, making the setting appear inert.
      if (canReservePlayerWidth && (videoLayoutApplied || !adjacent
        || adjacent.width < playerSplit.panelWidth)) {
        updatePanelWidthControls(true);
        if (panel.parentElement !== panelRoot) panelRoot.append(panel);
        panel.dataset.layoutOrientation = 'side';
        panel.dataset.narrowSide = String(playerSplit.panelWidth < 360);
        syncParserAlert();
        const fontSize = subtitleFontSize || Math.min(64, Math.max(32, playerSplit.panelWidth * 0.1));
        const secondaryFontSize = Math.max(12, Math.min(16, fontSize * 0.72));
        videoLayer.style.setProperty('position', 'absolute');
        videoLayer.style.setProperty('left', '0');
        const reservedWidth = Math.max(0, playerRect.right - playerSplit.panelLeft);
        videoLayer.style.setProperty('right', `${reservedWidth}px`);
        videoLayer.style.setProperty('top', '0');
        videoLayer.style.setProperty('bottom', '0');
        videoLayer.style.setProperty('width', 'auto');
        videoLayer.style.setProperty('height', '100%');
        if (crunchyrollControlsLayer) {
          crunchyrollControlsLayer.style.setProperty('width', `${playerSplit.panelLeft - playerRect.left}px`);
        }
        videoLayoutApplied = true;
        const panelTop = adjacent?.top ?? Math.max(0, Math.floor(playerRect.top));
        const panelHeight = adjacent?.height ?? Math.floor(Math.min(playerRect.bottom, viewport.height) - panelTop);
        panel.style.cssText = `position:fixed;inset:auto;left:${playerSplit.panelLeft}px;top:${panelTop}px;width:${playerSplit.panelWidth}px;height:${panelHeight}px;min-width:0;z-index:2147483646;--smb-target-font-size:${fontSize}px;--smb-secondary-font-size:${secondaryFontSize}px;`;
        syncBrowserCueFontSizes(fontSize);
        return;
      }
      if (videoLayoutApplied) {
        restoreVideoLayout();
        videoLayoutApplied = false;
        adjacent = adjacentPanelBounds(video.getBoundingClientRect(), viewport, {
          width: video.videoWidth,
          height: video.videoHeight,
        }, railWidth);
      }
      if (adjacent) {
        updatePanelWidthControls(true);
        if (panel.parentElement !== panelRoot) panelRoot.append(panel);
        panel.dataset.layoutOrientation = 'side';
        panel.dataset.narrowSide = String(adjacent.width < 360);
        syncParserAlert();
        const fontSize = subtitleFontSize || Math.min(64, Math.max(32, adjacent.width * 0.1));
        const secondaryFontSize = Math.max(12, Math.min(16, fontSize * 0.72));
        panel.style.cssText = `position:fixed;inset:auto;left:${adjacent.left}px;top:${adjacent.top}px;width:${adjacent.width}px;height:${adjacent.height}px;min-width:0;z-index:2147483646;--smb-target-font-size:${fontSize}px;--smb-secondary-font-size:${secondaryFontSize}px;`;
        syncBrowserCueFontSizes(fontSize);
        return;
      }
      // Crunchyroll often fills the viewport or enters element-fullscreen. Keep
      // its player and control bar untouched; use a bounded drawer over video.
      if (panel.parentElement !== panelRoot) panelRoot.append(panel);
      if (!overlay) {
        updatePanelWidthControls(false);
        return;
      }
      updatePanelWidthControls(overlay.orientation === 'side');
      panel.dataset.layoutOrientation = overlay.orientation;
      panel.dataset.narrowSide = String(overlay.orientation === 'bottom' || overlay.width < 360);
      syncParserAlert();
      const fontSize = subtitleFontSize || Math.min(64, Math.max(32, overlay.width * 0.1));
      const secondaryFontSize = Math.max(12, Math.min(16, fontSize * 0.72));
      panel.style.cssText = `position:fixed;inset:auto;left:${overlay.left}px;top:${overlay.top}px;width:${overlay.width}px;height:${overlay.height}px;min-width:0;z-index:2147483646;--smb-target-font-size:${fontSize}px;--smb-secondary-font-size:${secondaryFontSize}px;`;
      syncBrowserCueFontSizes(fontSize);
      return;
    }
    if (panel.parentElement !== uiHost) {
      uiHost.append(panel);
      panel.style.cssText = '';
      delete panel.dataset.layoutOrientation;
      delete panel.dataset.narrowSide;
    }
    const layout = chooseLayout(bounds);
    updatePanelWidthControls(layout.orientation === 'side');
    panel.dataset.layoutOrientation = layout.orientation;
    panel.dataset.narrowSide = String(layout.orientation === 'side' && layout.sideWidth < 320);
    syncParserAlert();
    const subtitleAreaWidth = layout.orientation === 'side' && layout.sideWidth ? layout.sideWidth : bounds.width;
    const autoFontSize = Math.min(64, Math.max(32, subtitleAreaWidth * 0.1));
    const preferredFontSize = subtitleFontSize || autoFontSize;
    const responsiveFontSize = preferredFontSize;
    const responsiveSecondaryFontSize = Math.max(12, Math.min(16, responsiveFontSize * 0.72));
    const responsiveTextStyle = `--smb-target-font-size:${responsiveFontSize}px;--smb-secondary-font-size:${responsiveSecondaryFontSize}px;`;
    syncBrowserCueFontSizes(responsiveFontSize);
    videoLayoutApplied = true;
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
  const setSplitLayout = (opened) => {
    applySplitLayout(opened);
    scheduleSubtitleOverlayPosition();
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
  const orientationSetting = makeSetting('Orientation', orientationInput);
  const followInput = document.createElement('input');
  followInput.type = 'checkbox';
  followInput.checked = true;
  followInput.setAttribute('aria-label', 'Follow playback');
  const followSetting = makeSetting('Follow playback', followInput, true);
  const autoHideToolbarInput = document.createElement('input');
  autoHideToolbarInput.type = 'checkbox';
  autoHideToolbarInput.checked = true;
  autoHideToolbarInput.setAttribute('aria-label', 'Auto-hide floating toolbar');
  const autoHideToolbarSetting = makeSetting('Auto-hide floating toolbar', autoHideToolbarInput, true);
  const stayOnVideoAfterCardInput = document.createElement('input');
  stayOnVideoAfterCardInput.type = 'checkbox';
  stayOnVideoAfterCardInput.checked = true;
  stayOnVideoAfterCardInput.setAttribute('aria-label', 'Stay on this video after card creation');
  const stayOnVideoSetting = makeSetting('Stay on this video after card creation', stayOnVideoAfterCardInput, true);
  const stripBracketedTextInput = document.createElement('input');
  stripBracketedTextInput.type = 'checkbox';
  stripBracketedTextInput.checked = true;
  stripBracketedTextInput.setAttribute('aria-label', 'Remove parenthesized and bracketed subtitle text');
  const stripBracketedTextSetting = makeSetting('Remove bracketed subtitle text', stripBracketedTextInput, true);
  const toolbarSecondaryInput = document.createElement('input');
  toolbarSecondaryInput.type = 'checkbox';
  toolbarSecondaryInput.checked = secondaryInput.checked;
  toolbarSecondaryInput.disabled = secondaryToggle.hidden;
  toolbarSecondaryInput.setAttribute('aria-label', 'Show secondary subtitles');
  const secondarySubtitleSetting = makeSetting('Show secondary subtitles', toolbarSecondaryInput, true);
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
  const widthControls = document.createElement('span');
  widthControls.className = 'smb-setting-controls';
  const widthDown = document.createElement('button');
  widthDown.type = 'button'; widthDown.className = 'smb-stepper'; widthDown.textContent = '−'; widthDown.setAttribute('aria-label', 'Narrow subtitle browser');
  const widthUp = document.createElement('button');
  widthUp.type = 'button'; widthUp.className = 'smb-stepper'; widthUp.textContent = '+'; widthUp.setAttribute('aria-label', 'Widen subtitle browser');
  widthControls.append(widthDown, widthUp);
  makeSetting('Panel width', widthControls);
  updatePanelWidthControls = (enabled) => {
    panelWidthControlEnabled = Boolean(enabled);
    for (const button of [widthDown, widthUp]) {
      button.disabled = !panelWidthControlEnabled;
      button.title = panelWidthControlEnabled
        ? button.getAttribute('aria-label')
        : 'Panel width is fixed in bottom orientation';
    }
  };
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
  const verticalPositionControls = document.createElement('span');
  verticalPositionControls.className = 'smb-offset-settings';
  const raiseSubtitleButton = document.createElement('button');
  raiseSubtitleButton.type = 'button'; raiseSubtitleButton.className = 'smb-stepper'; raiseSubtitleButton.textContent = '↑';
  raiseSubtitleButton.setAttribute('aria-label', 'Raise on-screen subtitles');
  const verticalPositionValue = document.createElement('output');
  verticalPositionValue.setAttribute('aria-live', 'polite');
  const lowerSubtitleButton = document.createElement('button');
  lowerSubtitleButton.type = 'button'; lowerSubtitleButton.className = 'smb-stepper'; lowerSubtitleButton.textContent = '↓';
  lowerSubtitleButton.setAttribute('aria-label', 'Lower on-screen subtitles');
  const verticalPositionReset = document.createElement('button');
  verticalPositionReset.type = 'button'; verticalPositionReset.className = 'smb-stepper'; verticalPositionReset.textContent = 'Auto';
  verticalPositionReset.setAttribute('aria-label', 'Reset on-screen subtitle position');
  verticalPositionControls.append(raiseSubtitleButton, verticalPositionValue, lowerSubtitleButton, verticalPositionReset);
  makeSetting('Subtitle vertical position', verticalPositionControls);
  for (const setting of [browserFontSetting, widthControls.parentElement, heightControls.parentElement,
    offsetSettings.parentElement, verticalPositionControls.parentElement, orientationSetting,
    followSetting, autoHideToolbarSetting, stayOnVideoSetting, stripBracketedTextSetting, secondarySubtitleSetting]) {
    settingsMenu.append(setting);
  }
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
    // Mobile Chromium can expose a ~980px layout viewport scaled down to the
    // phone. Grow layout dimensions so the menu and touch targets stay usable.
    const visualScale = Number(viewport?.scale) || 1;
    const menuScale = Math.max(1, Math.min(2.5, 1 / visualScale));
    const safeTop = viewportTop + 8;
    const safeBottom = viewportTop + viewportHeight - 8;
    const menuWidth = Math.max(0, Math.min(320 * menuScale, viewportWidth - 16));
    const menuHeight = Math.max(0, Math.min(560 * menuScale, viewportHeight - 16));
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
    settingsMenu.style.width = `${menuWidth / (scaleX * menuScale)}px`;
    settingsMenu.style.left = `${(left - rootRect.left) / scaleX}px`;
    settingsMenu.style.right = 'auto';
    settingsMenu.style.top = `${(top - rootRect.top) / scaleY}px`;
    settingsMenu.style.maxHeight = `${Math.max(0, Math.min(maxHeight, safeBottom - top)) / (scaleY * menuScale)}px`;
    settingsMenu.style.transformOrigin = 'top left';
    settingsMenu.style.transform = menuScale > 1 ? `scale(${menuScale})` : 'none';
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
  const onPlayerActivity = () => {
    showToolbar();
    scheduleSubtitleOverlayPosition();
  };
  const onPlayerTransition = (event) => {
    if (event.target !== subtitleOverlay && subtitleOverlay.contains(event.target)) return;
    scheduleSubtitleOverlayPosition();
  };
  const onFullscreenChange = () => {
    const fullscreenRoot = document.fullscreenElement;
    const documentFullscreen = fullscreenRoot === document.documentElement || fullscreenRoot === document.body;
    if (fullscreenRoot?.contains(video) && !fullscreenRoot.contains(playerRoot) && !documentFullscreen) {
      if (!fullscreenRoot.contains(uiHost)) fullscreenRoot.append(uiHost);
    } else if (uiHost.parentElement !== playerRoot) playerRoot.append(uiHost);
    const subtitleLayerRoot = fullscreenRoot?.contains(video) && !documentFullscreen
      ? fullscreenRoot : document.documentElement;
    if (subtitleLayer.parentElement !== subtitleLayerRoot) subtitleLayerRoot.append(subtitleLayer);
    if (config.layoutMode === 'video-adjacent' && !panel.hidden) {
      const panelRoot = fullscreenRoot && !documentFullscreen ? fullscreenRoot : document.body;
      if (panel.parentElement !== panelRoot) panelRoot.append(panel);
    }
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    showToolbar();
    scheduleSubtitleOverlayPosition();
  };
  playerRoot.addEventListener('pointermove', onPlayerActivity, { passive: true });
  playerRoot.addEventListener('pointerdown', onPlayerActivity, { passive: true });
  playerRoot.addEventListener('touchstart', onPlayerActivity, { passive: true });
  playerRoot.addEventListener('focusin', onPlayerActivity);
  playerRoot.addEventListener('transitionend', onPlayerTransition, true);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  const layoutObserver = new ResizeObserver(() => {
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    positionSettingsMenu();
    scheduleSubtitleOverlayPosition();
  });
  layoutObserver.observe(playerRoot);
  layoutObserver.observe(videoLayer);
  layoutObserver.observe(video);
  if (controlBarLayer) layoutObserver.observe(controlBarLayer);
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
    if (!panel.hidden && followPlayback) scheduleFollowPlaybackScroll();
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
  stayOnVideoAfterCardInput.addEventListener('change', () => {
    void chrome.storage.local.set({ focusMigakuAfterCardCreation: !stayOnVideoAfterCardInput.checked }).catch(() => {});
  });
  stripBracketedTextInput.addEventListener('change', () => {
    stripBracketedSubtitleText = stripBracketedTextInput.checked;
    void chrome.storage.local.set({ stripBracketedSubtitleText }).catch(() => {});
    retryMigakuParsing();
    refreshCueList();
  });
  const syncCardFocusPreference = (changes, area) => {
    if (area === 'local' && changes.focusMigakuAfterCardCreation) {
      stayOnVideoAfterCardInput.checked = changes.focusMigakuAfterCardCreation.newValue !== true;
    }
  };
  chrome.storage.onChanged?.addListener(syncCardFocusPreference);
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
    if (!panelWidthControlEnabled) return;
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
  const resetSubtitleBrowserFontSize = () => {
    subtitleFontSize = 0;
    fontValue.textContent = 'Auto';
    panel.style.removeProperty('--smb-target-font-size');
    if (!panel.hidden) setSplitLayout(true);
    void chrome.storage.local.set({ subtitleFontSize: 0 }).catch(() => {});
  };
  orientationMode = 'auto';
  void chrome.storage.local.get({
    followPlayback: true,
    autoHideToolbar: true,
    focusMigakuAfterCardCreation: false,
    stripBracketedSubtitleText: true,
    subtitleFontSize: 0,
    subtitleBrowserWidth: 500,
    subtitleOffsetMs: 0,
    subtitleVerticalOffsetPercent: 0,
    subtitleBrowserOrientation: 'auto',
    subtitlePanelHeightPercent: 30,
  }).then((prefs) => {
    followInput.checked = prefs.followPlayback !== false;
    followPlayback = followInput.checked;
    autoHideToolbarInput.checked = prefs.autoHideToolbar !== false;
    autoHideToolbar = autoHideToolbarInput.checked;
    stayOnVideoAfterCardInput.checked = prefs.focusMigakuAfterCardCreation !== true;
    stripBracketedTextInput.checked = prefs.stripBracketedSubtitleText === true;
    stripBracketedSubtitleText = stripBracketedTextInput.checked;
    railWidth = Math.max(320, Math.min(560, Number(prefs.subtitleBrowserWidth) || 500));
    subtitleOffsetMs = Math.max(-10_000, Math.min(10_000, Number(prefs.subtitleOffsetMs) || 0));
    subtitleVerticalOffsetPercent = Math.max(-20, Math.min(20, Number(prefs.subtitleVerticalOffsetPercent) || 0));
    subtitleFontSize = Number.isFinite(Number(prefs.subtitleFontSize)) && Number(prefs.subtitleFontSize) > 0
      ? Math.max(14, Math.min(120, Number(prefs.subtitleFontSize))) : 0;
    fontValue.textContent = subtitleFontSize ? subtitleFontSize + 'px' : 'Auto';
    orientationMode = ['auto', 'horizontal', 'vertical'].includes(prefs.subtitleBrowserOrientation)
      ? prefs.subtitleBrowserOrientation : 'auto';
    orientationInput.value = orientationMode;
    bottomPanelHeightPercent = Math.max(20, Math.min(65, Number(prefs.subtitlePanelHeightPercent) || 30));
    updatePanelHeightLabel();
    if (subtitleFontSize) panel.style.setProperty('--smb-target-font-size', `${subtitleFontSize}px`);
    else panel.style.removeProperty('--smb-target-font-size');
    updateOffsetLabel();
    updateVerticalPositionLabel();
    if (!panel.hidden) setSplitLayout(true);
    syncToolbarPosition();
    positionSettingsMenu();
    syncReturnButtonVisibility();
    if (followPlayback && !panel.hidden) scheduleFollowPlaybackScroll();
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
  const updateVerticalPositionLabel = () => {
    const value = subtitleVerticalOffsetPercent;
    verticalPositionValue.textContent = `${value > 0 ? '+' : ''}${value}%`;
  };
  const changeSubtitleVerticalPosition = (amount) => {
    subtitleVerticalOffsetPercent = Math.max(-20, Math.min(20, subtitleVerticalOffsetPercent + amount));
    updateVerticalPositionLabel();
    syncSubtitleOverlayPosition();
    void chrome.storage.local.set({ subtitleVerticalOffsetPercent }).catch(() => {});
  };
  offsetSettingsLeft.addEventListener('click', () => updateOffset(-250));
  offsetSettingsRight.addEventListener('click', () => updateOffset(250));
  offsetSettingsReset.addEventListener('click', () => { subtitleOffsetMs = 0; updateOffsetLabel(); void chrome.storage.local.set({ subtitleOffsetMs: 0 }).catch(() => {}); });
  raiseSubtitleButton.addEventListener('click', () => changeSubtitleVerticalPosition(-2));
  lowerSubtitleButton.addEventListener('click', () => changeSubtitleVerticalPosition(2));
  verticalPositionReset.addEventListener('click', () => { subtitleVerticalOffsetPercent = 0; updateVerticalPositionLabel(); syncSubtitleOverlayPosition(); void chrome.storage.local.set({ subtitleVerticalOffsetPercent: 0 }).catch(() => {}); });
  fontDown.addEventListener('click', () => changeSubtitleFontSize(-2));
  fontUp.addEventListener('click', () => changeSubtitleFontSize(2));
  fontAuto.addEventListener('click', resetSubtitleBrowserFontSize);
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
    positionSettingsMenu();
    scheduleSubtitleOverlayPosition();
  };
  const onVisualViewportChange = () => updatePlayerLayout();
  window.visualViewport?.addEventListener('resize', onVisualViewportChange, { passive: true });
  window.visualViewport?.addEventListener('scroll', onVisualViewportChange, { passive: true });
  window.addEventListener('resize', updatePlayerLayout, { passive: true });
  window.addEventListener('scroll', updatePlayerLayout, { passive: true, capture: true });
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
    status.textContent = `Capturing this sentence from ${sourceLabel}…`;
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
      const cueNeedsSeek = Math.abs(video.currentTime - targetTime) >= 0.08;
      if (!usesMediaSource && (cueNeedsSeek || video.seeking || (video.paused && video.readyState < 2))) {
        // DRM/MSE players may leave `seeking` set until playback resumes.
        if (!wasPaused) resumePlaybackAfterFailure = true;
        video.pause();
        if (cueNeedsSeek) video.currentTime = targetTime;
        // Some DRM/MSE players (Crunchyroll included) stay at HAVE_METADATA while
        // paused even after the seek has landed. Do not wait for decoded data
        // before the muted playback below: that playback is what wakes the decoder.
        const frameDeadline = performance.now() + 5000;
        const resumeForFrame = video.paused;
        const frameMuteState = video.muted;
        try {
          // A paused seek can leave the last decoded frame on screen. Briefly
          // play muted so Chrome submits the cue frame to the compositor.
          if (resumeForFrame) {
            video.muted = true;
            await new Promise((resolve, reject) => {
              const timeout = window.setTimeout(() => reject(
                new Error(`${sourceLabel} did not start playback to decode the selected sentence frame.`),
              ), 5000);
              Promise.resolve(video.play()).then((value) => {
                window.clearTimeout(timeout);
                resolve(value);
              }, (error) => {
                window.clearTimeout(timeout);
                reject(error);
              });
            });
          }
          if (typeof video.requestVideoFrameCallback === 'function') {
            await new Promise((resolve, reject) => {
              let callbackId;
              const timeout = window.setTimeout(() => {
                if (callbackId != null) video.cancelVideoFrameCallback?.(callbackId);
                reject(new Error(`${sourceLabel} did not render the selected sentence frame.`));
              }, Math.max(1, frameDeadline - performance.now()));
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
            while (video.seeking || Math.abs(video.currentTime - targetTime) > 0.75 || video.readyState < 2) {
              if (performance.now() >= frameDeadline) throw new Error(`${sourceLabel} did not render the selected sentence frame.`);
              await new Promise((resolve) => window.setTimeout(resolve, 40));
            }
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
        }
      }
      if (!started?.ok) throw new Error(started?.error || 'Could not start sentence capture.');
      if (started.mode === 'media-source') usesMediaSource = true;
      recordingStarted = true;
      if (usesMediaSource) {
        status.textContent = `Extracting sentence audio and screenshot from ${sourceLabel}…`;
      } else {
        await video.play();
        resumePlaybackAfterFailure = false;
        status.textContent = `Recording sentence audio from ${sourceLabel}…`;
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
        status.textContent = `${sourceLabel} did not finish playing this cue. Migaku stayed closed so the capture can complete.`;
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
      const cardAndMediaConfirmed = saved.result?.saveConfirmed === true
        && saved.result?.mediaPersistenceVerified === true;
      if (cardAndMediaConfirmed) {
        status.textContent = `Migaku Memory confirmed “${requestTargetWord}” with sentence audio and screenshot after reload.`;
        status.dataset.tone = 'success';
      } else if (saved.result?.saveConfirmed === true) {
        const audioState = saved.result?.audioPersistenceVerified === true ? 'verified' : 'not verified';
        const imageState = saved.result?.imagePersistenceVerified === true ? 'verified' : 'not verified';
        status.textContent = `Migaku Memory saved “${requestTargetWord}”, but media is incomplete or unverified after reload (sentence audio: ${audioState}; screenshot: ${imageState}). Check the saved card before retrying.`;
        status.dataset.tone = 'error';
      } else {
        status.textContent = `Migaku Memory handoff sent for “${requestTargetWord}”, but no save confirmation appeared. Check the visible Memory page before retrying.`;
        status.dataset.tone = 'error';
      }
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
      if (overlayLayoutFrame) window.cancelAnimationFrame(overlayLayoutFrame);
      if (returnButtonSyncFrame) window.cancelAnimationFrame(returnButtonSyncFrame);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      chrome.storage.onChanged?.removeListener(syncCardFocusPreference);
      window.visualViewport?.removeEventListener('resize', onVisualViewportChange);
      window.visualViewport?.removeEventListener('scroll', onVisualViewportChange);
      playerRoot.removeEventListener('pointermove', onPlayerActivity);
      playerRoot.removeEventListener('pointerdown', onPlayerActivity);
      playerRoot.removeEventListener('touchstart', onPlayerActivity);
      playerRoot.removeEventListener('focusin', onPlayerActivity);
      playerRoot.removeEventListener('transitionend', onPlayerTransition, true);
      window.removeEventListener('resize', updatePlayerLayout);
      window.removeEventListener('scroll', updatePlayerLayout, true);
      video.removeEventListener('resize', updatePlayerLayout);
      layoutObserver.disconnect();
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
      subtitleLayer.remove();
      if (createdViewportMeta) injectedViewportMeta?.remove();
      else if (injectedViewportMeta) {
        if (originalViewportMetaContent === null) injectedViewportMeta.removeAttribute('content');
        else injectedViewportMeta.setAttribute('content', originalViewportMetaContent);
      }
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
    if (!panel.isConnected || document.getElementById('stremio-migaku-cue-browser') !== panel) {
      clearInterval(window.__stremioMigakuCueTimer);
      return;
    }
    const mountedSourcePath = String(panel.dataset.smbSourcePagePath || '');
    if (config.sourceLabel === 'Crunchyroll' && location.hostname === 'www.crunchyroll.com'
      && mountedSourcePath && mountedSourcePath !== location.pathname) {
      // Crunchyroll changes episodes with client-side navigation. Never leave
      // prior-episode rows available to seek or mine against the new video.
      panel.dataset.smbStaleSource = 'true';
      panel.dataset.smbStaleReason = 'cue-panel-path-mismatch';
      panel.dataset.smbObservedPath = location.pathname;
      subtitleOverlay.hidden = true;
      status.textContent = 'Crunchyroll episode changed. Reopen the Bridge to load this episode’s subtitles.';
      status.dataset.tone = 'error';
      parseGeneration += 1;
      parseQueue.length = 0;
      elements.length = 0;
      list.replaceChildren();
      window.clearInterval(window.__stremioMigakuCueTimer);
      return;
    }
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
    syncReturnButtonVisibility();
    if (followPlayback) scheduleFollowPlaybackScroll();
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
      syncReturnButtonVisibility();
      if (followPlayback) scheduleFollowPlaybackScroll();
    }));
  }
  return { ok: true, cueCount: rows.length, pairedCount: rows.filter((row) => row.secondary).length };
}
