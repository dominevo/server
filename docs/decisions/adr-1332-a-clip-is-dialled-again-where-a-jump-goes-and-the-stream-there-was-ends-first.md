---
id: D1332
title: A clip is dialled again where a jump goes, and the stream there was ends first
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-clips/**
  - packages/addon-provider-hikvision/src/clips/**
covers:
  - packages/addon-provider-hikvision/src/clips/clip-stream-start.ts
  - packages/addon-provider-hikvision/src/clips/replay-lane.ts
  - packages/addon-pipeline/src/stream-broker/media-clips/opened-clip.ts
---

## Context

A clip stream only goes forward (D597), and a jump waited for its picture to arrive. One vendor delivers a
clip at 50 times its speed, so nobody noticed. Another one delivers it as fast as it plays (D605): a
jump of 40 s was 40 s of waiting, and a jump back was refused. That camera can begin a playback at a moment
(`Range: clock=`, measured in the feasibility note), but it plays one recording at a time, and one that nobody
ended blocks it until it gives up by itself.

- **A second `PLAY` in the open session.** Measured, and faster. The mux behind it cannot go back in time, the
  bytes already on their way belong to the old position, and a position the camera does not have ends the session.
- **A pool of sessions, or the new one before the old one is gone.** The camera answers 500.
- **`Rate-Control: no`.** Measured once, on one camera, at 3.97 times the speed and without loss. It would
  make many jumps shorter. It was measured without sound, and D605 asks for a measurement of its own first. Not used.

## Decision

`dialClipStream` takes `startMs`, and a provider that can begin there says `startsAnywhere` on every dial. The
stream says where it begins in `x-dominevo-clip-start-ms`. For a position that is not kept any more, that is over
3 s (`CLIP_JUMP_WAIT_MS`) before what has arrived, or that comes after the end, the hub ends the stream
at once, waits 200 ms for a further jump, and dials the last position. A provider answers a dial only
when the session before it is confirmed closed.

3 s is where both cost the same. A gap takes as long as it is on a source that sends at 1x; a dial takes about
1.3 s, and begins up to 2 s before the position.

A provider without `startsAnywhere` is waited for, as before. An older one drops the field it does not know.

## Consequences

- Every way out of a playback gives the camera back: an open that is given up ends its session, or waits for the
  answer to its `SETUP` to have a session to end. An ask whose peer has left leaves the queue. The stop of the addon
  is such a way out too, for streams, files and stills, and waits for it for 2.5 s: a runner is killed after 3 s when the whole hub
  or agent stops. Only a process that is killed before that, or a `SETUP` that is not answered in 2 s, loses its `TEARDOWN`.
- A jump that finds the camera taken by somebody else is `refused` with `busy`. The old stream is gone by then, so the
  clip stands still at its last picture, and a `resume`, a step or another jump dials again. That is no pause: the next jump
  plays by itself, unless a person had paused.
- The camera begins at a keyframe up to a few seconds before the second it is asked for and does not say
  which. The moments after a jump may be late by that much, and what is shown is never later than asked.
- The length of a clip is measured only by a stream from its start.
- The speeds are those of `getPlaybackOptions` (D612). A faster one is served at the fastest there is, and the
  `run` that answers it says so.
- A clip refused with `codec-unasked` stays open for 2 s for the same page, which asks its device and comes back.

## Enforcement

`clip-jump.spec.ts` counts streams that are open at the same time, `replay-slot-given-back.spec.ts` and
`clips-stop.spec.ts` every way out of a playback, `clip-stream-from-a-position.spec.ts` what the camera is asked for.
