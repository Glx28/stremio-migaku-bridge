// Test-only helper: maximize the existing Chrome window containing a target.
// Never launches Chrome or changes its profile.
export async function maximizeTestChrome(endpoint, { targetId = '', urlPattern = '' } = {}) {
  const base = String(endpoint || 'http://127.0.0.1:9223').replace(/\/$/, '');
  const version = await (await fetch(`${base}/json/version`)).json();
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('Could not connect to Chrome for window maximization.')), { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    message.error ? request.reject(new Error(message.error.message || 'Chrome window command failed.'))
      : request.resolve(message.result || {});
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 8000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  try {
    let target = targetId ? { targetId } : null;
    if (!target) {
      const { targetInfos = [] } = await send('Target.getTargets');
      target = targetInfos.find((item) => item.type === 'page'
        && (!urlPattern || item.url.includes(urlPattern)));
    }
    if (!target?.targetId) throw new Error('No Chrome page target found to maximize.');
    const { windowId, bounds: currentBounds } = await send('Browser.getWindowForTarget', { targetId: target.targetId });
    if (currentBounds?.windowState === 'fullscreen' || currentBounds?.windowState === 'minimized') {
      await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
    const { bounds } = await send('Browser.getWindowForTarget', { targetId: target.targetId });
    if (bounds?.windowState !== 'maximized') throw new Error('Chrome did not confirm maximized window state.');
    return { targetId: target.targetId, windowId, windowState: bounds.windowState };
  } finally {
    socket.close();
  }
}
