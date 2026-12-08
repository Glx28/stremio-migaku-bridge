# Stremio Migaku Bridge 0.0.6

- Restores the bracket-removal setting and improves cue layout, timestamp seeking, parsing stability, and provider-key/assignment feedback.
- Uses Chromium's supported WebM/Opus recorder when available and reports Migaku queue blockers before capturing a sentence.
- The shareable Native package contains no profile data, provider keys, Native Messaging host, debugger permission, or account-specific extension ID.
- Automated suite: 183 tests pass. Live one-button Migaku card creation was confirmed; cards reopened from Memory with screenshot and playable audio intact. Temporary verification cards were deleted after confirmation.
- Verified on the confirmed Chrome profile with Migaku Early Access, including Stremio playback-state restoration, subtitle refresh/reopen, and Crunchyroll Japanese Jimaku cues. Physical Android and Raspberry Pi coverage are not verified.

See `README.md` for installation and compatibility details. The bundled Mediabunny license is in `extension/vendor/MEDIABUNNY-LICENSE.txt`.
