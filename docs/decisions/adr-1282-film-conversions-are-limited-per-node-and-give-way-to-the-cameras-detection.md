---
id: D1282
title: Film conversions are limited per node and give way to the cameras' detection
status: accepted
date: 2026-12-26
supersedes:
amends: D1261
applies-to:
  - packages/addon-media-transcode/src/detection-guard.ts
  - packages/addon-media-transcode/src/sessions.ts
  - packages/addon-media-transcode/src/settings.ts
---

## Context

[D1261](./adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md)
let four streams convert at once. That number came from the cost of a copy and looked at nothing
else on the machine. Detection must not slow down because somebody watches a film.

Measured on a hub whose graphics chip decodes, scales and encodes the film and also runs detection,
30 s a run, one to three active cameras:

| Conversions | Inference ms, mean (max) | Longest queue |
| --- | --- | --- |
| none | 51 (54) | 0 |
| 1 at 1080p | 56 (65) | 0 |
| 2 at 1080p | 66 (73) | 1 |
| 1 at 4K | 57 (59) | 1 |
| 2 at 4K | 60 (67) | 0 |

Two do not make detection queue there. Another machine, or more cameras, can be different, so the
number alone does not protect anything.

The obvious signal misleads: the runner's mean inference time over its cameras changes when a camera
with a slower model wakes up, and it includes the old numbers of cameras at rest. A film would be
stopped because another camera woke up.

## Decision

- **At most N conversions at once, 2 unless the operator says otherwise** (`maxConversions`). One
  person never takes the last slot, unless there is only one: the rule of D1261, for any N. The next request is
  refused as `converter-busy`, with the slots as numbers only: nobody learns who watches, or what.
- **While films are converted, each camera is compared with itself**: its inference time now against
  its own when no film had been converted for a minute. Slow is more than 1.5 times that, over the active
  cameras together, or more than five frames waiting. The numbers are read from the runner of the same node
  (`pipelineRunner.getAllCameraMetrics`) every ten seconds; the normal is kept in memory only.
- **Three slow readings in a row refuse new conversions (`detection-busy`); three more stop the one
  that took its slot last, and so on, one at a time.** A device that changes its running film for another adds none
  and is not made to wait.
- **It ends by itself** after three readings at 1.2 times the normal or less, with two frames waiting
  at most. Between the two limits nothing changes.
- **A failed reading counts for neither side.** Five minutes without any end a hold: a node that runs
  no detection has no guard.

Rejected: *slowing the newest conversion instead of stopping it*. It already runs at the lowest
priority and waits once a minute of film is ready, so all that is left to take away is the film itself, and
a film that stutters without a reason is worse than one that says why it stopped.

## Consequences

- One person with two devices is refused the second film at the default of 2. Raising the number to 3 allows it.
- Detection can be slow for about half a minute before new conversions wait, and about a minute
  before one is stopped: a camera's own number is a mean of its last hundred inferences.
- A camera first seen while a film is converted has no normal yet: it counts for the queue only.
- The guard cannot tell why detection is slow. Something else that slows it while a film is converted
  stops the film too.
- The limits were measured with an encode of the picture, which this addon does not do yet. A copy
  costs less.

## Enforcement

`detection-guard.spec.ts` (thresholds, streaks, a camera that wakes up, failed readings, release),
`faults-and-limits.spec.ts` (slots freed when the player closes, disappears, or the child crashes),
`media-transcode.addon.spec.ts` (the addon asks its own node). No spec proves that real detection
recovers: that needs a node under load.
