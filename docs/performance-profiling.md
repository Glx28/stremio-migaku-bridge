# Desktop performance profiling

## Keep an unpacked test extension current

`tools/sync-test-extension.mjs` copies this checkout's `extension/` files into an already-loaded unpacked-extension folder, then reloads that extension through its existing loopback CDP session. It never launches or replaces a browser profile, changes extension storage, or reloads the player tab.

```sh
node tools/sync-test-extension.mjs --destination <existing-unpacked-folder> --cdp http://127.0.0.1:9225 --extension-id <installed-extension-id>
```

Add `--watch` to poll for finished source edits and sync/reload automatically. Content-script changes still need a player-tab refresh when playback can be interrupted safely. Use the helper only against a development browser and an unpacked extension.

`tools/profile-cdp.mjs` is a test-only, read-only Chromium profiler. It is not imported by the extension and uses no extension debugger permission. It samples renderer task/script/layout/heap metrics, long tasks, frames over 50 ms, sampled JavaScript functions, DOM counters, and Chrome process CPU time.

The sampler defaults to a local development browser at `127.0.0.1:9223` and maximizes each target window before measuring. `tools/reload-test-extension.mjs`, `tools/audit-live-stremio.mjs`, `tools/inspect-profile-extensions.mjs`, and `tools/focus-chrome-test-window.ps1` also maximize an existing test window; none launches another profile.

Run it from the browser host with remote debugging enabled:

```sh
node tools/profile-cdp.mjs --cdp http://127.0.0.1:9223 --target stremio --duration 30 --scenario scroll --label panel-scroll --bridge-version 0.0.3 --migaku-version 1.33.0.4
```

Run matching intervals for `idle`, `panel-open`, `scroll`, `migaku-parse`, and `status-filter`, keeping the same stream, cue list, window size, and Migaku version. Record the exact Migaku version in `--migaku-version`. `--scenario scroll` scrolls the subtitle list down and up, then restores its initial position. Compare `ScriptDuration`, `LayoutDuration`, long-task counts, >50 ms frame counts, process CPU deltas, and sampled function origins. The page renderer contains both extensions' content scripts; the sampled function origins help distinguish Bridge and Migaku work. Browser process CPU is whole-browser and can include other tabs.

`--target extension` profiles extension pages/service workers one target at a time; `--target all` samples all supported targets. Add `--target-url pages/player/index.html` to isolate Migaku Local Player. Target output contains only a shortened target ID, type, and origin; it omits page titles, query strings, hashes, and media URLs. The harness temporarily installs a read-only long-task/frame observer in the inspected page and removes it before disconnecting.

Use `--target-id <CDP-target-id>` for a single tab when the profile has duplicate Stremio pages; this avoids mixing a hidden/stale player into a visible-tab measurement.

For an apples-to-apples Migaku comparison, keep Migaku enabled and compare the same subtitle text/track in Stremio and Migaku Local Player or YouTube. Do not infer Migaku's isolated cost from the browser-wide process CPU number alone. Use Chrome Task Manager for process-level attribution; use the sampled script origins for renderer work attribution. Never use this harness in the shipped extension or to populate/submit cards. Keep profiler output, screenshots, URLs, and media-specific traces in ignored local `artifacts/`; do not commit them.

## Minimum-work watching pipeline

For a long subtitle track, the minimum-work playback path is:

1. Load and sort the cue records once; use indexed/binary lookup at playback time rather than rescanning the transcript every tick.
2. Keep secondary subtitle text available for display/card context, but never give it to Migaku's parser.
3. Keep primary cue shells connected for Migaku's delegated word events, but leave offscreen cue text empty. Mount and parse only visible rows, the active cue, and the next cue within the small preparse lead.
4. Prioritize the active cue; serialize Migaku requests and reuse that cue's rendered Migaku DOM in the on-screen overlay instead of parsing a duplicate sentence node.
5. Keep UI controls, track labels, timestamps, and secondary text outside Migaku parsing. Do not run a whole-track filter scan during ordinary playback.
6. Treat exact Migaku status filters as explicit expensive work. Reuse same-session cue parse results; show progress and let active playback work take priority.

The current implementation follows this direction: parser concurrency is one, ordinary parsing is visibility-driven, and the primary cue's Migaku-rendered DOM is reused for the overlay. Cue elements remain connected because Migaku token events, filters, selection, seeking, and variable-height parsed rows depend on them. Consider row virtualization only after measuring the browser and testing Migaku popup clicks, scroll anchoring, selection/bookmarks, and return-to-current behavior.
