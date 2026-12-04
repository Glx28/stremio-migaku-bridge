# Migaku Whisper bridge prototype (test only)

## Finding

Inspected the installed Migaku 1.33.0.5 extension read-only. Its video feature obtains a host-specific audio `Blob`, asks Migaku's own authenticated code to transcribe it, parses the returned SRT, inserts a generated subtitle track, and caches the result by media/language. Local Player obtains audio from its own player element; YouTube and Bilibili use Migaku-owned capture/download adapters.

The transcription path is not currently callable by the Stremio Bridge. Migaku's manifest has no `externally_connectable` entry, and its extension source contains no `onMessageExternal` receiver. The generation operation is registered within Migaku's own extension runtime and requires a Migaku Firebase ID token. The internal HTTP service is not a supported integration surface, so this prototype does not call it or extract credentials.

The source also shows a useful compatible boundary: provide a complete in-memory audio `Blob` plus the selected Migaku language, then let Migaku own authenticated transcription, SRT generation, caching, and generated-track insertion. Stremio's tab capture is the candidate audio provider, but its WebM/Opus recording is not proven compatible with Migaku's Local Player audio input. A vendor-free end-to-end call cannot be claimed until Migaku exposes its own generation action to the Stremio page or the ordinary page relay.

## Prototype

`adapter.js` models only that boundary. It passes an ephemeral Blob URL and language to an injected Migaku-owned sender, then revokes the URL. `mock-sender.js` stands in for an authorized Migaku sender and returns a small Chinese SRT fixture. Tests verify lifecycle and cue parsing; they do not call Migaku or a network service.

Run from the bridge checkout:

```sh
node --test experiments/whisper-prototype/prototype.test.mjs
```

## Next live experiment

Use a Chinese-spoken Stremio stream with browser-audible audio. Capture a short in-memory audio `Blob` from the active tab, then use Migaku's already-open native Generate Subtitles action if it can accept page-provided audio. Verify a generated Chinese track appears. Do not use Sintel, send audio to the private transcription endpoint, or report the mock SRT as Whisper output.
