# Stremio Migaku Bridge 0.0.5

Chromium extension for mining Stremio Web subtitles with Migaku. The extension renders the active Migaku-parsed cue over the video and in its subtitle browser, captures the chosen cue's audio and frame, and hands the sentence to Migaku's card workflow. The on-video layer reuses the parsed cue DOM; it does not run a second parser. Migaku remains responsible for multilingual parsing and known/unknown word status.

## Requirements

- Chromium browser with Manifest V3, `tabCapture`, and `offscreen` support.
- Stremio Web with a playable stream and subtitle tracks.
- Migaku browser extension signed in and enabled.

Android and other Chromium browsers have not been verified for this release.

### Additional player support

Crunchyroll support is experimental. Native captions may not be exposed to the browser; use provider search or subtitle-file upload when that happens. Parsing, capture, and card-media persistence can vary by browser and episode. The bridge uses standard browser APIs and does not inspect private player APIs, DRM/license data, or media manifests.

## Install

1. Download and extract `stremio-migaku-bridge-0.0.5.zip` from the v0.0.5 GitHub release.
2. Open `chrome://extensions` (or the browser's equivalent extensions page) and enable Developer mode.
3. Choose **Load unpacked** and select the extracted folder.
4. Open a Stremio Web stream. Click the extension icon once when it shows the pointer overlay to enable recording for that tab.
5. Choose subtitle tracks and click **Start learning**.
6. Use the subtitle browser's controls to set its layout, size, and text size. Click **Mine sentence** on a cue to start the Migaku card workflow.

The on-video subtitle and cue browser share the same primary cue. Plain subtitle text appears immediately while Migaku initializes, then is replaced by Migaku's own parsed rendering without a second parse. The overlay clears between cues. The optional secondary track appears as context only and is not sent for parsing. The bridge stores subtitle choices in extension storage. Selected cue audio and screenshots are handled in memory; the extension does not save them to local files.

## Screenshots

Migaku word-card example:

![Migaku Chinese word card with definition, sentence, and video frame](assets/screenshots/migaku-word-card.png)

Stremio subtitle setup in a mobile Chromium browser, with Chinese as the learning track and English as the secondary track:

![Mobile subtitle setup with Chinese and English tracks](assets/screenshots/stremio-mobile-subtitle-setup.jpg)

Migaku-parsed Chinese cues in the mobile subtitle browser:

![Mobile Stremio subtitle browser showing Migaku-parsed Chinese cues](assets/screenshots/stremio-mobile-cue-browser.jpg)

## Language and parsing

The bridge sends the primary subtitle text to Migaku's parser using Migaku's selected learning language. It does not tokenize sentences or decide which words are known or unknown. The optional secondary subtitle is kept out of parsing to reduce work. If Migaku does not parse the cue list, use the retry action shown in the subtitle browser.

The **Remove bracketed subtitle text** setting is on by default. It removes balanced parenthesized or square-bracketed spans from the primary subtitle before parsing and sentence capture. Turn it off in Settings to keep those spans. Secondary subtitle text remains available as context and is not altered by this option.

## Build and verify

```sh
npm test
```

The release package is Native-only. It contains no Native Messaging host, debugger permission, profile-specific configuration, or account-specific extension ID. It includes the third-party media library and its license.

## Permissions and privacy

- `activeTab` and `scripting` inspect the active Stremio Web player.
- `storage` keeps subtitle and layout preferences in the browser.
- `tabCapture` and `offscreen` process cue media in memory.
- Optional HTTP(S) host access is requested for selected subtitle and media origins.

The subtitle picker can search Jimaku for Japanese subtitles and SubDL for subtitles in its supported languages. Searches happen only after you press the provider button. Add your own provider keys under **Provider API keys**; keys are stored in this browser profile and are not bundled with the extension. No-match results are expected for some streams. You can also load `.srt`, `.vtt`, `.ass`, or `.ssa` files. Provider downloads and manual uploads remain in memory until selected and loaded; no subtitle file is written to disk.

Provider references: [Jimaku API](https://github.com/Zielzy/M-Stream-Bridge) and [SubDL Developer API](https://subdl.com/developers).

No browser profile, credentials, personal media, test cards, logs, or screenshots are included in the release archive. The card handoff depends on Migaku's existing in-page workflow and may change when Migaku updates its extension.
