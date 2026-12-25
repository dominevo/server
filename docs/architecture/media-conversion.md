---
title: Films a player cannot take as they are — the decision, the converter, the stream
covers:
  - packages/addon-media-transcode/**
  - packages/addon-media-library/src/stream-session.ts
  - packages/addon-media-library/src/stream-decision.ts
  - packages/addon-media-library/src/keyframe-index.ts
  - packages/types/src/capabilities/media-transcode.cap.ts
applies-to:
  - packages/addon-media-transcode/src/**
  - packages/addon-media-library/src/stream-session.ts
  - packages/addon-media-library/src/stream-decision.ts
last-verified: 2026-12-25
---

# Films a player cannot take as they are

Why it is like this: [D1261](../decisions/adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md).

## Who does what

| Step | Where |
| --- | --- |
| The app names its player and asks `mediaLibrary.openStream` | the app |
| Original, stream, or refused, and why | `stream-decision.ts` (library) |
| Segment starts from the file's own tables | `keyframe-index.ts` (library) |
| The plan goes to `mediaTranscode.start` | `stream-session.ts` (library) |
| Slot, disk, token, lease, one end reason | `sessions.ts` (converter) |
| Which stretch is being copied, seeks, waiting | `conversion.ts` (converter) |
| One ffmpeg child, read at the player's pace | `runner.ts` (converter) |
| What the player reads | `stream-plane.ts` (converter) |

`original` means: play the file as today. The library never tells the app the path, and the converter
never judges a person: it asks `conversionSource`, and uses an answer for ten seconds.

## The life of a stream

One per person and device; a new one replaces the old. `renewStream` every 15 s, or a segment asked
for, holds one of the four slots. After 45 s of silence the stream sleeps: no child, no files, the
address still works and a segment asked for wakes it if a slot is free. After 15 more minutes it
ends. End reasons are `MEDIA_STREAM_END_REASONS`; each stream logs `conversion ended` once.

## Reading the logs

Every line has `itemId` and `sessionId`. `conversion started` says why and what happens to the sound;
`conversion first segment` how long the person waited; `conversion restarted` a seek; `conversion
refused` the numbers behind a refusal. The token is in no line, by a spec.

| The person sees | Look for |
| --- | --- |
| "Cannot play", at once | `conversion refused` with its `reason` |
| It starts and stops | `conversion ended`: `converter-failed` carries ffmpeg's own words |
| Every seek is slow | many `conversion restarted`; `conversion first segment` for the disk |
| `503` on every segment | `stream not served`: the library does not answer |

## Limits

5 GB for all streams together, and no start that would leave less than 10 % of the disk free. About
three minutes of film per stream are on the disk. The folder can be moved in the settings; the addon
writes in, and at start empties, only a folder of its own inside the chosen one.

## Not built yet

Converting the picture, lower quality, subtitles inside the stream, TVs, files without keyframe
tables.
