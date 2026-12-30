---
id: D1330
title: A clip on the live protocol asks its provider for Opus, and the hub makes AAC of it only while somebody listens
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-clips/**
  - packages/addon-pipeline/src/stream-broker/recorded/clip-access.ts
covers:
  - packages/addon-pipeline/src/stream-broker/recorded/clip-kept-media.ts
---

## Context

The live protocol carries AAC only. A provider that streams a clip (D597) writes its sound in the codec the dial names, and the
dial knows `opus`, `pcmu` and `none` (D600), because the WebRTC view was the only one that asked. The camera's own file
mostly has AAC.

- **`aac` as one more word of the dial.** The sound would arrive ready. It has to be made in every provider and in the
  demuxer, and a provider of an earlier version refuses the word or answers without sound. The encoder would run for every
  clip, because the sound of a stream is chosen before its first byte and cannot be added when somebody turns it on.
- **`none`, and a new dial when somebody listens.** The camera would send the clip a second time, and one that sends a single
  clip at a time would drop the picture.
- **Opus, and an encoder here.** Every provider can do it today, and a recording with Opus already goes that way.

## Decision

A clip is dialled with `audio: opus`, whether or not somebody listens. `SoundReader`, the encoder of the recordings, makes AAC of
it while the clip plays at normal speed for somebody who listens. Nobody listens: no encoder on this side.

## Consequences

- The sound is encoded twice on its way, once by the provider and once here. A clip of a file (D575) is not: its AAC leaves
  as it is.
- Without an ffmpeg on the hub such a clip has no sound, and `clipInfo` says so (`failed`).
- Should `aac` join the dial for another reason, the reader takes AAC as it is, and only the word changes.
- The same feeder serves both views. For this one it keeps what it handed over in the last 3 s
  of viewing, 16 MB at most (`clip-kept-media.ts`), because every position and speed begins at a keyframe here; the WebRTC view keeps nothing.
