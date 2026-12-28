# Stremio Migaku Bridge 0.0.8

**0.0.8:** Reads Torrentio torrent streams by info hash, including streams without a direct media URL. Fixes the subtitle panel being covered by Migaku's toolbar, keeps responsive cue text sizes stable between open/close and resizes, and resets Migaku-parsed state cleanly when retrying a parse.

Chromium extension for mining Stremio Web subtitles with Migaku. The extension reads the selected subtitle tracks, renders parsed subtitle cues in the player, captures the chosen cue's audio and frame, and hands the sentence to Migaku's card workflow. Migaku remains responsible for multilingual parsing and known/unknown word status.

## Requirements

- Chromium browser with Manifest V3, `tabCapture`, and `offscreen` support.
- Stremio Web with a playable stream and subtitle tracks.
- Migaku browser extension signed in and enabled.

Android and other Chromium browsers have not been verified for this release.

## Install

1. Download and extract `stremio-migaku-bridge-native-share.zip` from the release.
2. Open `chrome://extensions` (or the browser's equivalent extensions page) and enable Developer mode.
3. Choose **Load unpacked** and select the extracted folder.
4. Open a Stremio Web stream. Click the extension icon once when it shows the pointer overlay to enable recording for that tab.
5. Choose subtitle tracks and click **Start learning**.
6. Use the subtitle browser's controls to set its layout, size, and text size. Click **Mine sentence** on a cue to start the Migaku card workflow.

The bridge stores subtitle choices in extension storage. Selected cue audio and screenshots are handled in memory; the extension does not save them to local files.

## Language and parsing

The bridge sends the primary subtitle text to Migaku's parser using Migaku's selected learning language. It does not tokenize sentences or decide which words are known or unknown. The optional secondary subtitle is kept out of parsing to reduce work. If Migaku does not parse the cue list, use the retry action shown in the subtitle browser.

**Remove bracketed subtitle text** is on by default and can be changed in the subtitle-browser Settings menu. It removes balanced parenthesized and square-bracketed spans from primary text before Migaku parsing, on-screen display, and sentence capture. Secondary subtitle context is unchanged.

## Build and verify

```sh
npm test
npm run package:share
```

### Sync to an existing Chrome test session

For local development only, `scripts/sync-test-extension.ps1` updates an already-running Chrome session. It never launches Chrome, switches profiles, opens tabs, or navigates pages. It verifies the explicit user-data/profile path, CDP listener, Bridge ID/name, and Chrome-reported unpacked folder before copying; it retains a backup, checks package-file hashes, then reloads Bridge from the already-open Extensions tab.

Run from Windows after building the share package and opening `chrome://extensions` in the intended existing profile:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\sync-test-extension.ps1 `
  -SourceDir .\dist\shareable-native `
  -ExpectedUserDataDir '<confirmed Chrome user-data directory>' `
  -ExpectedProfileDirectory '<confirmed profile directory>' `
  -BridgeExtensionId '<Bridge extension ID shown in that profile>' `
  -ExpectedVersion 0.0.8 `
  -DebugPort 9225
```

The profile values are supplied locally and are not stored in the package or source defaults.

To keep an existing test profile current while editing, run the watcher from the project root in WSL:

```bash
rtk node scripts/watch-test-extension.mjs \
  --expected-user-data-dir '<confirmed Chrome user-data directory>' \
  --expected-profile-directory '<confirmed profile directory>' \
  --bridge-extension-id '<Bridge extension ID shown in that profile>' \
  --debug-port 9225
```

The watcher rebuilds and guarded-syncs/reloads Bridge after saves under `extension/` or changes to `package.json`. Refresh the Stremio tab to apply updated page scripts. Leave the watcher running during development; press Ctrl+C to stop it.

The release package is Native-only. It contains no Native Messaging host, debugger permission, profile-specific configuration, or account-specific extension ID. It includes the third-party media library and its license.

## Permissions and privacy

- `activeTab` and `scripting` inspect the active Stremio Web player.
- `storage` keeps subtitle and layout preferences in the browser.
- `tabCapture` and `offscreen` process cue media in memory.
- Optional HTTP(S) host access is requested for selected subtitle and media origins.

No browser profile, credentials, personal media, test cards, logs, or screenshots are included in the release archive. The card handoff depends on Migaku's existing in-page workflow and may change when Migaku updates its extension.
