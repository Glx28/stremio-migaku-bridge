import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSubtitleSync,
  estimateSubtitleOffset,
  groupDenseSubtitleCues,
  matchSubtitleGroups,
  normalizeSyncText,
  planSubtitleSync,
  scoreSyncText,
} from '../extension/subtitle-sync.js';

test('normalizes punctuation and spacing for Chinese/Japanese and accents for French', () => {
  assert.equal(normalizeSyncText('你好，世界！', 'zh-CN'), '你好世界');
  assert.equal(normalizeSyncText('「こんにちは、世界。」', 'ja'), 'こんにちは世界');
  assert.equal(normalizeSyncText('Été, ça va ?', 'fr-FR'), 'etecava');
});

test('groups only dense, valid subtitle cues and keeps cue indexes', () => {
  const groups = groupDenseSubtitleCues([
    { start: 0, end: 900, text: '你 好' },
    { start: 1050, end: 1900, text: '吗 我' },
    { start: 2050, end: 3000, text: '很好' },
    { start: 7000, end: 8000, text: '隔开的一句' },
    { start: 8000, end: 7000, text: 'invalid' },
  ], { language: 'zh', minUnits: 1 });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cueCount, 3);
  assert.deepEqual(groups[0].cueIndexes, [0, 1, 2]);
  assert.equal(groups[0].startMs, 0);
  assert.equal(groups[0].endMs, 3000);
});

test('keeps source indexes when invalid cues are filtered from dense groups', () => {
  const groups = groupDenseSubtitleCues([
    { start: 0, end: 1, text: '' },
    { start: 1, end: 2, text: '你好' },
    { start: 2, end: 1, text: 'invalid' },
    { start: 2.1, end: 3, text: '世界' },
    { start: 3.1, end: 4, text: '开始' },
  ], { language: 'zh', minUnits: 1 });
  assert.deepEqual(groups[0].cueIndexes, [1, 3, 4]);
});

test('scores transcript text approximately but penalizes incidental short overlaps', () => {
  assert.ok(scoreSyncText('我很喜欢包子', '嗯，我很喜欢包子。', 'zh') > 0.8);
  assert.ok(scoreSyncText('我很喜欢包子', '包子', 'zh') < 0.72);
  assert.ok(scoreSyncText('aaaa', 'ab', 'en') <= 1);
  assert.equal(scoreSyncText('aaaa', 'b', 'en'), 0);
  assert.equal(scoreSyncText('bonjour tout le monde', '你好世界', 'fr'), 0);
});

test('matches dense cue groups to timestamped transcript segments with absolute offsets', () => {
  const groups = [
    { id: 'a', startMs: 10_000, endMs: 13_000, text: '我很喜欢包子我们一起去吧' },
    { id: 'b', startMs: 30_000, endMs: 33_000, text: '你好我们现在开始吧' },
  ];
  const matches = matchSubtitleGroups(groups, [
    { startMs: 70_000, endMs: 74_000, text: '我很喜欢包子我们一起去吧' },
    { startMs: 90_000, endMs: 94_000, text: '你好我们现在开始吧' },
    { startMs: 120_000, endMs: 124_000, text: '天气很好我们走吧' },
  ], { language: 'zh' });
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map((match) => match.offsetMs), [60_000, 60_000]);
});

test('requires several independent, consistent high-quality matches before suggesting auto-apply', () => {
  const matches = [
    { offsetMs: 60_100, textScore: 0.96 },
    { offsetMs: 59_900, textScore: 0.93 },
    { offsetMs: 60_050, textScore: 0.91 },
    { offsetMs: -200_000, textScore: 0.99 },
  ];
  const result = estimateSubtitleOffset(matches);
  assert.equal(result.status, 'high-confidence-offset');
  assert.equal(result.canAutoApply, true);
  assert.equal(result.offsetMs, 60_050);
  assert.equal(result.matchCount, 3);
  assert.equal(result.rejectedCount, 1);
  assert.equal(estimateSubtitleOffset(matches.slice(0, 2)).canAutoApply, false);
  assert.equal(estimateSubtitleOffset([
    { offsetMs: 0, textScore: 0.95 },
    { offsetMs: 3000, textScore: 0.94 },
    { offsetMs: 7000, textScore: 0.92 },
  ], { maxDeviationMs: 500 }).canAutoApply, false);
});

test('quick plan samples one local dense anchor; extensive plan scans the full duration with overlapping windows', () => {
  const groups = Array.from({ length: 20 }, (_, index) => ({
    id: `g${index}`, startMs: index * 60_000, endMs: index * 60_000 + 12_000,
    text: `dense cue ${index}`, cueCount: 5,
  }));
  const quick = planSubtitleSync(groups, 1_200_000, { currentTimeMs: 360_000 });
  assert.equal(quick.mode, 'quick');
  assert.equal(quick.windows.length, 1);
  assert.equal(quick.localOnly, true);
  assert.ok(quick.windows[0].startMs <= 360_000);
  assert.ok(quick.windows[0].endMs >= 360_000);

  const extensive = planSubtitleSync(groups, 60_000, {
    mode: 'extensive', audioWindowMs: 20_000, extensiveStrideMs: 15_000,
  });
  assert.equal(extensive.mode, 'extensive');
  assert.equal(extensive.localOnly, false);
  assert.equal(extensive.windows[0].startMs, 0);
  assert.equal(extensive.windows[1].startMs, 15_000);
  assert.equal(extensive.windows.at(-1).endMs, 60_000);
});

test('extensive plan covers a 150-minute feature with overlapping bounded windows', () => {
  const plan = planSubtitleSync([], 150 * 60_000, { mode: 'extensive' });
  assert.equal(plan.windows.length, 600);
  assert.equal(plan.truncated, false);
  assert.equal(plan.windows[0].startMs, 0);
  assert.equal(plan.windows[0].endMs - plan.windows[0].startMs, 20_000);
  assert.equal(plan.windows[1].startMs, 15_000);
  assert.equal(plan.windows.at(-1).endMs, 150 * 60_000);

  const capped = planSubtitleSync([], 30_000_000, { mode: 'extensive', maxWindows: 10_000 });
  assert.equal(capped.windows.length, 1000);
  assert.equal(capped.truncated, true);
});

test('extensive stride never leaves unprocessed gaps when a short window is requested', () => {
  const plan = planSubtitleSync([], 15_000, {
    mode: 'extensive', audioWindowMs: 5_000, extensiveStrideMs: 15_000,
  });
  assert.deepEqual(plan.windows.map(({ startMs, endMs }) => [startMs, endMs]), [
    [0, 5000], [5000, 10_000], [10_000, 15_000],
  ]);
});

test('quick plan places media windows around the selected nearby group, never the playhead by accident', () => {
  const groups = [
    { id: 'near', startMs: 370_000, endMs: 380_000, text: 'near', cueCount: 3 },
    { id: 'far-dense', startMs: 900_000, endMs: 920_000, text: 'far', cueCount: 10 },
  ];
  const plan = planSubtitleSync(groups, 1_200_000, { currentTimeMs: 360_000, localRadiusMs: 45_000 });
  assert.deepEqual(plan.selectedGroupIds, ['near']);
  assert.equal(plan.windows[0].anchorGroupId, 'near');
  assert.ok(plan.windows[0].startMs <= 370_000);
  assert.ok(plan.windows[0].endMs >= 380_000);
  assert.equal(plan.localOnly, true);

  const empty = planSubtitleSync(groups, 1_200_000, { currentTimeMs: 100_000, localRadiusMs: 10_000 });
  assert.deepEqual(empty.windows, []);
  assert.equal(empty.reason, 'no-dense-anchor-near-playhead');
});

test('analysis combines ASR segments into a reviewable offset without mutating subtitle times', () => {
  const cues = [
    { start: 1000, end: 1800, text: '你好我们' },
    { start: 1850, end: 2600, text: '现在' },
    { start: 2650, end: 3400, text: '开始' },
    { start: 10_000, end: 10_800, text: '我今天' },
    { start: 10_850, end: 11_600, text: '有一点' },
    { start: 11_650, end: 12_400, text: '忙碌' },
    { start: 20_000, end: 20_800, text: '他已经' },
    { start: 20_850, end: 21_600, text: '回家' },
    { start: 21_650, end: 22_400, text: '休息一下' },
  ];
  const original = structuredClone(cues);
  const transcripts = [
    { startMs: 61_000, endMs: 64_400, text: '你好我们现在开始' },
    { startMs: 70_000, endMs: 72_400, text: '我今天有一点忙碌' },
    { startMs: 80_000, endMs: 82_400, text: '他已经回家休息一下' },
  ];
  const result = analyzeSubtitleSync(cues, transcripts, { language: 'zh' });
  assert.equal(result.status, 'high-confidence-offset');
  assert.equal(result.canApply, true);
  assert.equal(result.estimate.offsetMs, 60_000);
  assert.deepEqual(cues, original);

  const noTranscript = analyzeSubtitleSync(cues, [], { language: 'zh' });
  assert.equal(noTranscript.status, 'no-transcript');
  assert.equal(noTranscript.canApply, false);
});
