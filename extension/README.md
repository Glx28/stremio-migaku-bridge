# Stremio Migaku Bridge 0.0.3 test build

Browser extension for Stremio Web subtitle browsing and Migaku sentence mining. This package contains the extension and its licensed media library only. It contains no browser profile, account credentials, personal media, test cards, logs, screenshots, Windows helper, or debugging connection.

## Requirements

- Chromium-based desktop browser with Manifest V3 `tabCapture` and `offscreen` support.
- Stremio Web with a playable stream and subtitles.
- Migaku browser extension signed in and enabled.

This is an owner test build, not the final v0.0.3 release. Desktop Chrome parsing, card persistence, Pixel 10 layout, Android Vivaldi, and Brave acceptance are still pending. v0.0.2 remains the public release. Browser APIs and stream codecs vary; audio capture requires a Chromium build that supports the listed APIs and a stream the browser can play.

## Install

1. Extract this archive to a folder.
2. Open `chrome://extensions` (or the equivalent Chromium extensions page) and enable Developer mode.
3. Choose **Load unpacked** and select the extracted folder.
4. In Chrome's Extensions menu, pin **Stremio Migaku Bridge** to the toolbar so its capture state stays visible.
5. Open a Stremio Web stream. When recording needs activation, the extension icon shows the supplied pixel-art finger cursor over the Native icon. Click the icon; it changes to the ready icon after capture starts for that tab.
6. Select subtitles and choose **Start learning**.
7. Use **More subtitle browser controls** in the panel header to set automatic, horizontal, or vertical layout, adjust panel size, and set separate subtitle-browser and on-screen caption sizes. Both sizes support an automatic reset; browser text can be increased up to 120px independently of the on-screen caption size.

Selected subtitle tracks are saved in extension storage. On a later page reload, opening the extension restores the saved tracks and opens the subtitle browser when permissions are available. Reopening the extension during the same session preserves the current browser instead of rebuilding the cue list. **Quick restore last session** reopens the browser or reloads saved tracks if no matching browser exists; it retries Migaku parsing only when the red alert is present. Migaku's initial parse watcher disconnects when the cue list is parsed. If Migaku does not parse the subtitles, the subtitle browser shows a red header alert with a **Retry Migaku parse** button. The bilingual on-screen captions sit slightly below Stremio's former subtitle position; turn off Stremio captions to avoid duplicate text.

The extension asks for access to the active Stremio tab. When a stream uses a separate media origin, Chromium may ask for optional permission to that origin. Grant only for streams you want to mine.

## Language handling

The bridge sends primary subtitle cues to Migaku Core using Migaku's selected learning language, then renders the token and word-status data returned by Migaku. It does not tokenize text or decide which words are known or unknown, and it does not block parsing based on a provider's possibly incorrect track-language label. Parsing starts for visible rows and the next cue up to eight seconds before it appears; secondary subtitles stay available for context without being parsed. The on-screen caption reuses the parsed cue markup. If Migaku does not return cue data, the panel shows a retry message.

## Privacy and implementation

- Subtitle preferences stay in the browser's extension storage.
- Captured cue audio and images are processed in memory for Migaku's card workflow; the extension does not write media to local files.
- No Native Messaging host, OS automation, DevTools/CDP, or account-specific configuration is included.
- Source code and the third-party media-library license are included in this archive.
