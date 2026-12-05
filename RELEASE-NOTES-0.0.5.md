# Stremio Migaku Bridge 0.0.5

## Changes

- Added **Remove bracketed subtitle text**, enabled by default. It removes balanced parenthesized and square-bracketed spans from primary subtitle text before Migaku parsing and sentence capture. Secondary subtitle context remains unchanged.
- Reordered Settings: text/layout/timing adjustments appear first; checkbox toggles appear at the bottom.
- Improved cue-browser layout, Migaku-rendered subtitle reuse, in-memory cue capture, player-specific subtitle handling, and saved subtitle restoration.
- Added experimental Crunchyroll caption/provider support and an experimental subtitle-alignment tool.
- Kept card creation on the active player tab by default.

## Verification and limits

- Automated suite: 212 tests pass.
- The 0.0.5 extension package contains only the extension, its third-party media library and license, and install/readme files. It contains no browser profile, provider keys, local logs, profiler output, or test screenshots.
- Crunchyroll, Android Vivaldi, and Brave remain experimental. Native captions can be unavailable to extensions, and card-media persistence is not verified across every player/browser combination.
- Whisper and Migaku Condensed Audio integration are not included in this release.

Install from the unpacked `stremio-migaku-bridge-0.0.5` folder using Chromium's **Load unpacked** option.
