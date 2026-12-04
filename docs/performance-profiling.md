# Desktop performance profiling

`tools/profile-cdp.mjs` is a test-only, read-only Chromium profiler. It is not imported by the extension and uses no extension debugger permission. It samples renderer task/script/layout/heap metrics, long tasks, frames over 50 ms, sampled JavaScript functions, DOM counters, and Chrome process CPU time.

The sampler defaults to the confirmed Chrome test profile at `127.0.0.1:9223` and maximizes each target window before measuring. `tools/reload-test-extension.mjs`, `tools/audit-live-stremio.mjs`, `tools/inspect-profile-extensions.mjs`, and `tools/focus-confirmed-chrome.ps1` also maximize the existing test window; none launches another profile.

Run it from the browser host with remote debugging enabled:

```sh
node tools/profile-cdp.mjs --cdp http://127.0.0.1:9223 --target stremio --duration 30 --scenario scroll --label panel-scroll --bridge-version 0.0.3 --migaku-version 1.33.0.4
```

Run matching intervals for `idle`, `panel-open`, `scroll`, `migaku-parse`, and `status-filter`, keeping the same stream, cue list, window size, and Migaku version. Record the exact Migaku version in `--migaku-version`. `--scenario scroll` scrolls the subtitle list down and up, then restores its initial position. Compare `ScriptDuration`, `LayoutDuration`, long-task counts, >50 ms frame counts, process CPU deltas, and sampled function origins. The page renderer contains both extensions' content scripts; the sampled function origins help distinguish Bridge and Migaku work. Browser process CPU is whole-browser and can include other tabs.

`--target extension` profiles extension pages/service workers one target at a time; `--target all` samples all supported targets. Add `--target-url pages/player/index.html` to isolate Migaku Local Player. Target output contains only a shortened target ID, type, and origin; it omits page titles, query strings, hashes, and media URLs. The harness temporarily installs a read-only long-task/frame observer in the inspected page and removes it before disconnecting.

Use `--target-id <CDP-target-id>` for a single tab when the profile has duplicate Stremio pages; this avoids mixing a hidden/stale player into a visible-tab measurement.

For an apples-to-apples Migaku comparison, keep Migaku enabled and compare the same subtitle text/track in Stremio and Migaku Local Player or YouTube. Do not infer Migaku's isolated cost from the browser-wide process CPU number alone. Use Chrome Task Manager for process-level attribution; use the sampled script origins for renderer work attribution. Never use this harness in the shipped extension or to populate/submit cards.

## Minimum-work watching pipeline

For the 2,188-cue Ne Zha 2 stream, the best normal-playback path is:

1. Load and sort the cue records once; use indexed/binary lookup at playback time rather than rescanning the transcript every tick.
2. Keep secondary subtitle text available for display/card context, but never give it to Migaku's parser.
3. Keep primary cue shells connected for Migaku's delegated word events, but leave offscreen cue text empty. Mount and parse only visible rows, the active cue, and the next cue within the small preparse lead.
4. Prioritize the active cue; serialize Migaku requests and reuse that cue's rendered Migaku DOM in the on-screen overlay instead of parsing a duplicate sentence node.
5. Keep UI controls, track labels, timestamps, and secondary text outside Migaku parsing. Do not run a whole-track filter scan during ordinary playback.
6. Treat exact Migaku status filters as explicit expensive work: 2,188 cues / batch size 4 = 547 parser batches before retries. Reuse same-session cue parse results; show progress and let active playback work take priority.

The current implementation follows this direction: parser concurrency is one, ordinary parsing is visibility-driven, and the primary cue's Migaku-rendered DOM is reused for the overlay. All 2,188 row shells still remain in the DOM. Full row recycling is not a safe v0.0.3 shortcut: Migaku's live token click handling, cue filters, selection state, playback seeking, and variable-height parsed rows depend on connected cue elements. Consider variable-height virtualization only after measuring and adding explicit tests for Migaku popup clicks, scroll anchoring, selection/bookmarks, and return-to-current behavior.

### Ne Zha 2 desktop trace (2026-12-04)

Chrome 159.0.8154.6, Migaku 1.33.0.5, 8-second `scroll` scenario, same 2,188-cue page. An earlier mounted build sampled 6.672 seconds `TaskDuration`, 4.039 seconds `ScriptDuration`, 21 long tasks (maximum 713 ms), and 24 animation-frame gaps over 50 ms. After remounting the v0.0.3 build, the trace sampled 5.887 seconds `TaskDuration`, 1.220 seconds `ScriptDuration`, 43 long tasks (maximum 289 ms, p95 217 ms), and 28 gaps over 50 ms. The page had different numbers of mounted/parsed rows between runs, so this is directional evidence only, not a controlled before/after claim. Migaku's text walker appeared among the hottest sampled functions in both traces. Renderer CPU includes Stremio and both extensions; it does not isolate Migaku. Scroll remains visibly expensive and needs further profiling.

### Focused visible-tab sample (2026-12-04)

Chrome 159.0.8154.6, Migaku 1.33.0-earlyaccess.5, confirmed Ne Zha tab, maximized 2560×1440 window, 2,188 cues, 8-second scroll. The test-only profiler recorded 4.252s `TaskDuration`, 0.645s `ScriptDuration`, 0.177s layout, 0.227s style recalculation, 16 long tasks (max/p95 390ms), and 11 visible frame gaps above 50ms. 259 DOM nodes were added during the interval. Video remained paused; decoded audio bytes were zero. This is a current-build lag sample, not a v2 comparison. The page was scrolled back to its original position after measurement.
