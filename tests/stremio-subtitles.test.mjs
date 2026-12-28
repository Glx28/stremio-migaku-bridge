import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeSubtitleBase64, fetchSelectedSubtitle, inferStreamFormat, inspectStremioPlayback,
  inspectStremioPage, mediaSourceOriginPatterns, pairParsedSubtitleTracks, parseSubtitleCues, prepareSubtitleFile, subtitleOriginPattern,
} from '../extension/stremio-subtitles.js';

test('reports only stream format, without exposing its URL', () => {
  assert.equal(inferStreamFormat({ url: 'https://cdn.example/video.MP4?token=secret' }), 'mp4');
  assert.equal(inferStreamFormat({ behaviorHints: { filename: 'film.mkv' }, url: 'https://cdn.example/opaque' }), 'mkv');
  assert.equal(inferStreamFormat({ url: 'https://cdn.example/master.m3u8?token=secret' }), 'm3u8');
  assert.equal(inferStreamFormat({ url: 'https://cdn.example/opaque?token=secret' }), 'unknown');
});

test('requests Comet media redirect host permission for source-based capture', () => {
  assert.deepEqual(mediaSourceOriginPatterns('https://comet.feels.legal/media/sintel.mp4'), [
    'https://comet.feels.legal/*', 'https://*.tb-cdn.st/*',
  ]);
  assert.deepEqual(mediaSourceOriginPatterns('https://video.example/sintel.mp4'), [
    'https://video.example/*',
  ]);
});

test('reads playback time from the largest visible Stremio video without returning its URL', () => {
  const originalDocument = globalThis.document;
  globalThis.document = { querySelectorAll: () => [
    { currentTime: 12, duration: 99, paused: false, readyState: 4, getBoundingClientRect: () => ({ width: 640, height: 360 }) },
    { currentTime: 1, duration: 10, paused: true, readyState: 4, getBoundingClientRect: () => ({ width: 80, height: 45 }) },
  ] };
  try {
    const result = inspectStremioPlayback();
    assert.equal(result.currentTime, 12);
    assert.equal(result.paused, false);
    assert.equal('src' in result, false);
  } finally { globalThis.document = originalDocument; }
});

test('reads Stremio stream and tracks from DOM React props outside the root fiber', () => {
  const originalDocument = globalThis.document;
  const playerProps = {
    meta: {},
    stream: { title: '1080p | ✅ | HDRip', url: 'https://stream.example/sintel.mkv', behaviorHints: { filename: 'Sintel.mkv' } },
    subtitlesTracks: [{ id: 'fr', url: 'https://subs.example/sintel-fr.ass', label: 'French', lang: 'fr' }],
    selectedSubtitlesTrackId: 'fr',
  };
  const player = { '__reactProps$player': playerProps };
  const playerRoot = { querySelector: () => ({ textContent: String.fromCharCode(40, 8203, 41) + 'Sintel' }) };
  globalThis.document = {
    body: { querySelectorAll: () => [player] },
    title: 'Stremio - Freedom to Stream',
    querySelector: (selector) => selector === '[class*="player-container"]'
      ? playerRoot : { textContent: 'Continue watching' },
  };
  try {
    const result = inspectStremioPage();
    assert.equal(result.title, 'Sintel');
    assert.equal(result.mediaFormat, 'mkv');
    assert.equal(result.mediaSourceUrl, 'https://stream.example/sintel.mkv');
    assert.equal(result.mediaSourceOrigin, 'https://stream.example/*');
    assert.equal(result.selectedSubtitleId, 'fr');
    assert.deepEqual(result.subtitles.map(({ id, language }) => ({ id, language })), [{ id: 'fr', language: 'fr' }]);
  } finally { globalThis.document = originalDocument; }
});

test('reads Torrentio torrent streams by info hash without a direct media URL', () => {
  const originalDocument = globalThis.document;
  const player = { '__reactProps$torrentio': {
    stream: {
      infoHash: 'a'.repeat(40),
      fileIdx: 1,
      name: 'Torrentio 720p',
      behaviorHints: { filename: 'Episode.S01E02.mkv' },
    },
    subtitlesTracks: [{ id: 'ja', url: 'https://subs.example/episode-ja.ass', label: 'Japanese', lang: 'ja' }],
    selectedSubtitlesTrackId: 'ja',
  } };
  globalThis.document = {
    body: { querySelectorAll: () => [player] },
    title: 'Stremio - Freedom to Stream',
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  try {
    const result = inspectStremioPage();
    assert.equal(result.title, 'Torrentio 720p');
    assert.equal(result.mediaFormat, 'mkv');
    assert.equal(result.mediaSourceUrl, '');
    assert.equal(result.mediaSourceOrigin, '');
    assert.equal(result.selectedSubtitleId, 'ja');
    assert.deepEqual(result.subtitles.map(({ id, language }) => ({ id, language })), [{ id: 'ja', language: 'ja' }]);
  } finally { globalThis.document = originalDocument; }
});

test('prefers live subtitle props over an earlier stale empty player prop', () => {
  const originalDocument = globalThis.document;
  const stale = {
    stream: { title: 'Episode', url: 'https://stream.example/video.mp4' },
    subtitlesTracks: [],
    extraSubtitlesTracks: [],
  };
  const live = {
    stream: stale.stream,
    subtitlesTracks: [{ id: 'zh', url: 'https://subs.example/zh.ass', label: 'Chinese', lang: 'zh' }],
    extraSubtitlesTracks: [{ id: 'en', url: 'https://subs.example/en.srt', label: 'English', lang: 'en' }],
    selectedSubtitlesTrackId: 'zh',
  };
  const nodes = [{ '__reactProps$stale': stale }, { '__reactProps$live': live }];
  globalThis.document = {
    body: { querySelectorAll: () => nodes },
    title: 'Stremio - Freedom to Stream',
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  try {
    const result = inspectStremioPage();
    assert.equal(result.selectedSubtitleId, 'zh');
    assert.deepEqual(result.subtitles.map(({ id, language }) => ({ id, language })), [
      { id: 'en', language: 'en' }, { id: 'zh', language: 'zh' },
    ]);
  } finally { globalThis.document = originalDocument; }
});

test('prepares a selected SRT track without writing a file', () => {
  const text = '1\n00:00:01,000 --> 00:00:02,000\nScales!';
  const file = prepareSubtitleFile({ text, url: 'https://subtitles.example/sintel.srt', language: 'en' });
  assert.equal(file.name, 'stremio-en.srt');
  assert.equal(file.extension, 'srt');
  assert.equal(file.cueCount, 1);
  assert.equal(atob(encodeSubtitleBase64(file.text)), text);
});

test('detects WebVTT by contents when the subtitle URL has no extension', () => {
  const file = prepareSubtitleFile({
    text: 'WEBVTT\n\n00:01.000 --> 00:02.000\nこんにちは',
    url: 'https://subtitles.example/subtitle?id=2',
    contentType: 'text/vtt',
    language: 'ja',
  });
  assert.equal(file.name, 'stremio-ja.vtt');
  assert.equal(file.cueCount, 1);
});

test('detects timed ASS subtitles and keeps their format', () => {
  const text = '[Script Info]\nTitle: Sintel French\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,Bonjour';
  const file = prepareSubtitleFile({ text, url: 'https://subtitles.example/sintel.ass', language: 'fr' });
  assert.equal(file.name, 'stremio-fr.ass');
  assert.equal(file.extension, 'ass');
  assert.equal(file.cueCount, 1);
});

test('detects SSA by content when the subtitle URL has no extension', () => {
  const text = '[Events]\nFormat: Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0:00:02.00,0:00:03.00,Default,,0,0,0,,Bonjour';
  const file = prepareSubtitleFile({ text, url: 'https://subtitles.example/subtitle?id=fr', language: 'fr' });
  assert.equal(file.extension, 'ass');
  assert.equal(file.cueCount, 1);
});

test('parses SRT and WebVTT timing directly', () => {
  assert.deepEqual(parseSubtitleCues({
    extension: 'srt',
    text: '1\n00:02:09,400 --> 00:02:13,800\nQu\'est-ce qui t\'amène\nsur la terre des gardiens ?',
  }), [{ start: 129400, end: 133800, text: "Qu'est-ce qui t'amène sur la terre des gardiens ?" }]);
  assert.deepEqual(parseSubtitleCues({
    extension: 'vtt',
    text: 'WEBVTT\n\n00:02:09.400 --> 00:02:13.800 align:start\nWhat <i>brings</i> you here?',
  }), [{ start: 129400, end: 133800, text: 'What brings you here?' }]);
});

test('parses ASS dialogue and pairs only the best-overlapping secondary cue', () => {
  const target = parseSubtitleCues({ extension: 'ass', text: '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:02:09.40,0:02:13.80,Default,,0,0,0,,{\\i1}Qu\'est-ce\\Nqui t\'amène ?' });
  const secondary = parseSubtitleCues({ extension: 'srt', text: '1\n00:02:10,000 --> 00:02:12,000\nWhat brings you?' });
  assert.deepEqual(target, [{ start: 129400, end: 133800, text: "Qu'est-ce qui t'amène ?" }]);
  assert.deepEqual(pairParsedSubtitleTracks(target, secondary), [{
    id: 'cue:129400:133800:0', start: 129400, end: 133800,
    target: "Qu'est-ce qui t'amène ?", secondary: 'What brings you?',
  }]);
});

test('rejects a subtitle response without timed cues', () => {
  assert.throws(() => prepareSubtitleFile({ text: '<html>not a subtitle</html>', url: 'https://subtitles.example/s' }), /timed SRT, WebVTT, or ASS\/SSA/);
});

test('requests only the selected subtitle host and fetches without cookies', async () => {
  const permissions = [];
  let requestOptions;
  const permissionsApi = { async request(value) { permissions.push(value); return true; } };
  const fetcher = async (_url, options) => {
    requestOptions = options;
    return { ok: true, headers: { get: () => 'text/plain' }, text: async () => '1\n00:00:01,000 --> 00:00:02,000\nScales!' };
  };
  const result = await fetchSelectedSubtitle({ url: 'https://subs.example/sub.vtt?token=x' }, permissionsApi, fetcher);
  assert.deepEqual(permissions, [{ origins: ['https://subs.example/*'] }]);
  assert.equal(requestOptions.credentials, 'omit');
  assert.equal(requestOptions.redirect, 'error');
  assert.match(result.text, /Scales!/);
});

test('rejects subtitle URLs with embedded credentials or unsupported schemes', () => {
  assert.throws(() => subtitleOriginPattern('https://user:pass@subs.example/s.vtt'), /without embedded credentials/);
  assert.throws(() => subtitleOriginPattern('file:///tmp/sub.srt'), /HTTP\(S\)/);
});
