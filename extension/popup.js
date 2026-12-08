import { mountCuePanel } from './cue-panel.js';
import { inspectCuePanel, mainFrameInjectionResult, mountAndVerifyCuePanel } from './page-panel-mount.js';
import { isSupportedVideoPage, selectCaptureMode } from './capture-state.js';
import {
  encodeSubtitleBase64, fetchSelectedSubtitle, inspectStremioPage, parseSubtitleCues, pairParsedSubtitleTracks, prepareSubtitleFile,
  mediaSourceOriginPatterns, subtitleOriginPattern,
} from './stremio-subtitles.js';
import {
  inferSubtitleLanguages, migakuLanguageCode, pinnedSubtitleIndices, subtitleLanguageKey, subtitleLanguageLabel,
} from './subtitle-languages.js';
import { applyTheme, TOKENS } from './theme.js';
import { resolveTrackPreference, trackPreference } from './subtitle-track-preferences.js';
import { cueAudioWindow } from './cue-audio-window.js';
import { readExposedTextTracks, serializeTextTrackCuesToVtt } from './crunchyroll-captions.js';
import {
  downloadSubtitleCandidate, makeUploadedSubtitleTrack, readUploadedSubtitleFile, subtitleCandidatePermissionOrigin,
  searchJimakuSubtitles, searchSubdlSubtitles,
} from './subtitle-providers.js';

const $ = (id) => document.getElementById(id);
let activeTab;
let stremioState;
let subtitles = [];
let selectedLanguages = new Set();
let pinnedLanguages = [];
let languagesInitialized = false;
let runtimeKind = 'stremio';
let providerCandidates = [];
let savedProviderKeys = { jimaku: '', subdl: '' };

applyTheme(document.documentElement);

function show(message, kind = '') {
  $('status').textContent = message;
  $('status').className = kind;
  $('session-state').dataset.state = kind === 'error' ? 'error' : kind === 'success' ? 'ready' : '';
  $('session-state').setAttribute('aria-label', kind === 'error' ? 'Connection needs attention'
    : kind === 'success' ? 'Ready' : 'Working');
}

function setCaptureStatus(message) {
  $('capture-status').textContent = message;
}

async function evaluateInStremio(func, args = [], world = 'MAIN') {
  const results = await chrome.scripting.executeScript({
    // Status inspection is read-only, so inspect every frame and select frame
    // 0 from Chrome's results. Mounts and other page mutations stay top-frame-only.
    target: func === inspectCuePanel
      ? { tabId: activeTab.id }
      : { tabId: activeTab.id, frameIds: [0] },
    world, func, args,
  });
  return mainFrameInjectionResult(results);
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
    const retry = panel.querySelector('.smb-parser-alert:not([hidden]) button');
    retry?.click();
    return { opened: !panel.hidden, retrying: Boolean(retry) };
  });
}

function shortTrackLabel(track) {
  const language = subtitleLanguageLabel(track);
  const parts = String(track.label || '').split(' · ').map((part) => part.trim()).filter(Boolean);
  const provider = track.provider || parts.find((part) => !/^\[?(?:SRT|VTT|ASS|SSA)\]?$/i.test(part)
    && !/\.(?:srt|vtt|ass|ssa)(?:\b|$)/i.test(part)
    && part.toLowerCase() !== language.toLowerCase());
  const format = (() => {
    const match = `${track.url} ${track.label}`.match(/\b(srt|vtt|ass|ssa)\b/i);
    return match?.[1]?.toUpperCase() || '';
  })();
  return [language, typeof provider === 'string' ? provider.slice(0, 24) : '', format].filter(Boolean).join(' · ');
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
  if (!activeTab?.id || !isSupportedVideoPage(activeTab.url || '')) {
    throw new Error('Open a supported video stream before starting learning.');
  }
  const tabCaptureAvailable = typeof chrome.tabCapture?.getMediaStreamId === 'function'
    && typeof chrome.offscreen?.createDocument === 'function';
  if (!tabCaptureAvailable && !chrome.offscreen?.createDocument) {
    throw new Error('This browser cannot capture audio for the selected stream.');
  }
  const status = await chrome.runtime.sendMessage({ type: 'tab-audio-capture-status', tabId: activeTab.id });
  if (status?.running && (status.mode !== 'media-source' || !tabCaptureAvailable)) {
    setCaptureStatus('Video cue capture is ready for this session.');
    return true;
  }
  const mode = selectCaptureMode({ tabCaptureAvailable, nativeBuild: true });
  if (!mode) throw new Error('This browser cannot capture audio for the selected stream.');
  let streamId = '';
  if (mode === 'tab') streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: activeTab.id });
  const response = await chrome.runtime.sendMessage({
    type: 'start-tab-audio-capture', tabId: activeTab.id, mode, streamId,
  });
  if (!response?.ok) throw new Error(response?.error || 'Could not start video audio capture.');
  setCaptureStatus('Video cue capture is ready for this session.');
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
  updateProviderAssignmentButtons();
}

function renderSecondaryTracks(previous = $('secondary-track').value) {
  const secondary = $('secondary-track');
  secondary.replaceChildren(new Option('None', ''));
  const targetIndex = $('target-track').value;
  for (const { track, index } of filteredIndexes()) {
    if (String(index) !== targetIndex) addOption(secondary, index, track);
  }
  if ([...secondary.options].some((option) => option.value === previous)) secondary.value = previous;
  updateProviderAssignmentButtons();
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
  const origins = new Set(selected.flatMap((track) => track.providerCandidate
    ? [subtitleCandidatePermissionOrigin(track.providerCandidate)]
    : track.url ? [subtitleOriginPattern(track.url)] : []));
  if (includeMediaSource) {
    if (!stremioState.mediaSourceOrigin) {
      throw new Error('This stream does not expose a direct media URL for browser-based cue capture.');
    }
    for (const origin of mediaSourceOriginPatterns(stremioState.mediaSourceUrl)) origins.add(origin);
  }
  const requestedOrigins = [...origins];
  if (!requestedOrigins.length && !additionalPermissions.length) {
    return { request: ({ origins: requested }) => chrome.permissions.contains({ origins: requested }) };
  }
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
    const fetched = typeof track.virtualText === 'string'
      ? { text: track.virtualText, url: '', contentType: '', language: track.language }
      : await fetchSelectedSubtitle(track, permissionApi);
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

async function initializeCrunchyroll() {
  runtimeKind = 'crunchyroll';
  show('Reading available Crunchyroll subtitle tracks…');
  const state = await evaluateInStremio(readExposedTextTracks);
  if (!state) throw new Error('Crunchyroll returned no player information.');
  stremioState = {
    title: state.searchTitle || state.title || 'Crunchyroll video',
    mediaSourceUrl: '',
    mediaSourceOrigin: '',
    searchSeason: state.searchSeason,
    searchEpisode: state.searchEpisode,
  };
  $('title').textContent = stremioState.title;
  $('provider-tools').hidden = false;
  $('quick-restore').hidden = true;
  $('provider-title').value = stremioState.title;
  $('picker').hidden = false;
  $('media-format').hidden = true;
  subtitles = (Array.isArray(state.tracks) ? state.tracks : [])
    .filter((track) => Array.isArray(track.cues) && track.cues.length)
    .map((track, index) => ({
      ...track,
      id: `crunchyroll:${track.id || index}`,
      provider: 'Crunchyroll',
      format: 'vtt',
      virtualText: serializeTextTrackCuesToVtt(track.cues),
      url: '',
    }));
  $('track-count').textContent = subtitles.length ? `${subtitles.length} track${subtitles.length === 1 ? '' : 's'}` : 'No exposed tracks';
  selectedLanguages = new Set(inferSubtitleLanguages(subtitles, []).map((group) => group.key));
  languagesInitialized = true;
  renderLanguages();
  renderTracks();
  $('target-track').value = subtitles.length ? '0' : '';
  renderSecondaryTracks();
  void chrome.storage.local.get({ subtitleProviderKeys: {} }).then(({ subtitleProviderKeys }) => {
    savedProviderKeys = {
      jimaku: String(subtitleProviderKeys?.jimaku || ''),
      subdl: String(subtitleProviderKeys?.subdl || ''),
    };
    $('jimaku-key').value = savedProviderKeys.jimaku;
    $('subdl-key').value = savedProviderKeys.subdl;
    updateProviderLabel();
  }).catch(() => {});
  show(subtitles.length
    ? `${subtitles.length} Crunchyroll subtitle tracks available.`
    : `${state.reason || 'No browser subtitle tracks are exposed.'} Search Jimaku/SubDL or upload a subtitle.`);
}

function updateProviderLabel() {
  for (const provider of ['jimaku', 'subdl']) {
    const input = $(`${provider}-key`);
    const field = $(`${provider}-key-field`);
    const status = $(`${provider}-key-status`);
    const value = input.value.trim();
    const present = Boolean(value);
    field.dataset.state = present ? 'present' : 'missing';
    input.setAttribute('aria-invalid', String(!present));
    input.dataset.state = field.dataset.state;
    status.textContent = !present ? 'Missing' : value === savedProviderKeys[provider] ? 'Saved' : 'Not saved';
  }
  const provider = $('provider-name').value;
  const value = $(`${provider}-key`).value.trim();
  const configured = Boolean(value);
  $('provider-search').textContent = configured ? 'Search' : 'Add API key';
  $('provider-search').dataset.state = configured ? 'ready' : 'missing';
  const keyAction = $('provider-key-action');
  const saved = configured && value === savedProviderKeys[provider];
  keyAction.dataset.state = !configured ? 'missing' : saved ? 'present' : 'unsaved';
  keyAction.textContent = !configured ? `Add ${provider === 'jimaku' ? 'Jimaku' : 'SubDL'} API key`
    : saved ? `${provider === 'jimaku' ? 'Jimaku' : 'SubDL'} API key saved`
      : `Save ${provider === 'jimaku' ? 'Jimaku' : 'SubDL'} API key`;
}

function updateProviderAssignmentButtons() {
  for (const [role, selectId] of [['target', 'target-track'], ['secondary', 'secondary-track']]) {
    const button = $(`assign-provider-${role}`);
    const selectedValue = $(selectId).value;
    const index = selectedValue === '' ? -1 : Number(selectedValue);
    const track = Number.isInteger(index) ? subtitles[index] : null;
    const assigned = Boolean(track && ['Jimaku', 'SubDL', 'Uploaded'].includes(track.provider));
    button.dataset.assigned = String(assigned);
    button.setAttribute('aria-pressed', String(assigned));
    button.textContent = assigned ? `Assigned ${role === 'target' ? 'target' : 'second'}`
      : role === 'target' ? 'Assign target' : 'Assign second';
  }
}

function addVirtualTrack(track) {
  const existing = subtitles.findIndex((item) => item.id === track.id);
  const index = existing >= 0 ? existing : subtitles.push(track) - 1;
  if (existing >= 0) subtitles[index] = track;
  selectedLanguages.add(subtitleLanguageKey(track));
  renderLanguages();
  renderTracks();
  return index;
}

async function assignProviderCandidate(role) {
  const index = Number($('provider-results').value);
  const candidate = providerCandidates[index];
  if (!candidate) throw new Error('Choose a subtitle result first.');
  const track = {
    id: `pending:${candidate.id}`,
    provider: candidate.provider,
    name: candidate.name,
    label: `${candidate.language} · ${candidate.provider} · ${candidate.extension.toUpperCase()}`,
    language: candidate.language,
    format: candidate.extension,
    providerCandidate: candidate,
    downloadPending: true,
    url: '',
  };
  const trackIndex = addVirtualTrack(track);
  if (role === 'target') {
    $('target-track').value = String(trackIndex);
    renderSecondaryTracks();
  } else {
    renderSecondaryTracks();
    $('secondary-track').value = String(trackIndex);
  }
  updateProviderAssignmentButtons();
  $('provider-status').textContent = `${candidate.provider} subtitle assigned as ${role === 'target' ? 'learning' : 'second'} subtitles. Click Start learning to download and load it.`;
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
    let selected = selectedIndexesNow.map((index) => subtitles[index]);
    const sourceCaptureRequired = typeof chrome.tabCapture?.getMediaStreamId !== 'function'
      || typeof chrome.offscreen?.createDocument !== 'function';
    const allowSilentTabFallback = Boolean(stremioState.mediaSourceOrigin);
    const origins = new Set(selected.filter((track) => track.url).map((track) => subtitleOriginPattern(track.url)));
    if (sourceCaptureRequired) {
      if (!stremioState.mediaSourceOrigin) {
        throw new Error('This stream does not expose a direct media URL for browser-based cue capture.');
      }
      for (const origin of mediaSourceOriginPatterns(stremioState.mediaSourceUrl)) origins.add(origin);
    }
    let permissionApi;
    if (requestAccess) {
      permissionApi = await requestSelectedAccess(
        [], sourceCaptureRequired || allowSilentTabFallback,
      );
      const started = await startDirectTabCapture();
      if (!started) throw new Error('Allow in-memory video audio capture to include sentence media in Migaku.');
      selected = await Promise.all(selected.map(async (track, position) => {
        if (!track.providerCandidate) return track;
        $('provider-status').textContent = `Downloading ${track.providerCandidate.name}…`;
        const downloaded = await downloadSubtitleCandidate(track.providerCandidate);
        const hydrated = {
          ...track,
          name: downloaded.name,
          label: `${downloaded.language} · ${downloaded.provider} · ${downloaded.format.toUpperCase()}`,
          language: downloaded.language,
          format: downloaded.format,
          virtualText: downloaded.text,
          downloadPending: false,
          providerCandidate: null,
        };
        subtitles[selectedIndexesNow[position]] = hydrated;
        return hydrated;
      }));
    } else {
      const hasAccess = await chrome.permissions.contains({ origins: [...origins] });
      if (!hasAccess) {
        show('Select subtitles, then load once to allow their sources. Next time, opening this extension loads them automatically.');
        return;
      }
      permissionApi = { request: ({ origins: requested }) => chrome.permissions.contains({ origins: requested }) };
    }
    if (runtimeKind === 'stremio') await rememberSelectedTracks();
    const tracks = await prepareSelectedTracks(permissionApi, selectedIndexesNow);
    if (!tracks[0]?.cues.length) throw new Error('The selected learning subtitle has no readable timed cues.');
    const rows = pairParsedSubtitleTracks(tracks[0].cues, tracks[1]?.cues || []).map((row) => {
      try { return { ...row, audioWindow: cueAudioWindow(row.start, row.end) }; }
      catch { return { ...row, audioWindow: { startMs: row.start, endMs: row.end } }; }
    });
    let panelResult;
    await evaluateInStremio(cleanupCuePanel);
    await evaluateInStremio(cleanupCuePanel, [], 'ISOLATED');
    panelResult = await mountAndVerifyCuePanel({ evaluate: evaluateInStremio, mount: mountCuePanel, config: {
      title: stremioState.title,
      platform: runtimeKind,
      autoOpen: true,
      removeBracketedSubtitleText: (await chrome.storage.local.get({ removeBracketedSubtitleText: true })).removeBracketedSubtitleText !== false,
      mediaSourceUrl: stremioState.mediaSourceUrl || '',
      rows,
      targetLabel: shortTrackLabel(selected[0]),
      targetLanguageLabel: subtitleLanguageLabel(selected[0]),
      secondaryLabel: selected[1] ? shortTrackLabel(selected[1]) : '',
      secondaryLanguageLabel: selected[1] ? subtitleLanguageLabel(selected[1]) : '',
      targetLanguage: migakuLanguageCode(selected[0]),
      secondaryLanguage: selected[1] ? migakuLanguageCode(selected[1]) : '',
      theme: TOKENS,
    } });
    $('cues').textContent = `${rows.length.toLocaleString()} timed cues${tracks[1] ? ` · ${tracks[1].cues.length.toLocaleString()} second-track cues` : ''}${panelResult?.ok ? ' · browser ready' : ''}.`;
    show(panelResult?.ok
      ? 'Your subtitles are ready. Select a word to open Migaku.'
      : `Subtitle browser failed: ${panelResult?.reason || 'Bridge could not confirm the subtitle browser in Stremio. Refresh the video tab and load the selected subtitles again.'}`,
    panelResult?.ok ? 'success' : 'error');
  } catch (error) { show(error.message || 'Could not load the selected subtitles.', 'error'); }
  finally {
    $('load').disabled = false;
    $('quick-restore').disabled = false;
  }
}

async function initialize() {
  $('picker').hidden = true;
  $('provider-tools').hidden = true;
  $('media-format').hidden = true;
  try {
    [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = new URL(activeTab?.url);
    if (url.origin === 'https://web.stremio.com') {
      runtimeKind = 'stremio';
      void startDirectTabCapture().catch(() => {
        $('capture-status').textContent = 'Click Start learning to enable audio capture for this session.';
      });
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
    } else if (url.hostname === 'www.crunchyroll.com' || url.hostname === 'crunchyroll.com') {
      await initializeCrunchyroll();
    } else throw new Error('Open a Stremio Web stream or Crunchyroll video.');
  } catch (error) {
    show(error.message || 'Could not inspect this page.', 'error');
  }
}

async function searchProviderSubtitles() {
  const provider = $('provider-name').value;
  const apiKey = provider === 'jimaku' ? $('jimaku-key').value.trim() : $('subdl-key').value.trim();
  if (!apiKey) {
    $('provider-status').textContent = `${provider === 'jimaku' ? 'Jimaku' : 'SubDL'} API not configured. Add its key under Provider API keys.`;
    updateProviderLabel();
    $(`${provider}-key`).focus();
    return;
  }
  const permissionOrigin = provider === 'jimaku' ? 'https://jimaku.cc/*' : 'https://api.subdl.com/*';
  if (!await chrome.permissions.request({ origins: [permissionOrigin] })) {
    throw new Error(`Allow access to ${provider === 'jimaku' ? 'Jimaku' : 'SubDL'} to search subtitles.`);
  }
  $('provider-search').disabled = true;
  $('provider-status').textContent = `Searching ${provider === 'jimaku' ? 'Jimaku' : 'SubDL'}…`;
  try {
    const query = $('provider-title').value.trim();
    const options = { query, apiKey, season: stremioState.searchSeason, episode: stremioState.searchEpisode };
    providerCandidates = provider === 'jimaku'
      ? await searchJimakuSubtitles(options)
      : await searchSubdlSubtitles({ ...options, type: stremioState.searchEpisode ? 'tv' : '' });
    const results = $('provider-results');
    results.replaceChildren();
    providerCandidates.forEach((candidate, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${candidate.language} · ${candidate.name}${candidate.release ? ` · ${candidate.release}` : ''}`;
      results.append(option);
    });
    $('provider-status').textContent = providerCandidates.length
      ? `${providerCandidates.length} subtitle results. Choose one, then assign it as target or second subtitles.`
      : `No ${provider === 'jimaku' ? 'Jimaku' : 'SubDL'} subtitles matched this title.`;
  } finally {
    $('provider-search').disabled = false;
  }
}

async function uploadSelectedSubtitle(role) {
  const file = $('subtitle-upload').files?.[0];
  if (!file) throw new Error('Choose an SRT, VTT, ASS, or SSA subtitle file first.');
  const text = await readUploadedSubtitleFile(file);
  const track = makeUploadedSubtitleTrack(file, text, $('upload-language').value);
  const trackIndex = addVirtualTrack({ ...track, provider: 'Uploaded', format: file.name.split('.').pop().toLowerCase() });
  if (role === 'target') {
    $('target-track').value = String(trackIndex);
    renderSecondaryTracks();
  } else {
    renderSecondaryTracks();
    $('secondary-track').value = String(trackIndex);
  }
  updateProviderAssignmentButtons();
  $('provider-status').textContent = `Uploaded subtitle assigned as ${role === 'target' ? 'learning' : 'second'} subtitles.`;
  $('subtitle-upload').value = '';
}

$('target-track').addEventListener('change', () => {
  renderSecondaryTracks();
  updateProviderAssignmentButtons();
  void rememberSelectedTracks().catch(() => {});
});
$('secondary-track').addEventListener('change', () => {
  updateProviderAssignmentButtons();
  void rememberSelectedTracks().catch(() => {});
});

for (const inputId of ['jimaku-key', 'subdl-key']) {
  $(inputId).addEventListener('input', updateProviderLabel);
}
$('provider-name').addEventListener('change', updateProviderLabel);
$('provider-key-action').addEventListener('click', () => {
  const provider = $('provider-name').value;
  $(`${provider}-key`).focus();
  $('provider-status').textContent = `Enter the ${provider === 'jimaku' ? 'Jimaku' : 'SubDL'} API key below, then save it in this browser profile.`;
});
$('save-provider-keys').addEventListener('click', async () => {
  const existing = await chrome.storage.local.get({ subtitleProviderKeys: {} });
  await chrome.storage.local.set({ subtitleProviderKeys: {
    ...existing.subtitleProviderKeys,
    jimaku: $('jimaku-key').value.trim(),
    subdl: $('subdl-key').value.trim(),
  } });
  savedProviderKeys = {
    jimaku: $('jimaku-key').value.trim(),
    subdl: $('subdl-key').value.trim(),
  };
  $('provider-status').textContent = 'Provider keys saved in this browser profile only.';
  updateProviderLabel();
});
$('provider-search').addEventListener('click', () => void searchProviderSubtitles().catch((error) => {
  $('provider-status').textContent = error.message || 'Subtitle search failed.';
}));
$('assign-provider-target').addEventListener('click', () => void assignProviderCandidate('target').catch((error) => {
  $('provider-status').textContent = error.message || 'Could not assign this subtitle.';
}));
$('assign-provider-secondary').addEventListener('click', () => void assignProviderCandidate('secondary').catch((error) => {
  $('provider-status').textContent = error.message || 'Could not assign this subtitle.';
}));
$('subtitle-upload').addEventListener('change', () => void uploadSelectedSubtitle($('upload-role').value).catch((error) => {
  $('provider-status').textContent = error.message || 'Could not read this subtitle file.';
}));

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

void initialize();
