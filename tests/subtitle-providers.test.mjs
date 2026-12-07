import test from 'node:test';
import assert from 'node:assert/strict';
import {
  downloadSubtitleCandidate,
  makeUploadedSubtitleTrack,
  readUploadedSubtitleFile,
  searchJimakuSubtitles,
  searchSubdlSubtitles,
  subtitleCandidatePermissionOrigin,
} from '../extension/subtitle-providers.js';

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

test('Jimaku search sends documented auth/client headers and maps episode files safely', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url: new URL(url), options });
    if (calls.length === 1) return jsonResponse([{ id: 42, english_name: 'Kusuriya no Hitorigoto' }]);
    return jsonResponse([
      { name: 'S01E03.ass', url: '/entries/42/files/900', format: 'ass' },
      { name: 'archive.zip', url: 'https://jimaku.cc/files/archive.zip' },
      { name: 'evil.srt', url: 'https://attacker.example/evil.srt' },
    ]);
  };

  const results = await searchJimakuSubtitles({
    query: ' Kusuriya   no Hitorigoto ', apiKey: 'test-jimaku-key', season: 1, episode: 3, fetcher,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.pathname, '/api/entries/search');
  assert.equal(calls[0].url.searchParams.get('query'), 'Kusuriya no Hitorigoto');
  assert.equal(calls[0].url.searchParams.get('anime'), 'true');
  assert.equal(calls[0].options.headers.Authorization, 'test-jimaku-key');
  assert.equal(calls[0].options.headers['X-Client-Id'], 'stremio-migaku-bridge');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[1].url.pathname, '/api/entries/42/files');
  assert.equal(calls[1].url.searchParams.get('season'), '1');
  assert.equal(calls[1].url.searchParams.get('episode'), '3');
  assert.deepEqual(results.map(({ extension, language, name, title }) => ({ extension, language, name, title })), [
    { extension: 'ass', language: 'ja', name: 'S01E03.ass', title: 'Kusuriya no Hitorigoto' },
  ]);
  assert.equal(results[0].url, 'https://jimaku.cc/entries/42/files/900');
});

test('Jimaku rejects missing query or key and reports rate limits clearly', async () => {
  await assert.rejects(searchJimakuSubtitles({ query: '', apiKey: 'key' }), /Enter a title/);
  await assert.rejects(searchJimakuSubtitles({ query: 'title', apiKey: '' }), /Add a Jimaku API key/);
  await assert.rejects(searchJimakuSubtitles({
    query: 'title', apiKey: 'fake', fetcher: async () => jsonResponse({}, 429),
  }), /Jimaku rate limit reached/);
});

test('SubDL v2 search sends bearer auth and maps unpacked subtitle files', async () => {
  let call;
  const results = await searchSubdlSubtitles({
    query: 'The Apothecary Diaries', apiKey: 'test-subdl-key', languages: 'Japanese,French',
    type: 'tv', season: 1, episode: 3,
    fetcher: async (url, options) => {
      call = { url: new URL(url), options };
      return jsonResponse({
        results: [{ name: 'Kusuriya no Hitorigoto' }],
        subtitles: [{ language: 'Japanese', unpack_files: [
          { name: 'S01E03.ass', url: 'https://dl.subdl.com/subtitle/123', format: 'ass', release_name: 'BD', season: 1, episode: 3 },
          { name: 'notes.txt', url: 'https://dl.subdl.com/subtitle/notes' },
        ] }],
      });
    },
  });

  assert.equal(call.url.pathname, '/api/v2/subtitles/search');
  assert.equal(call.url.searchParams.get('film_name'), 'The Apothecary Diaries');
  assert.equal(call.url.searchParams.get('unpack'), '1');
  assert.equal(call.url.searchParams.get('languages'), 'Japanese,French');
  assert.equal(call.url.searchParams.get('type'), 'tv');
  assert.equal(call.url.searchParams.get('season'), '1');
  assert.equal(call.url.searchParams.get('episode'), '3');
  assert.equal(call.options.headers.Authorization, 'Bearer test-subdl-key');
  assert.equal(call.options.credentials, 'omit');
  assert.equal(results.length, 1);
  assert.equal(results[0].provider, 'SubDL');
  assert.equal(results[0].language, 'Japanese');
  assert.equal(results[0].title, 'Kusuriya no Hitorigoto');
  assert.equal(results[0].release, 'BD');
});

test('SubDL excludes wrong or unidentified episode files when a specific episode is requested', async () => {
  const results = await searchSubdlSubtitles({
    query: 'The Apothecary Diaries', apiKey: 'test-subdl-key', type: 'tv', season: 2, episode: 9,
    fetcher: async () => jsonResponse({
      subtitles: [{ language: 'English', season: 2, unpack_files: [
        { name: 'The.Apothercary.Diaries.S02E01.English.srt', url: 'https://dl.subdl.com/subtitle/wrong-episode', format: 'srt', season: 2, episode: 1 },
        { name: 'The.Apothercary.Diaries.S02E09.English.srt', url: 'https://dl.subdl.com/subtitle/right-episode', format: 'srt', season: 2, episode: 9 },
        { name: 'episode-unknown.srt', url: 'https://dl.subdl.com/subtitle/unverified', format: 'srt' },
      ] }],
    }),
  });

  assert.deepEqual(results.map(({ name, url }) => ({ name, url })), [{
    name: 'The.Apothercary.Diaries.S02E09.English.srt',
    url: 'https://dl.subdl.com/subtitle/right-episode',
  }]);
});

test('SubDL does not send unsupported type values and reports provider errors', async () => {
  let url;
  await searchSubdlSubtitles({
    query: 'title', apiKey: 'fake', type: 'episode',
    fetcher: async (value) => { url = new URL(value); return jsonResponse({ subtitles: [] }); },
  });
  assert.equal(url.searchParams.has('type'), false);
  await assert.rejects(searchSubdlSubtitles({ query: 'title', apiKey: 'fake', fetcher: async () => jsonResponse({}, 403) }), /SubDL rejected the API key/);
});

test('downloads only supported provider hosts and omits cookies', async () => {
  let call;
  const candidate = {
    provider: 'Jimaku', url: 'https://jimaku.cc/subtitles/a.srt', extension: 'srt',
    name: 'episode.srt', language: 'ja',
  };
  const result = await downloadSubtitleCandidate(candidate, async (url, options) => {
    call = { url, options };
    return {
      ok: true,
      status: 200,
      headers: { get: () => '5' },
      arrayBuffer: async () => new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\n猫\n').buffer,
    };
  });
  assert.equal(result.text.includes('猫'), true);
  assert.equal(call.options.credentials, 'omit');
  assert.equal(call.options.redirect, 'error');
  assert.equal(call.options.cache, 'no-store');
  await assert.rejects(downloadSubtitleCandidate({ ...candidate, url: 'https://jimaku.cc.evil.example/a.srt' }), /host is not allowed/);
  await assert.rejects(downloadSubtitleCandidate({ ...candidate, url: 'https://user:pass@jimaku.cc/a.srt' }), /host is not allowed/);
  await assert.rejects(downloadSubtitleCandidate({ ...candidate, provider: 'Unknown' }), /host is not allowed/);
  await assert.rejects(downloadSubtitleCandidate({ ...candidate, extension: 'zip' }), /invalid or unsupported/);
});

test('requests only the validated provider download origin at learning start', () => {
  assert.equal(subtitleCandidatePermissionOrigin({
    provider: 'Jimaku', url: 'https://jimaku.cc/entries/42/files/900',
  }), 'https://jimaku.cc/*');
  assert.equal(subtitleCandidatePermissionOrigin({
    provider: 'SubDL', url: 'https://dl.subdl.com/subtitle/123',
  }), 'https://dl.subdl.com/*');
  assert.throws(() => subtitleCandidatePermissionOrigin({
    provider: 'SubDL', url: 'https://attacker.example/file.srt',
  }), /URL is not allowed/);
  assert.throws(() => subtitleCandidatePermissionOrigin({
    provider: 'Unknown', url: 'https://dl.subdl.com/subtitle/123',
  }), /URL is not allowed/);
});

test('rejects over-size downloads and uploaded files; accepts supported upload formats', async () => {
  await assert.rejects(downloadSubtitleCandidate({ provider: 'SubDL', url: 'https://dl.subdl.com/a.srt', extension: 'srt' }, async () => ({
    ok: true, status: 200, headers: { get: () => '8000001' }, arrayBuffer: async () => new ArrayBuffer(0),
  })), /larger than 8 MB/);
  assert.throws(() => makeUploadedSubtitleTrack({ name: 'captions.zip' }, 'payload'), /Upload an SRT/);
  const uploaded = makeUploadedSubtitleTrack({ name: 'captions.ass' }, '[Script Info]', 'fr');
  assert.match(uploaded.id, /^upload:/);
  assert.equal(uploaded.format, 'ass');
  assert.equal(uploaded.language, 'fr');
  assert.equal(uploaded.virtualText, '[Script Info]');
});

test('uploaded subtitle text handles UTF-8 and UTF-16 while rejecting empty content', async () => {
  const utf8 = new TextEncoder().encode('こんにちは');
  assert.equal(await readUploadedSubtitleFile({ size: utf8.length, arrayBuffer: async () => utf8.buffer }), 'こんにちは');
  const utf16 = new Uint8Array([0xff, 0xfe, 0x53, 0x30, 0x6b, 0x30]);
  assert.equal(await readUploadedSubtitleFile({ size: utf16.length, arrayBuffer: async () => utf16.buffer }), 'こに');
  await assert.rejects(readUploadedSubtitleFile({ size: 0, arrayBuffer: async () => new ArrayBuffer(0) }), /empty or unreadable/);
});
