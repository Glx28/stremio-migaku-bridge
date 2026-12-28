# Stremio Migaku Bridge 0.0.8

- Reads Torrentio torrent streams by info hash and file index, even when Stremio does not provide a direct media URL. This fixes Bridge stream detection for the Torrentio playback path.
- Keeps the subtitle panel above Migaku's in-page toolbar, stabilizes responsive cue text sizes, and clears stale parsed state before retrying a Migaku parse.
- Automated suite: 189 tests pass. Live check used Stremio Web with Torrentio on Assassination Classroom season 1 episode 2; the selected stream played, subtitle tracks were available, and the Bridge read the active stream.

## 0.0.7

- Fixes the subtitle panel being covered by Migaku's in-page toolbar: the Bridge UI now stacks above Migaku's layer, while Migaku dictionary popups stay above the rest of the page.
- Keeps responsive cue text sizes stable so cues no longer change size between mounting, opening, closing, and resizing the subtitle browser.
- Retry Migaku parse now clears leftover parsed-sentence markers before re-parsing, so a retried cue cannot claim parsed state while showing plain text.
- Renders Migaku token metadata the way Migaku's native token markup does: tracking, secondary, and frequency data are written only when Migaku supplies them, and Migaku's blacklisted marker is preserved instead of dropped.
- Normalizes Migaku language codes that use underscore separators (for example `fr_FR`) so the Migaku display settings and per-language display preferences match French and other regional language selections.
- Automated suite: 188 tests pass. Live browser behavior was not re-verified for this maintenance release; Migaku's own in-page gating and popup placement cannot be exercised from the automated suite.

## 0.0.6

- Restores the bracket-removal setting and improves cue layout, timestamp seeking, parsing stability, and provider-key/assignment feedback.
- Uses Chromium's supported WebM/Opus recorder when available and reports Migaku queue blockers before capturing a sentence.
- The shareable Native package contains no profile data, provider keys, Native Messaging host, debugger permission, or account-specific extension ID.
- Automated suite: 183 tests pass. Live one-button Migaku card creation was confirmed; cards reopened from Memory with screenshot and playable audio intact. Temporary verification cards were deleted after confirmation.
- Verified on the confirmed Chrome profile with Migaku Early Access, including Stremio playback-state restoration, subtitle refresh/reopen, and Crunchyroll Japanese Jimaku cues. Physical Android and Raspberry Pi coverage are not verified.

See `README.md` for installation and compatibility details. The bundled Mediabunny license is in `extension/vendor/MEDIABUNNY-LICENSE.txt`.
