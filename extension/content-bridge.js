(() => {
  const captureEvent = 'stremio-addon-bridge:capture';
  const resultEvent = 'stremio-addon-bridge:capture-result';
  const listenerKey = '__stremioAddonBridgeCaptureListener';
  const routeTimerKey = '__stremioAddonBridgeRouteTimer';

  const oldListener = globalThis[listenerKey];
  if (oldListener) document.removeEventListener(captureEvent, oldListener);
  if (globalThis[routeTimerKey]) clearInterval(globalThis[routeTimerKey]);

  const dispatchResult = (requestId, response) => {
    document.dispatchEvent(new CustomEvent(resultEvent, {
      detail: JSON.stringify({ requestId, ...response }),
    }));
  };

  const listener = (event) => {
    if (typeof event.detail !== 'string') return;
    let request;
    try { request = JSON.parse(event.detail); } catch { return; }
    if (!/^[0-9a-f-]{36}$/i.test(request?.requestId || '')
      || !Number.isFinite(request?.startMs) || !Number.isFinite(request?.endMs)
      || request.endMs < request.startMs || typeof request?.cueText !== 'string'
      || request.cueText.length > 5000) return;

    const runtime = globalThis.chrome?.runtime;
    if (!runtime?.id || typeof runtime.sendMessage !== 'function') {
      dispatchResult(request.requestId, {
        ok: false,
        error: 'Bridge disconnected. Reopen the Stremio Addon Bridge panel, then retry.',
      });
      return;
    }

    Promise.resolve().then(() => runtime.sendMessage({
      type: 'capture-active-cue',
      requestId: request.requestId,
      startMs: request.startMs,
      endMs: request.endMs,
      cueText: request.cueText,
    })).then((response) => {
      dispatchResult(request.requestId, response || { ok: false, error: 'Bridge returned no capture result.' });
    }).catch((error) => {
      dispatchResult(request.requestId, {
        ok: false,
        error: error?.message || 'Bridge could not capture this sentence.',
      });
    });
  };

  globalThis[listenerKey] = listener;
  document.addEventListener(captureEvent, listener);

  // Crunchyroll switches episodes through SPA navigation without reloading
  // the content script. Remove every stale panel immediately so an old
  // episode's cue list or subtitle overlay cannot cover the new player.
  let stalePath = '';
  let previousPath = location.pathname;
  const invalidateStaleCrunchyrollRows = () => {
    if (location.hostname !== 'www.crunchyroll.com') return;
    const routeChanged = location.pathname !== previousPath;
    if (routeChanged) previousPath = location.pathname;
    const panels = [...document.querySelectorAll('#stremio-migaku-cue-browser')];
    if (!panels.length || stalePath === location.pathname) return;
    const stale = panels.filter((panel) => {
      const sourcePath = String(panel.dataset.smbSourcePagePath || '');
      // Panels without an owning route may still be mounting. Retire those
      // only after an observed SPA route transition.
      return sourcePath ? sourcePath !== location.pathname : routeChanged;
    });
    if (!stale.length) return;
    stalePath = location.pathname;
    for (const panel of stale) {
      try { panel.__stremioCleanup?.(); } catch { /* Detached panels must not block route cleanup. */ }
      const host = panel.closest?.('#stremio-migaku-player-ui');
      if (host) host.remove();
      else panel.remove();
    }
    if (!panels.some((panel) => !stale.includes(panel))) {
      clearInterval(globalThis.__stremioMigakuCueTimer);
    }
  };
  invalidateStaleCrunchyrollRows();
  globalThis[routeTimerKey] = setInterval(invalidateStaleCrunchyrollRows, 400);
})();
