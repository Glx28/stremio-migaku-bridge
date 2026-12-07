(() => {
  const migakuGroupSelector = '.migaku-sentence-group,.migaku-sentence';
  const bridgeSubtitleSelector = '.smb-target,.smb-overlay-target,#MigakuShadowDom';
  const restorePlainText = (root) => {
    if (!root?.querySelectorAll) return;
    const tokens = [...root.querySelectorAll('.migaku-token')];
    if (root.matches?.('.migaku-token')) tokens.unshift(root);
    for (const token of tokens) {
      const surface = token.querySelector('.migaku-surface')?.textContent;
      if (typeof surface === 'string') token.replaceWith(document.createTextNode(surface));
    }
    root.querySelectorAll('.migaku-reading,.migaku-spacer,.migaku-ruby,.migaku-translation')
      .forEach((node) => {
        if (node.classList.contains('migaku-ruby')) node.replaceWith(...node.childNodes);
        else node.remove();
      });
  };
  const suppressAppMigakuGroups = (root) => {
    if (root?.nodeType !== 1 || root.closest(bridgeSubtitleSelector)) return;
    const groups = [];
    if (root.matches(migakuGroupSelector)) groups.push(root);
    groups.push(...root.querySelectorAll(migakuGroupSelector));
    for (const group of groups) {
      if (group.closest(bridgeSubtitleSelector)) continue;
      group.dataset.smbIgnoreMigaku = 'true';
      group.classList.add('notranslate');
      group.setAttribute('translate', 'no');
      restorePlainText(group);
      group.classList.remove('migaku-sentence-group', 'migaku-sentence');
      for (const name of [...group.classList]) {
        if (name.startsWith('-mgk-') && name !== '-mgk-processed') group.classList.remove(name);
      }
    }
  };
  const restoreAddedNode = (root) => {
    if (root?.nodeType !== 1) return;
    const boundary = root?.closest?.('[data-smb-ignore-migaku]');
    if (boundary) restorePlainText(root);
    else suppressAppMigakuGroups(root);
  };
  const migakuScopeObserver = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.matches(migakuGroupSelector)) suppressAppMigakuGroups(record.target);
        continue;
      }
      for (const node of record.addedNodes) restoreAddedNode(node);
    }
  });
  migakuScopeObserver.observe(document, {
    attributes: true, attributeFilter: ['class'], childList: true, subtree: true,
  });
  const processExistingGroups = () => {
    if (document.documentElement) suppressAppMigakuGroups(document.documentElement);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', processExistingGroups, { once: true });
  else processExistingGroups();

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
