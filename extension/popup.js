import { mountCuePanel } from './cue-panel.js';
import { selectCaptureMode } from './capture-state.js';
import { pairSubtitleCues } from './cue-panel.js';
import { BUILD_VARIANT } from './variant.js';
import {
  encodeSubtitleBase64, fetchSelectedSubtitle, inspectStremioPage, parseSubtitleCues, pairParsedSubtitleTracks, prepareSubtitleFile,
  mediaSourceOriginPatterns, subtitleOriginPattern,
} from './stremio-subtitles.js';
import {
  inferSubtitleLanguages, migakuLanguageCode, pinnedSubtitleIndices, subtitleLanguageKey, subtitleLanguageLabel,
} from './subtitle-languages.js';
import { applyTheme, TOKENS } from './theme.js';
import { resolveTrackPreference, trackPreference } from './subtitle-track-preferences.js';

const $ = (id) => document.getElementById(id);
let activeTab;
let stremioState;
let subtitles = [];
let selectedLanguages = new Set();
let pinnedLanguages = [];
let languagesInitialized = false;
let asbCaptureMediaSupported = null;

applyTheme(document.documentElement);

function show(message, kind = '') {
  $('status').textContent = message;
  $('status').className = kind;
  $('session-state').dataset.state = kind === 'error' ? 'error' : kind === 'success' ? 'ready' : '';
  $('session-state').setAttribute('aria-label', kind === 'error' ? 'Connection needs attention'
    : kind === 'success' ? 'Ready' : 'Working');
}

function setCaptureStatus(message) {
  const target = BUILD_VARIANT === 'asbplayer' ? $('asb-capture-status') : $('capture-status');
  if (target) target.textContent = message;
}

async function evaluateInStremio(func, args = [], world = 'MAIN') {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: activeTab.id }, world, func, args,
  });
  return result?.result;
}

async function currentPanelStatus() {
  let selected;
  try { selected = selectedIndexes().map((index) => subtitles[index]); }
  catch { return null; }
  if (!selected[0]) return null;
  const expected = {
    title: String(stremioState?.title || '').trim(),
    targetLabel: shortTrackLabel(selected[0]),
    secondaryLabel: selected[1] ? shortTrackLabel(selected[1]) : '',
  };
  return evaluateInStremio((session) => {
    const panel = document.getElementById('stremio-migaku-cue-browser');
    if (!panel) return null;
    return {
      cueCount: panel.querySelectorAll('.smb-card').length,
      hidden: panel.hidden,
      sameSession: (panel.dataset.mediaTitle === session.title
        && panel.dataset.targetLabel === session.targetLabel
        && panel.dataset.secondaryLabel === session.secondaryLabel)
        || (panel.dataset.mediaTitle === undefined
          && panel.querySelector('.smb-heading h2')?.textContent.trim() === session.title
          && (panel.querySelector('.smb-track[data-role="target"]')?.title
            || panel.querySelector('.smb-track[data-role="target"]')?.textContent.trim()) === session.targetLabel
          && (panel.querySelector('.smb-track[data-role="secondary"]')?.title
            || panel.querySelector('.smb-track[data-role="secondary"]')?.textContent.trim()
            || '') === session.secondaryLabel),
    };
  }, [expected]);
}

async function openCurrentPanelAndRetryIfNeeded() {
  return evaluateInStremio(() => {
    const panel = document.getElementById('stremio-migaku-cue-browser');
    if (!panel) return { opened: false, retrying: false };
    if (panel.hidden) {
      const toggle = [...document.querySelectorAll('#stremio-migaku-player-toolbar button')]
        .find((button) => /subtitle browser/i.test(button.getAttribute('aria-label') || ''));
      toggle?.click();
    }
    const restoreHeader = document.getElementById('stremio-migaku-edge-restore');
    if (restoreHeader && !restoreHeader.hidden) restoreHeader.click();
    const retry = panel.querySelector('.smb-parser-alert:not([hidden]) button');
    retry?.click();
    return { opened: !panel.hidden, retrying: Boolean(retry) };
  });
}

function shortTrackLabel(track) {
  const language = subtitleLanguageLabel(track);
  const parts = String(track.label || '').split(' · ').map((part) => part.trim()).filter(Boolean);
  const provider = parts.find((part) => !/^\[?(?:SRT|VTT|ASS|SSA)\]?$/i.test(part)
    && !/\.(?:srt|vtt|ass|ssa)(?:\b|$)/i.test(part)
    && part.toLowerCase() !== language.toLowerCase());
  const format = (() => {
    const match = `${track.url} ${track.label}`.match(/\b(srt|vtt|ass|ssa)\b/i);
    return match?.[1]?.toUpperCase() || '';
  })();
  return [language, provider?.slice(0, 24), format].filter(Boolean).join(' · ');
}

function cleanupCuePanel() {
  for (const host of document.querySelectorAll('#stremio-migaku-player-ui')) {
    const panel = host.querySelector('#stremio-migaku-cue-browser');
    try { panel?.__stremioCleanup?.(); } catch { /* Remove stale UI even if an older cleanup hook is broken. */ }
    finally { host.remove(); }
  }
  document.querySelectorAll('#stremio-migaku-cue-browser').forEach((panel) => {
    try { panel.__stremioCleanup?.(); } catch { /* Stale cleanup hooks must not block a fresh mount. */ }
    finally { panel.remove(); }
  });
  document.querySelectorAll('#stremio-migaku-cue-browser-style').forEach((style) => style.remove());
  clearInterval(window.__stremioMigakuCueTimer);
  clearTimeout(window.__stremioMigakuToolbarTimer);
}

async function startDirectTabCapture() {
  const useFallback = BUILD_VARIANT === 'asbplayer' && asbCaptureMediaSupported === false;
  if (BUILD_VARIANT !== 'native' && !useFallback) return false;
  if (!activeTab?.id || new URL(activeTab.url).origin !== 'https://web.stremio.com') {
    throw new Error('Open a Stremio stream before starting learning.');
  }
  if (useFallback && !await chrome.permissions.contains({ permissions: ['tabCapture', 'offscreen'] })) return false;
  const tabCaptureAvailable = typeof chrome.tabCapture?.getMediaStreamId === 'function'
    && typeof chrome.offscreen?.createDocument === 'function';
  if (!tabCaptureAvailable && (BUILD_VARIANT !== 'native' || !chrome.offscreen?.createDocument)) {
    throw new Error('This browser cannot capture Stremio audio for the selected stream.');
  }
  const status = await chrome.runtime.sendMessage({ type: 'tab-audio-capture-status', tabId: activeTab.id });
  if (status?.running && (status.mode !== 'media-source' || !tabCaptureAvailable)) {
    setCaptureStatus('Stremio cue capture is ready for this session.');
    return true;
  }
  const mode = selectCaptureMode({ tabCaptureAvailable, nativeBuild: BUILD_VARIANT === 'native' });
  if (!mode) throw new Error('This browser cannot capture Stremio audio for the selected stream.');
  let streamId = '';
  if (mode === 'tab') streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: activeTab.id });
  const response = await chrome.runtime.sendMessage({
    type: 'start-tab-audio-capture', tabId: activeTab.id, mode, streamId,
  });
  if (!response?.ok) throw new Error(response?.error || 'Could not start Stremio audio capture.');
  setCaptureStatus('Stremio cue capture is ready for this session.');
  return true;
}

function filteredIndexes() {
  return subtitles.map((track, index) => ({ track, index }))
    .filter(({ track }) => selectedLanguages.has(subtitleLanguageKey(track)));
}

function addOption(select, index, track) {
  const option = document.createElement('option');
  option.value = String(index);
  const label = shortTrackLabel(track);
  const duplicates = filteredIndexes().filter(({ track: candidate }) => shortTrackLabel(candidate) === label);
  option.textContent = duplicates.length > 1
    ? `${label} · Track ${index + 1}`
    : label;
  select.append(option);
}

function renderTracks() {
  const previousTarget = $('target-track').value;
  const previousSecondary = $('secondary-track').value;
  const filtered = filteredIndexes();
  const target = $('target-track');
  target.replaceChildren();
  for (const { track, index } of filtered) addOption(target, index, track);
  if ([...target.options].some((option) => option.value === previousTarget)) target.value = previousTarget;
  else if (target.options.length) target.selectedIndex = 0;
  renderSecondaryTracks(previousSecondary);
}

function renderSecondaryTracks(previous = $('secondary-track').value) {
  const secondary = $('secondary-track');
  secondary.replaceChildren(new Option('None', ''));
  const targetIndex = $('target-track').value;
  for (const { track, index } of filteredIndexes()) {
    if (String(index) !== targetIndex) addOption(secondary, index, track);
  }
  if ([...secondary.options].some((option) => option.value === previous)) secondary.value = previous;
}

function renderLanguages() {
  const groups = inferSubtitleLanguages(subtitles, pinnedLanguages);
  if (!languagesInitialized) {
    selectedLanguages = new Set(groups.map((group) => group.key));
    languagesInitialized = true;
  } else selectedLanguages = new Set([...selectedLanguages].filter((key) => groups.some((group) => group.key === key)));
  const container = $('language-options');
  container.replaceChildren();
  for (const language of groups) {
    const choice = document.createElement('div');
    choice.className = 'language-choice';
    choice.dataset.selected = String(selectedLanguages.has(language.key));
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'language-toggle';
    toggle.textContent = language.label;
    toggle.setAttribute('aria-pressed', String(selectedLanguages.has(language.key)));
    toggle.setAttribute('aria-label', `Show ${language.label} subtitles`);
    toggle.addEventListener('click', () => {
      if (selectedLanguages.has(language.key)) selectedLanguages.delete(language.key);
      else selectedLanguages.add(language.key);
      renderLanguages();
      renderTracks();
      if (!selectedLanguages.size) show('Select an available language to list its subtitle tracks.');
    });
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'pin-toggle';
    const isPinned = pinnedLanguages.includes(language.key);
    pin.textContent = isPinned ? '★' : '☆';
    pin.setAttribute('aria-pressed', String(isPinned));
    pin.setAttribute('aria-label', `${isPinned ? 'Unpin' : 'Pin'} ${language.label}`);
    pin.addEventListener('click', async () => {
      pinnedLanguages = pinnedLanguages.includes(language.key)
        ? pinnedLanguages.filter((key) => key !== language.key)
        : [...pinnedLanguages, language.key];
      selectedLanguages.add(language.key);
      await chrome.storage.local.set({ pinnedSubtitleLanguages: pinnedLanguages });
      renderLanguages();
      renderTracks();
      applyPinnedTracks();
      await rememberSelectedTracks();
    });
    choice.append(toggle, pin);
    container.append(choice);
  }
}

function applyPinnedTracks() {
  const indices = pinnedSubtitleIndices(subtitles, pinnedLanguages);
  if (!indices.length) return;
  const [targetIndex, secondIndex] = indices;
  if (targetIndex >= 0 && [...$('target-track').options].some((option) => option.value === String(targetIndex))) {
    $('target-track').value = String(targetIndex);
  }
  renderSecondaryTracks();
  if (secondIndex >= 0 && secondIndex !== targetIndex
    && [...$('secondary-track').options].some((option) => option.value === String(secondIndex))) {
    $('secondary-track').value = String(secondIndex);
  } else if (indices.length === 1) $('secondary-track').value = '';
}

function selectedIndexes() {
  const targetValue = $('target-track').value;
  const target = Number(targetValue);
  if (!targetValue || !Number.isInteger(target) || !subtitles[target]) throw new Error('Choose target subtitles first.');
  const selected = [target];
  const secondaryValue = $('secondary-track').value;
  if (secondaryValue) {
    const second = Number(secondaryValue);
    if (!Number.isInteger(second) || !subtitles[second]) throw new Error('Choose valid second subtitles.');
    if (second === target) throw new Error('Choose a different second subtitle track.');
    selected.push(second);
  }
  return selected;
}

async function rememberSelectedTracks() {
  const indices = selectedIndexes();
  await chrome.storage.local.set({
    selectedTargetSubtitle: trackPreference(subtitles[indices[0]]),
    selectedSecondarySubtitle: indices[1] === undefined ? '' : trackPreference(subtitles[indices[1]]),
  });
  $('quick-restore').hidden = false;
}

async function restoreSelectedTracks() {
  const stored = await chrome.storage.local.get({ selectedTargetSubtitle: '', selectedSecondarySubtitle: '' });
  const targetMatch = resolveTrackPreference(subtitles, stored.selectedTargetSubtitle);
  const target = targetMatch.index;
  if (target >= 0 && [...$('target-track').options].some((option) => option.value === String(target))) {
    $('target-track').value = String(target);
    renderSecondaryTracks();
  } else if (targetMatch.ambiguous) {
    $('target-track').value = '';
    renderSecondaryTracks();
  }
  const secondaryMatch = resolveTrackPreference(subtitles, stored.selectedSecondarySubtitle);
  const secondary = secondaryMatch.index;
  if (secondary >= 0 && secondary !== target
    && [...$('secondary-track').options].some((option) => option.value === String(secondary))) {
    $('secondary-track').value = String(secondary);
  } else if (secondaryMatch.ambiguous) {
    $('secondary-track').value = '';
  }
  $('quick-restore').hidden = target < 0;
  return {
    restored: target >= 0,
    ambiguous: targetMatch.ambiguous || secondaryMatch.ambiguous,
  };
}

async function requestSelectedAccess(additionalPermissions = [], includeMediaSource = false) {
  const selected = selectedIndexes().map((index) => subtitles[index]);
  const origins = new Set(selected.map((track) => subtitleOriginPattern(track.url)));
  if (includeMediaSource) {
    if (!stremioState.mediaSourceOrigin) {
      throw new Error('This stream does not expose a direct media URL for browser-based cue capture.');
    }
    for (const origin of mediaSourceOriginPatterns(stremioState.mediaSourceUrl)) origins.add(origin);
  }
  const requestedOrigins = [...origins];
  const granted = await chrome.permissions.request({ origins: requestedOrigins, permissions: additionalPermissions });
  if (!granted) throw new Error(additionalPermissions.length
    ? 'Allow the selected subtitle source and in-memory Stremio capture permissions, then retry.'
    : 'Allow access to the selected subtitle sources, then retry.');
  return { request: ({ origins: requested }) => chrome.permissions.contains({ origins: requested }) };
}

async function prepareSelectedTracks(permissionApi, selected = selectedIndexes()) {
  const tracks = [];
  for (const [position, trackIndex] of selected.entries()) {
    const role = position === 0 ? 'target' : 'secondary';
    const track = subtitles[trackIndex];
    const fetched = await fetchSelectedSubtitle(track, permissionApi);
    const prepared = prepareSubtitleFile({ ...fetched, language: track.language });
    const language = String(track.language || 'und').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 16) || 'und';
    let fingerprint = 0x811c9dc5;
    for (let i = 0; i < prepared.text.length; i += 1) {
      fingerprint = Math.imul(fingerprint ^ prepared.text.charCodeAt(i), 0x01000193);
    }
    tracks.push({
      name: `stremio-${role}-${language}-${(fingerprint >>> 0).toString(16)}.${prepared.extension}`,
      base64: encodeSubtitleBase64(prepared.text),
      text: prepared.text,
      cues: parseSubtitleCues(prepared),
      language,
      role,
      format: prepared.extension,
      cueCount: prepared.cueCount,
    });
  }
  return tracks;
}

async function initializeStremio() {
  show('Reading the active Stremio stream…');
  stremioState = await evaluateInStremio(inspectStremioPage);
  if (!stremioState) throw new Error('Stremio returned no player details for the active stream.');
  if (stremioState.error) throw new Error(stremioState.error);
  const format = String(stremioState.mediaFormat || '').toUpperCase();
  $('media-format').textContent = format && format !== 'UNKNOWN' ? `Stream format · ${format}` : '';
  $('media-format').hidden = !format || format === 'UNKNOWN';
  subtitles = Array.isArray(stremioState.subtitles) ? stremioState.subtitles : [];
  if (!subtitles.length) throw new Error('This Stremio stream has no readable subtitle tracks.');
  $('track-count').textContent = `${subtitles.length} track${subtitles.length === 1 ? '' : 's'}`;
  const storedPins = await chrome.storage.local.get({ pinnedSubtitleLanguages: [] });
  pinnedLanguages = Array.isArray(storedPins.pinnedSubtitleLanguages)
    ? storedPins.pinnedSubtitleLanguages.map(String) : [];
  selectedLanguages = new Set();
  languagesInitialized = false;
  $('title').textContent = stremioState.title || 'Stremio stream';
  $('destination-status').textContent = BUILD_VARIANT === 'native'
    ? 'Stremio plays the stream · this extension reads subtitles · Migaku handles lookup.'
    : 'Stremio plays the stream · ASBPlayer manages cues and capture · Migaku handles lookup.';
  $('picker').hidden = false;
  renderLanguages();
  renderTracks();
  if (pinnedLanguages.length) applyPinnedTracks();
  else {
    const selectedIndex = subtitles.findIndex((track) => track.id === stremioState.selectedSubtitleId);
    if (selectedIndex >= 0) {
      $('target-track').value = String(selectedIndex);
      renderSecondaryTracks();
    }
  }
  const restore = await restoreSelectedTracks();
  show(restore.ambiguous
    ? 'Saved subtitle choice matches duplicate tracks. Choose the intended target and secondary tracks, then load once.'
    : `${subtitles.length} subtitle tracks available.`);
  return restore;
}

async function loadSelectedTracks({ requestAccess }) {
  $('load').disabled = true;
  $('quick-restore').disabled = true;
  $('cues').textContent = '';
  show(requestAccess ? 'Loading your selected subtitles…' : 'Loading your saved subtitles…');
  try {
    const selectedIndexesNow = selectedIndexes();
    const selected = selectedIndexesNow.map((index) => subtitles[index]);
    const fallbackNeedsCapture = BUILD_VARIANT === 'asbplayer' && asbCaptureMediaSupported === false;
    const sourceCaptureRequired = BUILD_VARIANT === 'native'
      && (typeof chrome.tabCapture?.getMediaStreamId !== 'function'
        || typeof chrome.offscreen?.createDocument !== 'function');
    const allowSilentTabFallback = BUILD_VARIANT === 'native' && Boolean(stremioState.mediaSourceOrigin);
    const origins = new Set(selected.map((track) => subtitleOriginPattern(track.url)));
    if (sourceCaptureRequired) {
      if (!stremioState.mediaSourceOrigin) {
        throw new Error('This stream does not expose a direct media URL for browser-based cue capture.');
      }
      for (const origin of mediaSourceOriginPatterns(stremioState.mediaSourceUrl)) origins.add(origin);
    }
    let permissionApi;
    if (requestAccess) {
      permissionApi = await requestSelectedAccess(
        fallbackNeedsCapture ? ['tabCapture', 'offscreen'] : [], sourceCaptureRequired || allowSilentTabFallback,
      );
      if (BUILD_VARIANT === 'native' || fallbackNeedsCapture) {
        const started = await startDirectTabCapture();
        if (!started) throw new Error('Allow in-memory Stremio audio capture to include sentence media in Migaku.');
      }
    } else {
      const hasAccess = await chrome.permissions.contains({ origins: [...origins] });
      if (!hasAccess) {
        show('Select subtitles, then load once to allow their sources. Next time, opening this extension loads them automatically.');
        return;
      }
      permissionApi = { request: ({ origins: requested }) => chrome.permissions.contains({ origins: requested }) };
    }
    await rememberSelectedTracks();
    const tracks = await prepareSelectedTracks(permissionApi, selectedIndexesNow);
    if (!tracks[0]?.cues.length) throw new Error('The selected learning subtitle has no readable timed cues.');
    let rows;
    if (BUILD_VARIANT === 'asbplayer') {
      const { loadSubtitlesIntoAsb } = await import('./asbplayer-api.js');
      const result = await loadSubtitlesIntoAsb({
        extensionId: $('asb-id').value,
        files: tracks.map(({ name, base64 }) => ({ name, base64 })),
      });
      asbCaptureMediaSupported = result.captureMediaSupported === true;
      if (!result.hasCues || !result.trackNumbers?.length) throw new Error('ASBPlayer did not return the selected subtitle cues.');
      rows = pairSubtitleCues(result.cues, result.trackNumbers[0], result.trackNumbers[1]);
    } else rows = pairParsedSubtitleTracks(tracks[0].cues, tracks[1]?.cues || []);
    let panelResult;
    await evaluateInStremio(cleanupCuePanel);
    await evaluateInStremio(cleanupCuePanel, [], 'ISOLATED');
    panelResult = await evaluateInStremio(mountCuePanel, [{
      title: stremioState.title,
      autoOpen: true,
      mediaSourceUrl: stremioState.mediaSourceUrl || '',
      rows,
      captureMode: BUILD_VARIANT,
      captureMediaFallback: BUILD_VARIANT === 'asbplayer' && asbCaptureMediaSupported === false,
      targetLabel: shortTrackLabel(selected[0]),
      targetLanguageLabel: subtitleLanguageLabel(selected[0]),
      secondaryLabel: selected[1] ? shortTrackLabel(selected[1]) : '',
      secondaryLanguageLabel: selected[1] ? subtitleLanguageLabel(selected[1]) : '',
      targetLanguage: migakuLanguageCode(selected[0]),
      secondaryLanguage: selected[1] ? migakuLanguageCode(selected[1]) : '',
      theme: TOKENS,
    }], 'ISOLATED');
    const mountedPanel = await evaluateInStremio(() => {
      const panel = document.getElementById('stremio-migaku-cue-browser');
      const cueCount = panel?.querySelectorAll('.smb-card').length || 0;
      return panel && cueCount > 0
        ? { ok: true, cueCount }
        : { ok: false, reason: 'The subtitle browser was not inserted into Stremio.' };
    });
    if (!mountedPanel?.ok && panelResult?.reason) mountedPanel.reason = panelResult.reason;
    panelResult = mountedPanel;
    $('cues').textContent = `${rows.length.toLocaleString()} timed cues${tracks[1] ? ` · ${tracks[1].cues.length.toLocaleString()} second-track cues` : ''}${panelResult?.ok ? ' · browser ready' : ''}.`;
    show(panelResult?.ok
      ? 'Your subtitles are ready. Select a word to open Migaku.'
      : `Subtitle browser failed: ${panelResult?.reason || 'page injection returned no status.'}`,
    panelResult?.ok ? 'success' : 'error');
  } catch (error) { show(error.message || 'Could not load the selected subtitles.', 'error'); }
  finally {
    $('load').disabled = false;
    $('quick-restore').disabled = false;
  }
}

async function initialize() {
  $('picker').hidden = true;
  $('media-format').hidden = true;
  try {
    [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = new URL(activeTab?.url);
    if (url.origin === 'https://web.stremio.com') {
      if (BUILD_VARIANT === 'native') {
        void startDirectTabCapture().catch(() => {
          $('capture-status').textContent = 'Click Start learning to enable audio capture for this session.';
        });
      }
      if (BUILD_VARIANT === 'asbplayer') {
        try {
          const { supportsAsbCaptureMedia } = await import('./asbplayer-api.js');
          asbCaptureMediaSupported = await supportsAsbCaptureMedia({
            extensionId: $('asb-id').value,
            tabUrl: activeTab.url,
          });
          if (asbCaptureMediaSupported) {
            setCaptureStatus('ASBPlayer returns cue audio and images for Migaku.');
            $('destination-status').textContent = 'Stremio plays the stream · ASBPlayer handles cues and capture · Migaku handles lookup.';
          } else {
            setCaptureStatus('ASBPlayer supplies subtitles; this extension captures cue media in memory for Migaku.');
            $('destination-status').textContent = 'Stremio plays the stream · ASBPlayer supplies cues · Migaku handles lookup.';
            const started = await startDirectTabCapture();
            if (!started) setCaptureStatus('ASBPlayer supplies subtitles; click Start learning to enable in-memory cue capture for Migaku.');
          }
        } catch { asbCaptureMediaSupported = null; }
      }
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        world: 'ISOLATED',
        files: ['content-bridge.js'],
      });
      const restore = await initializeStremio();
      const existingPanel = await currentPanelStatus();
      if (existingPanel?.sameSession && existingPanel.cueCount > 0) {
        $('cues').textContent = `${existingPanel.cueCount.toLocaleString()} timed cues · browser ready`;
        show(existingPanel.hidden ? 'Saved subtitle browser is ready. Quick restore can open it.' : 'Subtitle browser is already open.');
      } else if (restore.ambiguous) {
        show('Saved subtitle choice matches duplicate tracks. Choose the intended target and secondary tracks, then load once.', 'error');
      } else await loadSelectedTracks({ requestAccess: false });
    }
    else throw new Error('Open Stremio Web and start a stream.');
  } catch (error) {
    show(error.message || 'Could not inspect this page.', 'error');
  }
}

$('target-track').addEventListener('change', () => {
  renderSecondaryTracks();
  void rememberSelectedTracks().catch(() => {});
});
$('secondary-track').addEventListener('change', () => void rememberSelectedTracks().catch(() => {}));

$('load').addEventListener('click', () => void loadSelectedTracks({ requestAccess: true }));
$('quick-restore').addEventListener('click', async () => {
  try {
    const restore = await restoreSelectedTracks();
    if (restore.ambiguous) throw new Error('Saved subtitle choice matches duplicate tracks. Choose the intended tracks, then load once.');
    if (!restore.restored) throw new Error('No saved subtitle selection for this stream.');
    const existingPanel = await currentPanelStatus();
    if (existingPanel?.sameSession && existingPanel.cueCount > 0) {
      void startDirectTabCapture().catch((error) => {
        setCaptureStatus(error.message || 'Click Start learning to enable audio capture for this session.');
      });
      const result = await openCurrentPanelAndRetryIfNeeded();
      if (!result?.opened) throw new Error('Could not reopen the saved subtitle browser.');
      show(result.retrying ? 'Subtitle browser opened; Migaku parse retry started.' : 'Saved subtitle browser opened.');
    } else await loadSelectedTracks({ requestAccess: true });
  } catch (error) {
    show(error.message || 'Could not restore the last subtitle session.', 'error');
  }
});

if (BUILD_VARIANT === 'asbplayer') {
  $('asb-settings').hidden = false;
  $('standalone-settings').hidden = true;
  $('asb-capture-status').textContent = 'ASBPlayer captures each selected sentence.';
  chrome.storage.local.get({ asbExtensionId: $('asb-id').value }).then(({ asbExtensionId }) => {
    $('asb-id').value = asbExtensionId;
  });
  $('asb-id').addEventListener('change', () => {
    const value = $('asb-id').value.trim();
    if (/^[a-p]{32}$/.test(value)) void chrome.storage.local.set({ asbExtensionId: value });
  });
} else {
  $('asb-settings').remove();
}

void initialize();
