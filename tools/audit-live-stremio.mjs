#!/usr/bin/env node
// Read-only, privacy-safe snapshot of one Stremio test tab through CDP.
const endpoint = String(process.argv[2] || 'http://127.0.0.1:9223').replace(/\/$/, '');
const targetId = String(process.argv[3] || '');
const { maximizeTestChrome } = await import('./maximize-test-chrome.mjs');
if (!targetId) throw new Error('Pass the intended Stremio target ID.');
const targets = await (await fetch(`${endpoint}/json/list`)).json();
const target = targets.find((item) => item.id === targetId && item.type === 'page'
  && item.url.startsWith('https://web.stremio.com/'));
if (!target) throw new Error('The requested Stremio page target is not open.');
await maximizeTestChrome(endpoint, { targetId: target.id });
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', () => reject(new Error('Could not connect to Stremio page.')), { once: true });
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
      const panel = document.querySelector('#stremio-migaku-cue-browser');
      const cards = [...(panel?.querySelectorAll('.smb-card') || [])];
      const primary = cards.map(card => card.querySelector('.smb-target')).filter(Boolean);
      const parsed = primary.filter(node => node.classList.contains('-mgk-parsed-sentence')
        && node.querySelector('.migaku-token[data-mgk-known-status]'));
      const video = [...document.querySelectorAll('video')]
        .sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height
          - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
      const list = panel?.querySelector('.smb-list');
      const listRect = list?.getBoundingClientRect();
      const visibleAnchor = listRect
        ? document.elementFromPoint(listRect.left + listRect.width * 0.45, listRect.top + Math.min(24, listRect.height / 2))
        : null;
      const visibleCard = visibleAnchor?.closest('.smb-card');
      const timeButtons = visibleCard
        ? [...visibleCard.querySelectorAll('.smb-time-jump')]
        : [...(panel?.querySelectorAll('.smb-time-jump') || [])].slice(0, 2);
      const timeStyle = (node) => node ? {
        text: node.textContent.trim(),
        fontSize: getComputedStyle(node).fontSize,
        zoom: getComputedStyle(node).zoom,
        width: getComputedStyle(node).width,
        minWidth: getComputedStyle(node).minWidth,
        flexBasis: getComputedStyle(node).flexBasis,
        transform: getComputedStyle(node).transform,
        parentTransform: getComputedStyle(node.parentElement).transform,
        parentZoom: getComputedStyle(node.parentElement).zoom,
        rectWidth: Math.round(node.getBoundingClientRect().width),
        parentRectWidth: Math.round(node.parentElement.getBoundingClientRect().width),
        rectX: Math.round(node.getBoundingClientRect().x),
        rectY: Math.round(node.getBoundingClientRect().y),
      } : null;
      const panelRect = panel?.getBoundingClientRect();
      const toolbar = document.querySelector('#stremio-migaku-player-toolbar');
      const edgeRestore = document.querySelector('#stremio-migaku-edge-restore');
      return {
        title: document.title,
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          screenWidth: window.screen.width,
          screenHeight: window.screen.height,
          devicePixelRatio: window.devicePixelRatio,
          visualScale: window.visualViewport?.scale ?? null,
          meta: document.querySelector('meta[name="viewport"]')?.content || '',
        },
        panelVisible: Boolean(panel && !panel.hidden),
        panelState: panel ? {
          hidden: panel.hidden,
          display: getComputedStyle(panel).display,
          visibility: getComputedStyle(panel).visibility,
          width: Math.round(panelRect.width),
          height: Math.round(panelRect.height),
          autoOpenRevision: panel.dataset.smbAutoOpenRevision || '',
          orientation: panel.dataset.layoutOrientation || '',
        narrowSide: panel.dataset.narrowSide || '',
        rowColumns: getComputedStyle(panel.querySelector('.smb-row')).gridTemplateColumns,
        } : null,
        toolbarVisible: Boolean(toolbar && toolbar.dataset.visible === 'true'),
        edgeRestoreVisible: Boolean(edgeRestore && !edgeRestore.hidden),
        dockCount: document.querySelectorAll('.smb-dock').length,
        cues: cards.length,
        parsedPrimary: parsed.length,
        parsedSecondary: [...(panel?.querySelectorAll('.smb-secondary .migaku-token') || [])].length,
        parseAlert: panel?.querySelector('.smb-parser-alert:not([hidden])')?.textContent.trim() || '',
        timingLabels: timeButtons.map(button => button.textContent.trim()),
        timingWidths: timeButtons.map(button => Math.round(button.getBoundingClientRect().width)),
        timingStyle: timeButtons.map(timeStyle),
        migakuLanguage: document.getElementById('MigakuShadowDom')?.getAttribute('data-mgk-lang-selected') || '',
        video: video ? {
          paused: video.paused,
          currentTimeSeconds: Number(video.currentTime.toFixed(3)),
          readyState: video.readyState,
          audioDecodedBytes: video.webkitAudioDecodedByteCount ?? null,
          videoDecodedBytes: video.webkitVideoDecodedByteCount ?? null,
        } : null,
      };
    })()`
  });
  process.stdout.write(`${JSON.stringify(result?.result?.value || null, null, 2)}\n`);
} finally { socket.close(); }
