# Condensed Audio prototype (test-only)

This spike checks the Stremio-side media work needed to create a condensed cue track. It is not connected to the packaged extension and does not call Migaku's private Core Host messages.

## What the official Migaku implementation does

The installed Migaku 1.33.0.5 source in this test profile builds time ranges from its target subtitles using its own language-aware `Cc(...)` sentence eligibility check, applies configured before/after padding, merges adjacent ranges, and reports total condensed duration. The Local Player path obtains audio from the selected audio-track URL or current video file; YouTube obtains audio through Migaku's audio-capture/download path. It then sends source chunks plus interval pieces to Core Host messages `coreHostMsg--addCondensedSourceChunk` and `coreHostMsg--createCondensedAudio`; Core Host uses its FFmpeg sandbox and caches/downloads the result.

The Stremio bridge can supply subtitle timings and capture short cue clips. It does not have the complete source soundtrack as an in-memory `AudioBuffer`, nor a verified Migaku receiver for those Core Host operations. The visible `CondensedAudio` control is part of Migaku's own player toolbar; no open Migaku Player or YouTube tab was available for a live UI run in this profile. Reusing the actual Migaku action therefore remains unproven.

## Working isolated prototype

`plan.mjs` accepts cue eligibility only as an explicit boolean supplied by Migaku; it does not detect a language, tokenize text, or guess which subtitle cues to include. It creates padded/merged intervals. `render-wav.mjs` cuts those intervals from a decoded source buffer and produces an in-memory PCM WAV Blob. A future adapter could use Stremio's direct source extractor to build the full audio buffer, then hand the result into Migaku through an authorized existing receiver if one is verified.

Run the synthetic audio/interval checks:

```sh
npm test --prefix experiments/condensed-audio-prototype
```

This validates the interval planner and PCM writer only. It does not prove compatibility with Migaku's Core Host, the real Stremio stream source, or Migaku's exact private gap/padding configuration.
