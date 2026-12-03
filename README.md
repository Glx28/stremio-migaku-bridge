# Stremio Migaku Bridge

An installable Chromium extension that brings Migaku-powered subtitle browsing and one-button sentence mining to Stremio Web.

The bridge shows Stremio subtitles on screen and in a subtitle browser, asks Migaku to parse the primary subtitle track, and uses Migaku's word status when selecting a mining target. **Mine sentence** captures the selected cue's audio and a matching screenshot, then asks Migaku Memory to create the sentence card.

## Screenshots

Migaku word-card example:

![Migaku Chinese word card with definition, sentence, and video frame](assets/screenshots/migaku-word-card.png)

Stremio subtitle setup in a mobile Chromium browser, with Chinese as the learning track and English as the secondary track:

![Mobile subtitle setup with Chinese and English tracks](assets/screenshots/stremio-mobile-subtitle-setup.jpg)

Migaku-parsed Chinese cues in the mobile subtitle browser:

![Mobile Stremio subtitle browser showing Migaku-parsed Chinese cues](assets/screenshots/stremio-mobile-cue-browser.jpg)

## Requirements

- A desktop Chromium browser with Manifest V3, `tabCapture`, and `offscreen` support. Chrome is the tested browser; compatibility with other Chromium browsers depends on their extension APIs.
- Stremio Web playing a stream with a readable timed subtitle track.
- The Migaku browser extension installed, signed in, enabled, and configured for the subtitle language.
- A language supported by Migaku. The bridge does not tokenize text or determine known/unknown words itself.

Android browsers have not been verified for this release. Firefox and the native Stremio desktop/mobile apps are not supported by this extension build.

## Install from the 0.0.1 release

1. Download `stremio-migaku-bridge-0.0.1.zip` from the GitHub release and extract it to a folder.
2. Open `chrome://extensions` (or the equivalent page in your Chromium browser) and enable **Developer mode**.
3. Choose **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Pin **Stremio Migaku Bridge** to the toolbar.
5. Open a playable Stremio Web stream. If the extension icon shows the pointing-hand cue, click it to enable audio capture for that tab.
6. Choose the primary subtitle track and click **Start learning**. Select an optional secondary track for display or card context.
7. Click a parsed subtitle word to open Migaku. Use **Mine sentence** on a cue to capture audio and screenshot and create its Migaku sentence card.

The first use of a media host may trigger a browser permission prompt. Grant access only for the stream you intend to use. Turn off Stremio's own captions if you want to avoid seeing both subtitle layers.

## Features

- Migaku parsing and word status in the on-screen subtitle and subtitle browser.
- Primary and optional secondary subtitle tracks.
- Cue seeking, playback following, timing adjustment, and layout/size controls.
- One-button sentence mining with cue audio and screenshot attached to the Migaku card workflow.
- Quick restore of the selected subtitle tracks and subtitle browser after reopening the page.
- Chinese, French, Japanese, and other languages supported by Migaku; Migaku's selected learning language controls parsing.

## Privacy and permissions

- No telemetry, analytics, or account-specific configuration.
- Subtitle preferences are stored in the browser extension's local storage.
- Subtitle text is sent to Migaku for its parser and word-status display. On a mining action, the selected word and sentence, captured cue audio, and screenshot are handed to Migaku Memory's card workflow.
- Audio and screenshots are processed in memory; the extension does not write captured media to local files.
- The extension requests access to Stremio Web and Migaku Memory. It can request optional access to a stream's media origin when needed for playback capture.
- This project contains no browser profile, credentials, personal media, cards, logs, machine-specific paths, Native Messaging host, CDP/debugger permission, or Windows-only helper.

## Compatibility note

Migaku's card workflow is reached through a page event used by the installed Migaku Memory application; Migaku does not document this as a third-party API. A Migaku update may change or remove it. The extension does not modify Migaku's extension. If Migaku's workflow changes, the bridge may need an update.

Audio capture also depends on browser support and the stream format. Some DRM, HLS/DASH, unusual codecs, or provider restrictions can prevent capture even when video playback works.

## Install from source

Download or clone this repository, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the `extension/` directory.

## License

Project code is MIT licensed. The bundled Mediabunny library has its own license in `extension/vendor/MEDIABUNNY-LICENSE.txt`.
