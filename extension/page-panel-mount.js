export function inspectCuePanel(platform = 'stremio') {
  const panel = document.getElementById('stremio-migaku-cue-browser');
  const cueCount = panel?.querySelectorAll('.smb-card').length || 0;
  return panel && cueCount > 0
    ? { ok: true, cueCount }
    : { ok: false, reason: `The subtitle browser was not inserted into ${platform === 'crunchyroll' ? 'Crunchyroll' : 'Stremio'}.` };
}

export function mainFrameInjectionResult(results) {
  if (!Array.isArray(results) || results.length === 0) return undefined;
  // Chrome can return results for more than one frame. The panel lives in the
  // Stremio top-level document; child-frame results are never panel status.
  const mainFrame = results.find((entry) => Number(entry?.frameId) === 0);
  return mainFrame?.result;
}

export async function mountAndVerifyCuePanel({ evaluate, mount, config, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  let mountResult = await evaluate(mount, [config], 'ISOLATED');
  let result = await evaluate(inspectCuePanel, [config.platform]);
  if (result?.ok) return preserveMountReason(result, mountResult);

  await wait(200);
  result = await evaluate(inspectCuePanel, [config.platform]);
  if (result?.ok) return preserveMountReason(result, mountResult);

  mountResult = await evaluate(mount, [config], 'ISOLATED');
  result = await evaluate(inspectCuePanel, [config.platform]);
  if (result?.ok) return preserveMountReason(result, mountResult);

  await wait(200);
  result = await evaluate(inspectCuePanel, [config.platform]);
  if (result?.ok) return preserveMountReason(result, mountResult);

  const platform = config.platform === 'crunchyroll' ? 'Crunchyroll' : 'Stremio';
  return {
    ok: false,
    reason: mountResult?.reason || result?.reason
      || `${platform} returned no page-injection status after a retry. Keep the ${platform} video open, then load the selected subtitles again.`,
  };
}

function preserveMountReason(result, mountResult) {
  if (!result.ok && mountResult?.reason) return { ...result, reason: mountResult.reason };
  return result;
}
