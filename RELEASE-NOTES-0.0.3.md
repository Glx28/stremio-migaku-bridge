# Stremio Migaku Bridge 0.0.3

First public v0.0.3 release. Desktop card-media persistence and additional browser/device acceptance checks remain open; see Verification status below.

## Included

- Migaku-native cue parsing, lazy visible-row parsing, active-cue priority, and Migaku-based filters and word status.
- Responsive subtitle browser and player controls, including compact horizontal cue timing, long-press selection, and bulk bookmarks.
- Chinese/Japanese subtitle provider search through Jimaku and SubDL, plus in-memory subtitle file upload.
- In-memory cue audio and screenshot handoff to Migaku; audio MIME type and filename stay aligned for WebM and Ogg recordings.
- More generous cue capture window: 4 seconds before and 6 seconds after the subtitle interval, bounded to retain the full cue.
- Larger 28px `mm:ss` cue timestamps, grouped in a 128px right-side stack with the cue action; bulk bookmarks can now be removed as well as added.
- Provider subtitle downloads decode UTF-16 files consistently with manual uploads and reject redirects that could forward provider credentials.
- Narrow touch popups keep controls within the viewport and use 44px targets with tap feedback.

## Verification status

- Automated suite: 130 tests pass.
- Package: unpacked Chrome extension and ZIP generated from the same `extension/` source.
- Confirmed desktop Chrome profile: saved Chinese primary and English secondary tracks restored; 2,188-cue browser and Migaku parsing (`zh`, primary parsed, secondary unparsed) observed. Browser stayed maximized.
- Timestamp/action layout updated and covered by CSS contract tests. The final 28px revision was packaged and reloaded into Chrome; after the reload, the existing fullscreen player did not restore the subtitle panel, so final live visual appearance still needs owner review.
- Not yet proven: a newly created card reopened with playable sentence audio and its matching image; Android/Brave compatibility; Whisper or Condensed Audio integration.

Install the unpacked extension from the extracted `stremio-migaku-bridge-0.0.3` folder. Keep v0.0.2 available as the prior release.
