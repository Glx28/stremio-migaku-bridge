#!/usr/bin/env node
// Read-only extension inventory for a developer-selected Chromium profile.
const endpoint = String(process.argv[2] || 'http://127.0.0.1:9223').replace(/\/$/, '');
const { maximizeTestChrome } = await import('./maximize-test-chrome.mjs');
const targets = await (await fetch(`${endpoint}/json/list`)).json();
const manager = targets.find((target) => target.type === 'page' && target.url.startsWith('chrome://extensions/'));
if (!manager) throw new Error('Open chrome://extensions/ in the selected test profile first.');
await maximizeTestChrome(endpoint, { targetId: manager.id });
const socket = new WebSocket(manager.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', () => reject(new Error('Could not connect to the Extensions page.')), { once: true });
});
let nextId = 0;
const pending = new Map();
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
try {
  const result = await send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const extensions = [];
      const seen = new Set();
      const walk = root => {
        if (!root || seen.has(root)) return;
        seen.add(root);
        for (const node of root.querySelectorAll('*')) {
          if (node.localName === 'extensions-item' && node.shadowRoot) {
            const item = node.shadowRoot;
            extensions.push({
              id: node.id,
              name: item.querySelector('#name')?.textContent?.trim() || '',
              version: item.querySelector('#version')?.textContent?.trim() || '',
              enabled: item.querySelector('#enableToggle')?.checked ?? null,
            });
          }
          if (node.shadowRoot) walk(node.shadowRoot);
        }
      };
      walk(document);
      return extensions;
    })()`
  });
  const extensions = result?.result?.value || [];
  process.stdout.write(`${JSON.stringify(extensions, null, 2)}\n`);
} finally { socket.close(); }
