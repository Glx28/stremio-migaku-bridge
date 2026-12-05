import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeSubtitleBase64, fetchSelectedSubtitle, fetchSelectedSubtitleTracks, inferStreamFormat, inspectStremioPlayback,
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
  const playerRoot = { querySelector: () => ({ textContent: String.fromCharCode(40, 8203, 41) + 'Example Film' }) };
  globalThis.document = {
    body: { querySelectorAll: () => [player] },
    title: 'Stremio - Freedom to Stream',
    querySelector: (selector) => selector === '[class*="player-container"]'
      ? playerRoot : { textContent: 'Continue watching' },
  };
  try {
    const result = inspectStremioPage();
    assert.equal(result.title, 'Example Film');
    assert.equal(result.mediaFormat, 'mkv');
    assert.equal(result.mediaSourceUrl, 'https://stream.example/sintel.mkv');
    assert.equal(result.mediaSourceOrigin, 'https://stream.example/*');
    assert.equal(result.selectedSubtitleId, 'fr');
    assert.deepEqual(result.subtitles.map(({ id, language }) => ({ id, language })), [{ id: 'fr', language: 'fr' }]);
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
  const text = '[Script Info]\nTitle: Example Film French\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,Bonjour';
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
    text: '1\n00:02:09,400 --> 00:02:13,800\nOù est-ce que tu vas ?',
  }), [{ start: 129400, end: 133800, text: 'Où est-ce que tu vas ?' }]);
  assert.deepEqual(parseSubtitleCues({
    extension: 'vtt',
    text: 'WEBVTT\n\n00:02:09.400 --> 00:02:13.800 align:start\nWhere are you going?',
  }), [{ start: 129400, end: 133800, text: 'Where are you going?' }]);
});

test('parses ASS dialogue and pairs only the best-overlapping secondary cue', () => {
  const target = parseSubtitleCues({ extension: 'ass', text: '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:02:09.40,0:02:13.80,Default,,0,0,0,,{\\i1}Où est-ce\\Nque tu vas ?' });
  const secondary = parseSubtitleCues({ extension: 'srt', text: '1\n00:02:10,000 --> 00:02:12,000\nWhere are you going?' });
  assert.deepEqual(target, [{ start: 129400, end: 133800, text: 'Où est-ce que tu vas ?' }]);
  assert.deepEqual(pairParsedSubtitleTracks(target, secondary), [{
    id: 'cue:129400:133800:0', start: 129400, end: 133800,
    target: 'Où est-ce que tu vas ?', secondary: 'Where are you going?',
  }]);
});

test('subtitle pairing keeps duplicate cues and first-in-order winner for equal overlaps', () => {
  const target = [
    { start: 0, end: 1000, text: 'target one' },
    { start: 0, end: 1000, text: 'duplicate target' },
    { start: 1000, end: 2000, text: 'target two' },
  ];
  const secondary = [
    { start: 0, end: 600, text: 'first best overlap' },
    { start: 0, end: 600, text: 'duplicate secondary' },
    { start: 400, end: 1000, text: 'equal overlap later start' },
    { start: 1000, end: 1500, text: 'adjacent cue match' },
  ];

  assert.deepEqual(pairParsedSubtitleTracks(target, secondary), [
    { id: 'cue:0:1000:0', start: 0, end: 1000, target: 'target one', secondary: 'first best overlap' },
    { id: 'cue:0:1000:1', start: 0, end: 1000, target: 'duplicate target', secondary: 'first best overlap' },
    { id: 'cue:1000:2000:2', start: 1000, end: 2000, target: 'target two', secondary: 'adjacent cue match' },
  ]);
});

test('subtitle pairing preserves the prior early-break behavior for unsorted secondary cues', () => {
  const target = [{ start: 0, end: 1000, text: 'target' }];
  const secondary = [
    { start: 1000, end: 1500, text: 'break cue' },
    { start: 0, end: 800, text: 'later array cue' },
  ];
  assert.equal(pairParsedSubtitleTracks(target, secondary)[0].secondary, '');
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

test('uses in-memory subtitle text without requesting host access or fetching an empty URL', async () => {
  let permissionRequests = 0;
  let fetchCalls = 0;
  const result = await fetchSelectedSubtitle({
    url: '',
    format: 'vtt',
    virtualText: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nBonjour.',
  }, { async request() { permissionRequests += 1; return true; } }, async () => {
    fetchCalls += 1;
    throw new Error('virtual subtitle must not fetch');
  });
  assert.equal(result.contentType, 'text/vtt');
  assert.equal(result.url, '');
  assert.match(result.text, /Bonjour/);
  assert.equal(permissionRequests, 0);
  assert.equal(fetchCalls, 0);
});

test('fetches target and secondary tracks concurrently while preserving their order', async () => {
  const pending = [];
  const subtitleBody = (text) => `1\n00:00:01,000 --> 00:00:02,000\n${text}`;
  const fetcher = (url) => new Promise((resolve) => pending.push({ url, resolve }));
  const permissionsApi = { async request() { return true; } };
  const selected = [
    { url: 'https://subs.example/target.srt' },
    { url: 'https://subs.example/secondary.srt' },
  ];
  const fetched = fetchSelectedSubtitleTracks(selected, permissionsApi, fetcher);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pending.length, 2);
  const response = (text) => ({ ok: true, headers: { get: () => 'text/plain' }, text: async () => text });
  pending[1].resolve(response(subtitleBody('English')));
  pending[0].resolve(response(subtitleBody('中文')));
  const result = await fetched;
  assert.deepEqual(result.map(({ text }) => text.split('\n').at(-1)), ['中文', 'English']);
});

test('rejects subtitle URLs with embedded credentials or unsupported schemes', () => {
  assert.throws(() => subtitleOriginPattern('https://user:pass@subs.example/s.vtt'), /without embedded credentials/);
  assert.throws(() => subtitleOriginPattern('file:///tmp/sub.srt'), /HTTP\(S\)/);
});
