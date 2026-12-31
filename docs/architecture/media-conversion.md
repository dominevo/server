---
title: Films a player cannot take as they are — the decision, the converter, the stream
covers:
  - packages/addon-media-transcode/**
  - packages/addon-media-library/src/stream-session.ts
  - packages/addon-media-library/src/stream-decision.ts
  - packages/addon-media-library/src/rn-app/use-player-stream.ts
  - packages/addon-media-library/src/rn-app/media-stream.ts
  - packages/addon-media-library/src/keyframe-index.ts
  - packages/types/src/capabilities/media-transcode.cap.ts
applies-to:
  - packages/addon-media-transcode/src/**
  - packages/addon-media-library/src/stream-session.ts
  - packages/addon-media-library/src/stream-decision.ts
last-verified: 2026-12-26
---

# Films a player cannot take as they are

Why it is like this: [D1261](../decisions/adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md);
the limit and the guard: [D1282](../decisions/adr-1282-film-conversions-are-limited-per-node-and-give-way-to-the-cameras-detection.md).

## Who does what

| Step | Where |
| --- | --- |
| The app names its player and asks `mediaLibrary.openStream` | the app |
| Original, stream, or refused, and why | `stream-decision.ts` (library) |
| Segment starts from the file's own tables | `keyframe-index.ts` (library) |
| The plan goes to `mediaTranscode.start` | `stream-session.ts` (library) |
| Slot, disk, token, lease, one end reason | `sessions.ts` (converter) |
| Whether the cameras' detection has room for it | `detection-guard.ts` (converter) |
| Which stretch is being copied, seeks, waiting | `conversion.ts` (converter) |
| One ffmpeg child, read at the player's pace | `runner.ts` (converter) |
| What the player reads | `stream-plane.ts` (converter) |

`original` means: play the file as today. The library never tells the app the path, and the converter
never judges a person: it asks `conversionSource`, and uses an answer for ten seconds. The library reads
accounts and the Media right at most five seconds late, so a title hidden stops a film within ten
seconds, a disabled account or a withdrawn right within about fifteen.

## The app

`use-player-stream.ts` asks by itself for a file the device never plays, and once with `failed:
'original'` after the player gave up on a file; a file that plays is never asked about. The playlist
covers the whole film, so positions on the stream are the film's own. Another sound track is another
stream. The app renews, closes on leaving or on a hand-over to a TV, and opens again where the picture
was when a stream ended or sleeps (once, until the new one loads). The stream carries no text: the
player of an iPhone and of a browser draws no subtitle file over a segmented stream either, so neither
is offered there. A browser that cannot play a segmented playlist by itself does not ask.

## The life of a stream

One per person and device; a new one replaces the old. `renewStream` every 15 s, or a segment asked
for, holds one of the slots: two, unless the setting says otherwise. From three up, one person never holds the last. After 45 s of silence the stream sleeps: no child, no files, the
address still works and a segment asked for wakes it if a slot is free. After 15 more minutes it
ends. Switching conversion off refuses new streams and lets the open ones end by themselves. End reasons are `MEDIA_STREAM_END_REASONS`; each stream logs `conversion ended` once.

## Giving way to detection

Every ten seconds the converter reads the counters of the cameras of its own node from the pipeline
runner, and judges what happened since the reading before. With no conversion for a minute, that is
the normal, for each camera and each set of active cameras: they share the engine, so more of them,
or heavier ones, are slower with no film to blame. While films are converted, three readings in a row over 1.5 times the
normal, or with 20 % more frames lost than those cameras normally lose, refuse new conversions as
`detection-busy`; three more end the newest stream with that reason, and so on. An engine that answers
nothing, with no normal known, only refuses new ones: after a restart it may still be loading. Three calm readings (1.2 times, 10 %) let
conversions start again. A sleeping stream that is asked for meanwhile stays asleep, and
`renewStream` says `waitingFor`. A reading that failed, had no new frames or other cameras than the one
before changes nothing; five minutes of them end a hold. Nothing is read while conversion is switched
off and no film is open. Without detection on the node, or with a pipeline too old to count, there is no guard.
The judging is `DetectionLoadWatch` (`packages/types/src/pipeline/detection-load.ts`), shared with the brake of the
[live conversions](data-planes.md) (D1293), which starts them reduced and refuses nobody. That one reads
every two seconds and goes by lost frames (D1309). The guard of the films pauses none: it refuses new ones, then ends the newest.

## Reading the logs

Every line has `itemId` and `sessionId`. `conversion started` says why and what happens to the sound;
`conversion first segment` how long the person waited; `conversion restarted` a seek; `conversion
refused` the numbers behind a refusal. The token is in no line, by a spec.

| The person sees | Look for |
| --- | --- |
| "Cannot play", at once | `conversion refused` with its `reason` |
| It starts and stops | `conversion ended`: `converter-failed` carries ffmpeg's own words, or the disk's error |
| "Busy" with few people watching | `conversion refused` with `of: person`: that person holds all they may, `ownLimit` |
| Refused or stopped for the cameras | `new conversions wait: detection is slower than normal` (`timesNormal`, `lost` against `normallyLost`), then `conversions may start again` |
| Detection slow, and nothing waits | `the load of the detection cannot be read` says why there is no guard |
| Every seek is slow | many `conversion restarted`; `conversion first segment` for the disk |
| `503` on every segment | `stream not served`: the library does not answer |

## Limits

5 GB for all streams together, and no start that would leave less than 10 % of the disk free. About
three minutes of film per stream are on the disk. The folder can be moved in the settings, to a full path;
the addon writes in, and at start empties, only `dominevo-conversion/<id of this hub>` inside it. Two hubs
may share a folder; a hub restored from a backup takes a new id (`hub-id.ts`), and what the old id left
there stays. A copy of the whole volume keeps the id: do not let such a copy share the folder. A folder
chosen earlier is emptied at the next start; if its disk is not there then, it is forgotten and what it
holds stays: delete it by hand. A folder with
anything in it that the addon did not write is left alone: `a folder for temporary films was left alone`
says which, and why; delete it by hand.

A shutdown waits 1.5 s: a child stuck in a read of a dead disk cannot be killed, and what it leaves goes
at the next start.

## Not built yet

Converting the picture, lower quality, subtitles inside the stream, TVs, files without keyframe
tables.
