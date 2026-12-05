import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  downloadSubtitleCandidate,
  makeUploadedSubtitleTrack,
  readUploadedSubtitleFile,
  searchJimakuSubtitles,
  searchSubdlSubtitles,
} from '../extension/subtitle-providers.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});

test('Jimaku search returns only supported subtitle files and requires explicit key/query', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url: new URL(url), options });
    if (new URL(url).pathname.endsWith('/entries/search')) return json([{ id: 42, english_name: 'Example Series' }]);
    return json([
      { name: 'Ne.Zha.ja.ass', url: '/files/ne-zha.ass' },
      { name: 'archive.zip', url: '/files/archive.zip' },
      { name: 'captions.vtt', url: 'http://bad.example/caption.vtt' },
    ]);
  };
  const results = await searchJimakuSubtitles({ query: 'Example Series', apiKey: 'test-key', episode: 2, fetcher });
  assert.equal(results.length, 1);
  assert.equal(results[0].provider, 'Jimaku');
  assert.equal(results[0].language, 'ja');
  assert.equal(results[0].extension, 'ass');
  assert.equal(results[0].url, 'https://jimaku.cc/files/ne-zha.ass');
  assert.equal(calls[0].options.headers.Authorization, 'test-key');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[1].url.searchParams.get('episode'), '2');
  assert.equal(calls.some(({ options }) => options.credentials !== 'omit'), false);
  await assert.rejects(searchJimakuSubtitles({ query: '', apiKey: 'test-key', fetcher }), /Enter a title/);
  await assert.rejects(searchJimakuSubtitles({ query: 'Example Series', apiKey: '', fetcher }), /API key/);
});

test('Jimaku no-match and rate-limit states are handled without leaking response details', async () => {
  assert.deepEqual(await searchJimakuSubtitles({
    query: 'Missing title', apiKey: 'test-key', fetcher: async () => json([]),
  }), []);
  await assert.rejects(searchJimakuSubtitles({
    query: 'Rate limited', apiKey: 'test-key', fetcher: async () => json({}, 429),
  }), /rate limit reached/);
});

test('SubDL uses bearer auth, supports language and episode filters, and expands unpacked files', async () => {
  let request;
  const results = await searchSubdlSubtitles({
    query: 'Example Film', apiKey: 'test-key', languages: 'zh,en', type: 'movie', fetcher: async (url, options) => {
      request = { url: new URL(url), options };
      return json({ results: [{ name: 'Example Film' }], subtitles: [{
        language: 'Chinese', release_name: 'BluRay',
        unpack_files: [{ file_name: 'zh.ass', format: 'ass', url: '/subtitle/12/file1', lang: 'zh' }],
      }] });
    },
  });
  assert.equal(request.options.headers.Authorization, 'Bearer test-key');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.url.searchParams.get('languages'), 'zh,en');
  assert.equal(request.url.searchParams.get('type'), 'movie');
  assert.equal(request.url.searchParams.get('unpack'), '1');
  assert.equal(results.length, 1);
  assert.equal(results[0].url, 'https://dl.subdl.com/subtitle/12/file1');
  assert.equal(results[0].extension, 'ass');
  assert.equal(results[0].language, 'zh');
});

test('SubDL skips unsupported or unsafe download candidates and handles no results', async () => {
  const noResults = await searchSubdlSubtitles({ query: 'No subtitle', apiKey: 'test-key', fetcher: async () => json({ subtitles: [] }) });
  assert.deepEqual(noResults, []);
  const unsafe = await searchSubdlSubtitles({
    query: 'Unsafe', apiKey: 'test-key', fetcher: async () => json({ subtitles: [{
      language: 'English', unpack_files: [
        { name: 'not-a-subtitle.zip', url: '/subtitle/12.zip' },
        { name: 'bad.srt', url: 'https://evil.example/bad.srt' },
      ],
    }] }),
  });
  assert.deepEqual(unsafe, []);
});

test('download validates host, size and in-memory text; manual upload stays virtual', async () => {
  const candidate = { provider: 'SubDL', extension: 'srt', url: 'https://dl.subdl.com/subtitle/12/file1', name: 'cue.srt', language: 'zh' };
  const downloaded = await downloadSubtitleCandidate(candidate, async () => new Response('1\n00:00:01,000 --> 00:00:02,000\n你好\n'));
  assert.match(downloaded.text, /你好/);
  await assert.rejects(downloadSubtitleCandidate({ ...candidate, url: 'https://evil.example/file.srt' }), /host is not allowed/);
  await assert.rejects(downloadSubtitleCandidate(candidate, async () => new Response(new Uint8Array(8_000_001))), /8 MB/);
  const uploaded = makeUploadedSubtitleTrack({ name: 'manual.ass' }, '[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,你好', 'zh');
  assert.equal(uploaded.language, 'zh');
  assert.equal(uploaded.format, 'ass');
  assert.equal(uploaded.url, '');
  assert.match(uploaded.virtualText, /Dialogue/);
  assert.throws(() => makeUploadedSubtitleTrack({ name: 'file.zip' }, 'x'), /SRT, WebVTT, ASS, or SSA/);
});

test('provider downloads decode UTF-16 subtitles using the same reader as manual uploads', async () => {
  const text = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n你好';
  const encoded = new Uint8Array(new TextEncoder().encode(text).length * 2 + 2);
  encoded[0] = 0xff;
  encoded[1] = 0xfe;
  const view = new DataView(encoded.buffer);
  for (let index = 0; index < text.length; index += 1) view.setUint16(2 + index * 2, text.charCodeAt(index), true);
  const downloaded = await downloadSubtitleCandidate({
    provider: 'SubDL', extension: 'vtt', url: 'https://dl.subdl.com/subtitle/12/file1', name: 'zh.vtt', language: 'zh',
  }, async () => new Response(encoded));
  assert.match(downloaded.text, /WEBVTT/);
  assert.match(downloaded.text, /你好/);
});

test('manual subtitle reader handles UTF-8 and UTF-16 files in memory', async () => {
  const utf8 = new File(['WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n你好'], 'zh.vtt');
  assert.match(await readUploadedSubtitleFile(utf8), /你好/);
  const utf16 = new File([new Uint8Array([0xff, 0xfe, 0x57, 0x00, 0x45, 0x00, 0x42, 0x00, 0x56, 0x00, 0x54, 0x00, 0x54, 0x00])], 'utf16.vtt');
  assert.match(await readUploadedSubtitleFile(utf16), /WEBVTT/);
  await assert.rejects(readUploadedSubtitleFile(new File([new Uint8Array(8_000_001)], 'large.srt')), /8 MB/);
});

test('popup exposes provider and upload controls with compact collapsed connection details', () => {
  const html = readFileSync(new URL('../extension/popup.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../extension/popup.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../extension/popup.js', import.meta.url), 'utf8');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const references = [...js.matchAll(/\$\(\x27([^\x27]+)\x27\)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(references.filter((id) => !ids.has(id)))], []);
  assert.match(html, /id="search-jimaku"/);
  assert.match(html, /id="search-subdl"/);
  assert.match(html, /id="subtitle-upload"/);
  assert.doesNotMatch(html, /STREMIO \+ MIGAKU/);
  assert.doesNotMatch(html, />YOUR VIDEO</);
  assert.match(html, /<details class="advanced">[\s\S]*?Stremio plays the stream[\s\S]*?<\/details>/);
  assert.match(css, /h1\{flex:0 0 auto;min-width:0;max-width:42%/);
  assert.match(css, /#status\{flex:1 1 0;min-width:0/);
});
