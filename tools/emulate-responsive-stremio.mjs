#!/usr/bin/env node
// Test-only Chrome device viewport control. It never enters the extension package.
const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  if (!process.argv[index].startsWith('--')) continue;
  const key = process.argv[index].slice(2);
  args.set(key, process.argv[index + 1]?.startsWith('--') ? 'true' : process.argv[++index]);
}
const endpoint = String(args.get('cdp') || 'http://127.0.0.1:9225').replace(/\/$/, '');
const targetId = String(args.get('target-id') || '');
const mode = String(args.get('mode') || 'apply');
if (!targetId || !['apply', 'clear'].includes(mode)) throw new Error('Pass --target-id and --mode apply|clear.');
const targets = await (await fetch(`${endpoint}/json/list`)).json();
const target = targets.find((item) => item.id === targetId && item.type === 'page'
  && item.url.startsWith('https://web.stremio.com/'));
if (!target) throw new Error('The requested Stremio page is not open.');
const { maximizeTestChrome } = await import('./maximize-test-chrome.mjs');
await maximizeTestChrome(endpoint, { targetId });
const version = await (await fetch(`${endpoint}/json/version`)).json();
const socket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', () => reject(new Error('Could not connect to Chrome CDP.')), { once: true });
});
let nextId = 0;
const pending = new Map();
socket.addEventListener('message', (event) => {
  let message;
  try { message = JSON.parse(event.data); } catch { return; }
  if (!message.id || !pending.has(message.id)) return;
  const request = pending.get(message.id);
  pending.delete(message.id);
  clearTimeout(request.timer);
  message.error ? request.reject(new Error(message.error.message || 'CDP command failed'))
    : request.resolve(message.result || {});
});
const send = (method, params = {}, sessionId = '') => new Promise((resolve, reject) => {
  const id = ++nextId;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 10_000);
  pending.set(id, { resolve, reject, timer });
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
let sessionId = '';
let applied = false;
try {
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
  if (mode === 'clear') {
    await send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
  } else {
    const width = Number(args.get('width') || 412);
    const height = Number(args.get('height') || 915);
    const deviceScaleFactor = Number(args.get('dpr') || 2.625);
    if (![width, height, deviceScaleFactor].every(Number.isFinite) || width < 200 || height < 200 || deviceScaleFactor <= 0) {
      throw new Error('Invalid device metrics.');
    }
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor, mobile: true, screenWidth: width, screenHeight: height,
    }, sessionId);
    applied = true;
    if (args.has('reload')) {
      await send('Page.reload', { ignoreCache: false }, sessionId);
      await new Promise((resolve) => setTimeout(resolve, 1800));
    }
  }
  const metrics = await send('Runtime.evaluate', {
    returnByValue: true,
    expression: `({ready:document.readyState,width:innerWidth,height:innerHeight,screenWidth:screen.width,screenHeight:screen.height,dpr:devicePixelRatio,viewport:document.querySelector('meta[name="viewport"]')?.content||'',panel:!!document.querySelector('#stremio-migaku-cue-browser')})`,
  }, sessionId);
  process.stdout.write(`${JSON.stringify({ mode, targetId, result: metrics?.result?.value || null })}\n`);
} catch (error) {
  if (mode === 'apply' && applied && sessionId) await send('Emulation.clearDeviceMetricsOverride', {}, sessionId).catch(() => {});
  throw error;
} finally {
  if (sessionId) await send('Target.detachFromTarget', { sessionId }).catch(() => {});
  socket.close();
}
