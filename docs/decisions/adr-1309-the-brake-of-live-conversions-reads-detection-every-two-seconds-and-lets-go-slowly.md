---
id: D1309
title: The brake of live conversions reads detection every two seconds, and lets go slowly
status: accepted
date: 2026-12-28
supersedes:
amends: D1293
applies-to:
  - packages/addon-pipeline/src/stream-broker/stream-broker/detection-brake.ts
  - packages/types/src/pipeline/detection-load.ts
---

## Context

D1293 gave the live conversions a brake with the readings and thresholds of the films (D1282): one
reading in ten seconds, three slow ones in a row. On a node that encodes on its processor it never acted.

Measured there with one conversion of a 4K H.265 camera:

| Cameras that detect | Median inference, without | with |
| --- | --- | --- |
| 1 | 18 ms | 26 ms |
| 2 | 35 ms | 66 ms |

35 of 688 frames got no detection, against 0 of 791 without the conversion, most of them inside one
stretch of 25 to 30 seconds. Three readings of ten seconds end after such a stretch. On a node that encodes on its graphics
chip the worst was 1.3 times the normal (D1282): there the brake must stay off.

The counters of the runner were never the slow part: they are cumulative and exact at any moment, so a
reading is as fresh as the question. Only the mean over a camera's last hundred frames is slow.

## Decision

**On quickly.** The brake reads the same counters every two seconds; three slow readings in a row turn it
on, six to eight seconds after detection became slow. A camera with few frames is judged once it has three
inferences and five frames, or after eight seconds, so there it takes up to half a minute.

A reading is slow over 1.5 times the normal time, or with 20 % more frames lost than normal, as before.
**It is also slow when both are worse together: over 1.2 times, and more than 5 % more frames lost.** The
measured stretch lost one frame in eight, which no limit for lost frames alone caught. Losing no frames,
1.3 times is not slow. This counts for a start only: no film that runs is ended for it.

**Off slowly.** It goes off after three calm stretches of ten seconds, or two minutes after it was last
slow enough to turn it on. Two seconds hold too few inferences to say that it is over.

**Not known is no brake.** Thirty seconds without anything that can be judged end it: a failed reading, one
that never comes, counters that stand still, a number of active cameras never seen before. Every release
goes by the clock or by a new reading; none waits for an event.

**What is normal** is learned over time and not per reading: the plain mean of the first ten seconds, then a
slow one. It counts from eight seconds on, added up over the bursts of cameras that detect only on
motion; a time without detection teaches nothing. Nothing is learned while a live conversion runs **or starts**, nor in the minute after.

There is no setting: the limits compare a node with itself, and a wrong brake costs a smaller
picture for half a minute.

Rejected:

- *The metrics snapshot the runner already pushes.* It is telemetry and may be lost, and it carries the mean
  of the last hundred frames. Asking costs one small call on the same node.
- *Two readings in a row, or one.* A hiccup of two seconds falls into two readings.
- *The same period for the films.* They end what runs, so they need the longer look. A copied film also costs
  detection little.
- *The length of the queue.* It holds the newest frame only (D1282); the lost frames say it.

## Consequences

- Conversions that start in the first seconds of a slow stretch still start in full.
- A live conversion now gives way before a new film is refused. No order between the two is enforced, as before.
- The film guard shares the judge. Its period, its limits and what it stops did not change.
- The 5 % is chosen from one measurement on one node.

## Enforcement

`detection-brake-replay.spec.ts` plays the measured stretch back second by second, with the clock
of the brake itself: it must be on within eight seconds. The table of the other node never turns it on. It also holds missing and stale
readings, hiccups, flapping, recovery and cameras that detect on motion. `detection-brake.spec.ts` holds the limits,
`detection-guard.spec.ts` the films, `egress-transcode-manager.spec.ts` that a conversion counts from its
start. No spec proves what a real node does: that needs one under load.
