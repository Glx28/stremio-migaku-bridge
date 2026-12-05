#!/usr/bin/env node
// Read-only Chromium performance sampler for test profiles. Never part of the extension.
const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  if (!process.argv[index].startsWith('--')) continue;
  const key = process.argv[index].slice(2);
  args.set(key, process.argv[index + 1]?.startsWith('--') ? 'true' : process.argv[++index]);
}

const endpoint = args.get('cdp') || 'http://127.0.0.1:9223';
const durationSeconds = Math.max(5, Math.min(300, Number(args.get('duration') || 30)));
const label = String(args.get('label') || 'manual-observation').slice(0, 80);
const selector = String(args.get('target') || 'stremio').toLowerCase();
const targetUrlFilter = String(args.get('target-url') || '');
const targetIdFilter = String(args.get('target-id') || '');
const scenario = String(args.get('scenario') || 'observe');
const bridgeVersion = String(args.get('bridge-version') || 'unknown').slice(0, 32);
const migakuVersion = String(args.get('migaku-version') || 'unknown').slice(0, 48);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const safeTarget = (target) => ({
  id: target.targetId.slice(0, 12),
  type: target.type,
  origin: (() => { try { return new URL(target.url).origin; } catch { return ''; } })(),
});
const { maximizeTestChrome } = await import('./maximize-test-chrome.mjs');

const versionResponse = await fetch(`${endpoint.replace(/\/$/, '')}/json/version`);
if (!versionResponse.ok) throw new Error(`CDP endpoint returned HTTP ${versionResponse.status}`);
const version = await versionResponse.json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', () => reject(new Error('Could not connect to Chrome CDP.')), { once: true });
});

let nextId = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  let message;
  try { message = JSON.parse(event.data); } catch { return; }
  if (!message.id || !pending.has(message.id)) return;
  const { resolve, reject, timer } = pending.get(message.id);
  clearTimeout(timer);
  pending.delete(message.id);
  if (message.error) reject(new Error(message.error.message || 'CDP command failed'));
  else resolve(message.result || {});
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  const timer = setTimeout(() => {
    pending.delete(id);
    reject(new Error(`${method} timed out`));
  }, 10_000);
  pending.set(id, { resolve, reject, timer });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const metricMap = (result) => Object.fromEntries((result.metrics || []).map(({ name, value }) => [name, value]));
const diffMetrics = (before, after) => Object.fromEntries(
  ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'JSHeapUsedSize', 'JSHeapTotalSize']
    .filter((name) => Number.isFinite(before[name]) && Number.isFinite(after[name]))
    .map((name) => [name, Number((after[name] - before[name]).toFixed(3))]),
);

try {
  const { targetInfos = [] } = await send('Target.getTargets');
  const candidates = targetInfos.filter((target) => {
    if (targetIdFilter && target.targetId !== targetIdFilter) return false;
    if (targetUrlFilter && !target.url.includes(targetUrlFilter)) return false;
    if (selector === 'all') return ['page', 'service_worker', 'background_page'].includes(target.type);
    if (selector === 'extension') return target.url.startsWith('chrome-extension://');
    return target.type === 'page' && /web\.stremio\.com/i.test(target.url);
  });
  if (!candidates.length) {
    process.stdout.write(`${JSON.stringify({ error: 'No matching target', browser: version.Browser, targets: targetInfos.map(safeTarget) }, null, 2)}\n`);
    process.exitCode = 2;
  } else {
    for (const candidate of candidates) {
      await maximizeTestChrome(endpoint, { targetId: candidate.targetId });
    }
    const profiles = [];
    for (const target of candidates) {
      const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
      const targetInfo = safeTarget(target);
      const processBefore = await send('SystemInfo.getProcessInfo').catch(() => ({ processInfo: [] }));
      let observerStarted = false;
      try {
        await send('Performance.enable', {}, sessionId);
        await send('Profiler.enable', {}, sessionId).catch(() => {});
        await send('Profiler.setSamplingInterval', { interval: 1000 }, sessionId).catch(() => {});
        await send('Profiler.start', {}, sessionId).catch(() => {});
        const observer = `(() => {
          const state = { longTasks: [], totalLongTasks: 0, visibleRafOver50ms: 0, hiddenRafFrames: 0, lastFrame: 0, visibilityAtStart: document.visibilityState, observer: null, raf: 0, scrollTimer: 0, parseTimer: 0, list: null, savedScrollTop: 0, visibleParseSamples: [] };
          if (typeof PerformanceObserver === 'function') {
            try { state.observer = new PerformanceObserver(list => { const entries = list.getEntries(); state.totalLongTasks += entries.length; state.longTasks.push(...entries.map(e => e.duration)); if (state.longTasks.length > 500) state.longTasks.splice(0, state.longTasks.length - 500); }); state.observer.observe({ type: 'longtask' }); } catch {}
          }
          const frame = now => {
            if (state.lastFrame) {
              if (document.visibilityState === 'visible' && now - state.lastFrame > 50) state.visibleRafOver50ms++;
              else if (document.visibilityState !== 'visible') state.hiddenRafFrames++;
            }
            state.lastFrame = now;
            state.raf = requestAnimationFrame(frame);
          };
          if (${JSON.stringify(scenario)} === 'scroll') {
            state.list = document.querySelector('#stremio-migaku-cue-browser .smb-list');
            if (state.list) {
              state.savedScrollTop = state.list.scrollTop;
              const sampleVisibleParseCoverage = () => {
                const bounds = state.list.getBoundingClientRect();
                const visible = [...state.list.querySelectorAll('.smb-card')].filter(card => {
                  const rect = card.getBoundingClientRect();
                  return rect.bottom > bounds.top && rect.top < bounds.bottom;
                }).map(card => card.querySelector('.smb-target')).filter(Boolean);
                const parsed = visible.filter(target =>
                  (target.classList.contains('-mgk-parsed-sentence') || target.classList.contains('-mgk-parsed-group'))
                  && target.querySelector('.migaku-token[data-mgk-known-status]'));
                state.visibleParseSamples.push({ timeMs: Math.round(performance.now()), visible: visible.length,
                  parsed: parsed.length, unparsed: visible.length - parsed.length, scrollTop: Math.round(state.list.scrollTop) });
                if (state.visibleParseSamples.length > 400) state.visibleParseSamples.shift();
              };
              sampleVisibleParseCoverage();
              state.parseTimer = setInterval(sampleVisibleParseCoverage, 100);
              let direction = 1;
              state.scrollTimer = setInterval(() => {
                const max = Math.max(0, state.list.scrollHeight - state.list.clientHeight);
                if (state.list.scrollTop >= max - 4) direction = -1;
                else if (state.list.scrollTop <= 4) direction = 1;
                state.list.scrollBy({ top: direction * Math.max(120, state.list.clientHeight * .72), behavior: 'instant' });
              }, 450);
            }
          }
          state.raf = requestAnimationFrame(frame); globalThis.__smbPerfAudit = state; return true;
        })()`;
        observerStarted = (await send('Runtime.evaluate', { expression: observer, returnByValue: true }, sessionId).catch(() => ({}))).result?.value === true;
        const before = metricMap(await send('Performance.getMetrics', {}, sessionId));
        const domBefore = await send('Memory.getDOMCounters', {}, sessionId).catch(() => null);
        await wait(durationSeconds * 1000);
        const after = metricMap(await send('Performance.getMetrics', {}, sessionId));
        const domAfter = await send('Memory.getDOMCounters', {}, sessionId).catch(() => null);
        const profile = await send('Profiler.stop', {}, sessionId).catch(() => ({}));
        const audit = await send('Runtime.evaluate', {
          expression: `(() => { const s = globalThis.__smbPerfAudit; if (!s) return null; s.observer?.disconnect(); cancelAnimationFrame(s.raf); clearInterval(s.scrollTimer); clearInterval(s.parseTimer); if (s.list) s.list.scrollTop = s.savedScrollTop; const samples=s.visibleParseSamples||[]; const maxUnparsed=Math.max(0,...samples.map(x=>x.unparsed)); const minRatio=samples.filter(x=>x.visible).reduce((min,x)=>Math.min(min,x.parsed/x.visible),1); const videos = [...document.querySelectorAll('video')].slice(0, 4).map(v => ({ paused: v.paused, readyState: v.readyState, audioDecodedBytes: v.webkitAudioDecodedByteCount ?? null, videoDecodedBytes: v.webkitVideoDecodedByteCount ?? null })); delete globalThis.__smbPerfAudit; const values = [...s.longTasks].sort((a,b) => a-b); return { visibilityAtStart: s.visibilityAtStart, visibilityAtEnd: document.visibilityState, longTaskCount: s.totalLongTasks, maxLongTaskMs: values.at(-1) ?? 0, p95LongTaskMs: values.length ? values[Math.ceil(values.length * .95)-1] : 0, longestLongTasksMs: values.slice(-5).reverse(), visibleRafFramesOver50ms: s.visibleRafOver50ms, hiddenRafFrames: s.hiddenRafFrames, scrollParseCoverage: samples.length ? { sampleCount:samples.length, visibleRowsPeak:Math.max(...samples.map(x=>x.visible)), visibleUnparsedPeak:maxUnparsed, minimumParsedRatio:Number(minRatio.toFixed(3)), unparsedSamples:samples.filter(x=>x.unparsed>0).length, last:samples.at(-1) } : null, videos }; })()`,
          returnByValue: true,
        }, sessionId).catch(() => ({}));
        const nodes = new Map((profile.profile?.nodes || []).map((node) => [node.id, node.callFrame]));
        const samples = new Map();
        for (const id of profile.profile?.samples || []) {
          const frame = nodes.get(id);
          if (!frame) continue;
          if (['(idle)', '(program)', '(garbage collector)'].includes(frame.functionName)) continue;
          const scriptSource = (() => {
            try {
              const parsed = new URL(frame.url);
              return `${parsed.origin}${parsed.pathname}`;
            } catch { return frame.url ? 'opaque script' : 'inline'; }
          })();
          const location = `${frame.lineNumber || 0}:${frame.columnNumber || 0}`;
          const key = `${scriptSource} · ${frame.functionName || '(anonymous)'} · ${location}`;
          samples.set(key, (samples.get(key) || 0) + 1);
        }
        const processAfter = await send('SystemInfo.getProcessInfo').catch(() => ({ processInfo: [] }));
        const oldProcesses = new Map((processBefore.processInfo || []).map((item) => [item.id, item]));
        const processCpu = (processAfter.processInfo || []).flatMap((item) => {
          const old = oldProcesses.get(item.id);
          if (!old) return [];
          return [{ type: item.type, processId: item.id, cpuSeconds: Number((item.cpuTime - old.cpuTime).toFixed(3)) }];
        }).sort((a, b) => b.cpuSeconds - a.cpuSeconds);
        profiles.push({
          target: targetInfo,
          intervalSeconds: durationSeconds,
          metricsDelta: diffMetrics(before, after),
          domCounters: domBefore && domAfter ? {
            documents: domAfter.documents - domBefore.documents,
            nodes: domAfter.nodes - domBefore.nodes,
            jsEventListeners: domAfter.jsEventListeners - domBefore.jsEventListeners,
          } : null,
          longTasks: {
            count: audit.result?.value?.longTaskCount ?? 0,
            maxMs: Number((audit.result?.value?.maxLongTaskMs || 0).toFixed(1)),
            p95Ms: Number((audit.result?.value?.p95LongTaskMs || 0).toFixed(1)),
            longestMs: (audit.result?.value?.longestLongTasksMs || []).map((value) => Number(value.toFixed(1))),
          },
          visibility: `${audit.result?.value?.visibilityAtStart || 'unknown'} → ${audit.result?.value?.visibilityAtEnd || 'unknown'}`,
          visibleRafFramesOver50ms: audit.result?.value?.visibleRafFramesOver50ms ?? null,
          hiddenRafFrames: audit.result?.value?.hiddenRafFrames ?? null,
          scrollParseCoverage: audit.result?.value?.scrollParseCoverage ?? null,
          videos: audit.result?.value?.videos || [],
          topSampledFunctions: [...samples].sort((a, b) => b[1] - a[1]).slice(0, 20)
            .map(([name, samples]) => ({ name, samples })),
          browserProcessCpuDelta: processCpu.slice(0, 12),
        });
      } finally {
        if (observerStarted) await send('Runtime.evaluate', {
          expression: 'globalThis.__smbPerfAudit?.observer?.disconnect(); if (globalThis.__smbPerfAudit) { cancelAnimationFrame(globalThis.__smbPerfAudit.raf); clearInterval(globalThis.__smbPerfAudit.scrollTimer); clearInterval(globalThis.__smbPerfAudit.parseTimer); if (globalThis.__smbPerfAudit.list) globalThis.__smbPerfAudit.list.scrollTop = globalThis.__smbPerfAudit.savedScrollTop; } delete globalThis.__smbPerfAudit',
        }, sessionId).catch(() => {});
        await send('Target.detachFromTarget', { sessionId }).catch(() => {});
      }
    }
    process.stdout.write(`${JSON.stringify({
      browser: version.Browser,
      profiler: 'CDP test-only; no extension code or card state changed',
      label,
      bridgeVersion,
      migakuVersion,
      scenario,
      durationSeconds,
      targets: profiles,
    }, null, 2)}\n`);
  }
} finally {
  ws.close();
}
