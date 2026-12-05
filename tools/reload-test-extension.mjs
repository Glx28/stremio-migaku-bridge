#!/usr/bin/env node
// Test-only helper: reload an unpacked extension and refresh its Stremio test page through CDP.
const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  if (!process.argv[index].startsWith('--')) continue;
  const key = process.argv[index].slice(2);
  args.set(key, process.argv[index + 1]?.startsWith('--') ? 'true' : process.argv[++index]);
}
const endpoint = (args.get('cdp') || 'http://127.0.0.1:9223').replace(/\/$/, '');
const { maximizeTestChrome } = await import('./maximize-test-chrome.mjs');
const extensionId = String(args.get('extension-id') || '');
const requestedUrl = String(args.get('target-url') || '');
if (!/^[a-p]{32}$/.test(extensionId)) throw new Error('Pass the unpacked extension ID with --extension-id.');
const version = await (await fetch(`${endpoint}/json/version`)).json();
const browser = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  browser.addEventListener('open', resolve, { once: true });
  browser.addEventListener('error', () => reject(new Error('Could not connect to Chrome CDP.')), { once: true });
});
let sequence = 0;
const pending = new Map();
browser.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  clearTimeout(request.timer);
  message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result || {});
});
const send = (socket, method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++sequence;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 8000);
  pending.set(id, { resolve, reject, timer });
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const pageSocket = async (urlPrefix) => {
  const targets = await (await fetch(`${endpoint}/json/list`)).json();
  const page = targets.find((target) => target.type === 'page' && target.url.startsWith(urlPrefix));
  if (!page) throw new Error(`Could not find browser page: ${urlPrefix}`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('Could not connect to browser page.')), { once: true });
  });
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result || {});
  });
  return socket;
};

try {
  let targets = await send(browser, 'Target.getTargets');
  const testPage = (targets.targetInfos || []).find((target) => target.type === 'page'
    && (requestedUrl ? target.url.startsWith(requestedUrl)
      : /https:\/\/(?:web\.stremio\.com|www\.crunchyroll\.com)\//i.test(target.url)));
  const visiblePageTarget = testPage || (targets.targetInfos || []).find((target) => target.type === 'page'
    && /^https?:\/\//i.test(target.url));
  if (visiblePageTarget) await maximizeTestChrome(endpoint, { targetId: visiblePageTarget.targetId });
  targets = await send(browser, 'Target.getTargets');
  if (!(targets.targetInfos || []).some((target) => target.type === 'page' && target.url.startsWith('chrome://extensions/'))) {
    await send(browser, 'Target.createTarget', { url: 'chrome://extensions/' });
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const manager = await pageSocket('chrome://extensions/');
  try {
    const expression = `(() => { let card = null; const seen = new Set(); const walk = root => { if (!root || seen.has(root)) return; seen.add(root); for (const node of root.querySelectorAll('*')) { if (node.localName === 'extensions-item' && node.id === '${extensionId}') card = node; if (node.shadowRoot) walk(node.shadowRoot); } }; walk(document); const root = card?.shadowRoot; if (!card || !root) return { found: false }; const reload = root.querySelector('#dev-reload-button'); const result = { found: true, name: root.querySelector('#name')?.textContent?.trim(), version: root.querySelector('#version')?.textContent?.trim(), reloadAvailable: Boolean(reload) }; if (reload) reload.click(); return result; })()`;
    const result = await send(manager, 'Runtime.evaluate', { expression, returnByValue: true });
    const state = result.result?.value;
    if (!state?.found) throw new Error('Bridge extension is not listed in chrome://extensions.');
    if (!state.reloadAvailable) throw new Error(`Bridge is installed (${state.version || 'unknown'}), but its Reload control is unavailable.`);
    await new Promise((resolve) => setTimeout(resolve, 900));
    if (args.has('reload-only')) {
      process.stdout.write(`${JSON.stringify({ name: state.name, version: state.version, extensionReloaded: true, stremioRefreshed: false })}\n`);
    } else {
      const active = await send(browser, 'Target.getTargets');
      const requestedTargetId = args.get('target-id');
      const activeTestPage = (active.targetInfos || []).find((target) => target.type === 'page'
        && (!requestedTargetId || target.targetId === requestedTargetId)
        && (requestedUrl ? target.url.startsWith(requestedUrl)
          : /https:\/\/(?:web\.stremio\.com|www\.crunchyroll\.com)\//i.test(target.url)));
      if (!activeTestPage) throw new Error('Bridge reloaded; no supported Stremio or Crunchyroll test page is open.');
      const { sessionId } = await send(browser, 'Target.attachToTarget', { targetId: activeTestPage.targetId, flatten: true });
      await send(browser, 'Page.reload', { ignoreCache: false }, sessionId);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await send(browser, 'Target.detachFromTarget', { sessionId }).catch(() => {});
      await send(browser, 'Target.activateTarget', { targetId: activeTestPage.targetId });
      process.stdout.write(`${JSON.stringify({ name: state.name, version: state.version, extensionReloaded: true, stremioRefreshed: true })}\n`);
    }
  } finally { manager.close(); }
} finally { browser.close(); }
