#!/usr/bin/env node
// Read-only, privacy-safe snapshot of one Stremio test tab through CDP.
import { writeFile } from 'node:fs/promises';
const endpoint = String(process.argv[2] || 'http://127.0.0.1:9223').replace(/\/$/, '');
const targetId = String(process.argv[3] || '');
const screenshotPath = String(process.argv.find((argument) => argument.startsWith('--screenshot='))?.slice('--screenshot='.length) || '');
const viewportArg = String(process.argv.find((argument) => argument.startsWith('--viewport='))?.slice('--viewport='.length) || '');
const viewportMatch = viewportArg.match(/^(\d+)x(\d+)$/);
const emulatedViewport = viewportMatch ? { width: Number(viewportMatch[1]), height: Number(viewportMatch[2]) } : null;
const deviceScaleFactor = Number(process.argv.find((argument) => argument.startsWith('--dpr='))?.slice('--dpr='.length) || 1);
const openSettings = process.argv.includes('--open-settings');
const injectMobileViewport = process.argv.includes('--inject-mobile-viewport');
const restoreScrollTop = Number(process.argv.find((argument) => argument.startsWith('--scroll-top='))?.split('=')[1]);
const restoreScrollLiteral = Number.isFinite(restoreScrollTop) ? String(restoreScrollTop) : 'null';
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
  if (emulatedViewport) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: emulatedViewport.width,
      height: emulatedViewport.height,
      deviceScaleFactor,
      mobile: true,
      screenWidth: emulatedViewport.width,
      screenHeight: emulatedViewport.height,
    });
  }
  if (injectMobileViewport) {
    await send('Runtime.evaluate', { expression: `(() => {
      const meta = document.querySelector('meta[name="viewport"]') || document.createElement('meta');
      if (!meta.isConnected) { meta.name = 'viewport'; document.head.append(meta); }
      if (!meta.hasAttribute('data-bridge-responsive-test')) {
        meta.dataset.bridgeResponsiveOriginalPresent = String(meta.hasAttribute('content'));
        meta.dataset.bridgeResponsiveOriginal = meta.getAttribute('content') || '';
        meta.dataset.bridgeResponsiveTest = 'true';
      }
      meta.content = 'width=device-width, initial-scale=1';
      return meta.content;
    })()` });
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (openSettings) {
    await send('Runtime.evaluate', { expression: "document.querySelector('#stremio-migaku-player-toolbar [aria-label=\\\"Learning settings\\\"]')?.click()" });
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  const result = await send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const panel = document.querySelector('#stremio-migaku-cue-browser');
      const overlay = document.querySelector('#stremio-migaku-subtitle-overlay');
      const cards = [...(panel?.querySelectorAll('.smb-card') || [])];
      const primary = cards.map(card => card.querySelector('.smb-target')).filter(Boolean);
      const parsed = primary.filter(node => (node.classList.contains('-mgk-parsed-sentence')
        || node.classList.contains('-mgk-parsed-group'))
        && node.querySelector('.migaku-token[data-mgk-known-status]'));
      const video = [...document.querySelectorAll('video')]
        .sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height
          - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
      const list = panel?.querySelector('.smb-list');
      if (list && Number.isFinite(${restoreScrollLiteral})) list.scrollTop = ${restoreScrollLiteral};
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
      const currentCue = cards.find(card => card.dataset.current === 'true') || null;
      const cueTimes = card => [...(card?.querySelectorAll('.smb-time-jump') || [])]
        .map(button => button.textContent.trim());
      const currentCueBounds = currentCue?.getBoundingClientRect();
      const listBounds = list?.getBoundingClientRect();
      const returnButton = document.querySelector('#stremio-migaku-player-toolbar .smb-return');
      if (returnButton && ${process.argv.includes('--click-return') ? 'true' : 'false'}) returnButton.click();
      const followInput = document.querySelector('[aria-label="Follow playback"]');
      if (followInput && ${process.argv.includes('--restore-follow-off') ? 'true' : 'false'}) {
        followInput.checked = false;
        followInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return {
        title: document.title,
        appText: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 1200),
        links: [...document.querySelectorAll('a[href]')].filter((node) => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }).map((node) => ({
          label: (node.getAttribute('aria-label') || node.title || node.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80),
          path: new URL(node.href, location.href).pathname.slice(0, 100),
        })).filter((node) => node.label).slice(0, 30),
        pageControls: [...document.querySelectorAll('button,[role="button"]')]
          .filter((node) => {
            const rect = node.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          }).map((node) => ({
            label: (node.getAttribute('aria-label') || node.title || node.innerText || '').trim().slice(0, 70),
            disabled: Boolean(node.disabled),
          })).filter((node) => node.label).slice(0, 24),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          screenWidth: window.screen.width,
          screenHeight: window.screen.height,
          devicePixelRatio: window.devicePixelRatio,
          outerWidth: window.outerWidth,
          visualScale: window.visualViewport?.scale ?? null,
          meta: document.querySelector('meta[name="viewport"]')?.content || '',
        },
        panelVisible: Boolean(panel && !panel.hidden),
        onScreenSubtitles: overlay ? {
          visible: !overlay.hidden && getComputedStyle(overlay).display !== 'none'
            && getComputedStyle(overlay).visibility !== 'hidden',
          text: overlay.innerText.trim().slice(0, 180),
          language: overlay.querySelector('.smb-overlay-target')?.lang || '',
          tokenCount: overlay.querySelectorAll('.migaku-token').length,
          bounds: (() => { const rect = overlay.getBoundingClientRect(); return {
            x: Math.round(rect.x), y: Math.round(rect.y),
            width: Math.round(rect.width), height: Math.round(rect.height),
          }; })(),
        } : null,
        panelState: panel ? {
          hidden: panel.hidden,
          display: getComputedStyle(panel).display,
          visibility: getComputedStyle(panel).visibility,
          width: Math.round(panelRect.width),
          height: Math.round(panelRect.height),
          x: Math.round(panelRect.x),
          y: Math.round(panelRect.y),
          right: Math.round(panelRect.right),
          bottom: Math.round(panelRect.bottom),
          autoOpenRevision: panel.dataset.smbAutoOpenRevision || '',
          orientation: panel.dataset.layoutOrientation || '',
        narrowSide: panel.dataset.narrowSide || '',
        rowColumns: getComputedStyle(panel.querySelector('.smb-row')).gridTemplateColumns,
        } : null,
        settingsState: (() => {
          const menu = document.getElementById('stremio-migaku-player-settings');
          if (!menu || menu.hidden) return null;
          const rect = menu.getBoundingClientRect();
          return { x: Math.round(rect.x), y: Math.round(rect.y), right: Math.round(rect.right), bottom: Math.round(rect.bottom), width: Math.round(rect.width), height: Math.round(rect.height), scrollHeight: menu.scrollHeight, clientHeight: menu.clientHeight };
        })(),
        toolbarVisible: Boolean(toolbar && toolbar.dataset.visible === 'true'),
        edgeRestoreVisible: Boolean(edgeRestore && !edgeRestore.hidden),
        dockCount: document.querySelectorAll('.smb-dock').length,
        cues: cards.length,
        currentCueIndex: currentCue ? cards.indexOf(currentCue) : -1,
        currentCueTimes: cueTimes(currentCue),
        currentCueRect: currentCueBounds && listBounds ? {
          topRelativeToList: Math.round(currentCueBounds.top - listBounds.top),
          bottomRelativeToList: Math.round(currentCueBounds.bottom - listBounds.top),
        } : null,
        followPlayback: document.querySelector('[aria-label="Follow playback"]')?.checked ?? null,
        returnToCurrent: returnButton ? {
          hidden: returnButton.hidden,
          outOfSync: returnButton.dataset.outOfSync || 'missing',
        } : null,
        listScroll: list ? {
          top: Math.round(list.scrollTop),
          height: Math.round(list.clientHeight),
          total: Math.round(list.scrollHeight),
        } : null,
        parsedPrimary: parsed.length,
        primaryCueLanguage: panel?.querySelector('.smb-target')?.lang || '',
        primaryCueParseLanguage: panel?.querySelector('.smb-target')?.dataset.smbMigakuLanguage || '',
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
          bounds: (() => { const rect = video.getBoundingClientRect(); return {
            x: Math.round(rect.x), y: Math.round(rect.y),
            width: Math.round(rect.width), height: Math.round(rect.height),
          }; })(),
          audioDecodedBytes: video.webkitAudioDecodedByteCount ?? null,
          videoDecodedBytes: video.webkitVideoDecodedByteCount ?? null,
        } : null,
      };
    })()`
  });
  if (screenshotPath) {
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(screenshotPath, Buffer.from(screenshot.data, 'base64'));
  }
  process.stdout.write(`${JSON.stringify(result?.result?.value || null, null, 2)}\n`);
} finally {
  if (injectMobileViewport) await send('Runtime.evaluate', { expression: `(() => {
    const meta = document.querySelector('meta[data-bridge-responsive-test]');
    if (!meta) return;
    if (meta.dataset.bridgeResponsiveOriginalPresent === 'true') meta.setAttribute('content', meta.dataset.bridgeResponsiveOriginal);
    else meta.removeAttribute('content');
    delete meta.dataset.bridgeResponsiveTest;
    delete meta.dataset.bridgeResponsiveOriginalPresent;
    delete meta.dataset.bridgeResponsiveOriginal;
  })()` }).catch(() => {});
  if (emulatedViewport) await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  socket.close();
}
