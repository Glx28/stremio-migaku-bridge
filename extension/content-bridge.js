(() => {
  const captureEvent = 'stremio-addon-bridge:capture';
  const resultEvent = 'stremio-addon-bridge:capture-result';
  const listenerKey = '__stremioAddonBridgeCaptureListener';

  const oldListener = globalThis[listenerKey];
  if (oldListener) document.removeEventListener(captureEvent, oldListener);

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
})();
