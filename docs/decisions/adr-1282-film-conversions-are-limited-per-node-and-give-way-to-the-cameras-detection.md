---
id: D1282
title: Film conversions are limited per node and give way to the cameras' detection
status: accepted
date: 2026-12-26
supersedes:
amends: D1261
applies-to:
  - packages/addon-media-library/src/converter/detection-guard.ts
  - packages/addon-media-library/src/converter/sessions.ts
  - packages/addon-media-library/src/converter/settings.ts
  - packages/types/src/pipeline/detection-load.ts
  - packages/types/src/capabilities/schemas/orchestrator-metrics.ts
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

The obvious signals mislead, and the first version of this guard used them:

- The time of an inference runs from the permit to the answer, so it holds the wait in the engine all
  cameras share. With one camera 50 ms, with three 90, and no film running. A guard that knows one
  normal for a camera ends a film because more cameras woke up.
- The runner reports the mean of a camera's last hundred frames. One hiccup stays in it for many readings,
  the frames an overloaded engine refuses pull it down, and the ones it never answers are not in it.
- The runner's queues keep only the newest frame. Their length is 2 at most for a camera, however
  overloaded the node is.
- The part of the frames that get no detection differs from camera to camera. Some always lose many. One that
  detects by itself skips frames and never asks the engine, and `droppedFrames` also counts frames skipped for motion.

## Decision

- **At most N conversions at once, 2 unless the operator says otherwise** (`maxConversions`). From
  three up, one person never holds the last slot, the rule of D1261. With one or two a person may hold
  them all, so a film moved from the phone to the TV starts at once. The next request is refused as
  `converter-busy`, with the limit it met in numbers: all slots, or this person's own, which says
  nothing about others. A device that changes its running film for another adds none and is never refused for a limit.
- **While films are converted, each camera is compared with itself, with the same cameras active.** Its
  normal is learned when no film has been converted for a minute, for each set of active cameras (D1309),
  and is kept in memory only. Slow is a mean time over 1.5 times the normal, over the active cameras
  together, or 20 % more of their frames without a detection than each of them normally has. A camera with no normal,
  or that did not ask the engine, is left out.
- **An engine that is asked and answers nothing, with no normal to compare with, refuses new conversions and
  never stops one.** After a restart it may still be loading.
- **What is judged is the difference between two readings**, ten seconds apart, of counters the runner keeps
  (`pipelineRunner.getAllCameraMetrics`: `inference`), on the same node. Unanswered is a timeout or a failure of the
  engine, not a frame it was never asked about. A reading
  counts only with new frames, the same cameras active at both ends, and something to compare with.
- **Three slow readings in a row refuse new conversions (`detection-busy`); three more stop the one
  that took its slot last, and so on, one at a time.**
- **It ends by itself** after three readings at 1.2 times the normal or less, with at most 10 % more frames
  lost. Between the two limits nothing changes. With no inference time to compare, nobody can say that it is over.
- **A reading that failed, or could not be judged, counts for neither side.** Five minutes of them end a
  hold. A node that runs no detection has no guard.
- **It reads also while nothing is converted**, or there would be no normal; not while conversion is
  switched off and no film is open.

Rejected: *slowing the newest conversion instead of stopping it*. It already runs at the lowest
priority and waits once a minute of film is ready, so all that is left to take away is the film itself, and
a film that stutters without a reason is worse than one that says why it stopped.

## Consequences

- Detection can be slow for about half a minute before new conversions wait, and about a minute
  before one is stopped.
- With cameras never seen active together without a film, only an engine that answers nothing is
  noticed. This is most likely just after a restart: a film opened at once is not judged until a minute without
  one has passed.
- A hold that began with a silent engine and no normal lasts up to five minutes after the engine answers again.
- The guard cannot tell why detection is slow. Something else that slows it while a film is converted
  stops the film too.
- The slot limit and the 1.5 were measured with an encode of the picture, which this addon does not do yet. A
  copy costs less. The limits on lost frames are chosen, not measured.
- The server, this addon, the library and the pipeline ship together: the contracts changed, and with a pipeline that does
  not count its inferences there is no guard (the log says so).

## Enforcement

`detection-guard.spec.ts` (more cameras, lost frames per camera, a silent engine, one hiccup, streaks, failed readings,
release), `faults-and-limits.spec.ts` (slots freed when the player closes, disappears, or the child
crashes; two starts for the last slot), `runner-shed-accounting.spec.ts` and
`runner-inference-stall.spec.ts` (what the runner counts), `media-transcode.addon.spec.ts` (the addon asks its own
node). No spec proves that real detection recovers: that needs a node under load.
