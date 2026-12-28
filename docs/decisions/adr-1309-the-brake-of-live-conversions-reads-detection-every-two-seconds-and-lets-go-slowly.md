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

The time of an inference alone does not say that a node is short of time. On a home node in ordinary use the
mean of the same two cameras moved between 50 and 165 ms, for half a minute at a time, with what they saw, and
hardly a frame was lost.

## Decision

**What is slow is told by lost frames.** A start is held back when, over three readings in a row, the
cameras lose more frames than they normally do **and** more than chance explains, and are slower too:
over 1.35 times the normal with more than 5 % more lost, or more than 20 % more lost whatever the time. The time alone
never holds a start back. "More than chance" is four lost frames at least, and four standard deviations over
what is lost anyway, one in a hundred at least. Each of the three readings must be slow by itself as well (over 1.5
times, or over 1.35 times with two frames lost), so one hiccup is not enough. An engine that is asked and answers nothing
holds a start back too, even with no normal known.

**On quickly.** The brake reads the same counters every two seconds: six seconds for the measured stretch, with
two cameras. One camera alone gives fewer frames: it takes 11 to 14 seconds and can miss a short stretch. A
reading waits for three inferences and five frames of each camera, or eight seconds, so with two frames a
second it takes about 14 seconds.

**Off slowly.** It goes off after three calm stretches of ten seconds, or two minutes after it was last
slow enough to turn it on. Two seconds hold too few inferences to say that it is over.

**Never on for ever.** After five minutes it lets go whatever is read, and rests for fifteen: nothing turns it
on. A slow stretch lasted half a minute; what lasts ten times as long is more likely a
wrong normal, and nothing is learned while a conversion is open. Every normal is then in doubt: the first
quiet time replaces it, and is not mixed with it. The same holds for an engine that answers nothing.

**Not known is no brake.** Thirty seconds without anything that can be judged end it: a failed reading, one
that never comes, counters that stand still, cameras never seen active together. Every release
goes by the clock or by a new reading; none waits for an event.

**What is normal belongs to a set of cameras**, the ones that are active together, and not to their number: with
as many cameras but a heavier one among them, every one of them is slower. The 64 sets learned last are kept. It is
learned over time and not per reading: the plain mean of the first ten seconds, then a slow one. It counts
from eight seconds on, added up over the bursts of cameras that detect only on motion; a time without
detection teaches nothing. Nothing is learned from a stretch that began while a live conversion ran **or
started**, or in the minute after.

**It always reads every two seconds**, from the moment the WebRTC server is given its conversions, also with no viewer.
Twenty cameras are 5 KB an answer. Reading slower while nobody watches would cost protection:
the normal is learned exactly then, and a set of cameras is often active for a few seconds only.

There is no setting: the limits compare a node with itself, and a wrong brake costs a smaller
picture for some minutes.

Rejected:

- *The time alone, with a limit wide enough for chance.* Chance was the smaller part: what the cameras see
  moved the time threefold.
- *The metrics snapshot the runner already pushes.* It is telemetry and may be lost, and it carries the mean
  of the last hundred frames. Asking costs one small call on the same node.
- *Two readings in a row, or one.* A hiccup of two seconds falls into two readings.
- *The same period for the films.* They end what runs, so they need the longer look.
- *The length of the queue.* It holds the newest frame only (D1282); the lost frames say it.

## Consequences

- Detection that is slower but loses no frame holds nothing back.
- Conversions that start in the first seconds of a slow stretch still start in full.
- Detection that is slow without a break for hours, with a conversion open all the time, has its brake for a quarter of that
  time. A calm moment lets go and starts the five minutes again, so slowness with breaks can be held for more of it.
- With cameras never seen active together without a conversion there is no brake. With many cameras that
  detect on motion this is common.
- A live conversion can now give way before a new film is refused. The film guard refuses new films after three slow
  readings of ten seconds, and ends the newest one after three more (D1282); it pauses none. Its period and limits did
  not change. The normal of a set of cameras is in the shared judge, so it holds for the films too.
- The 5 % is chosen from one measurement on one node.

## Enforcement

`detection-brake-replay.spec.ts` plays the measured stretch back second by second, with the clock
of the brake itself, and the table of the other node. It also holds missing and stale readings, hiccups, flapping,
recovery and cameras that detect on motion. `detection-brake-sureness.spec.ts` draws the times and the lost
frames at random from a seed: ten hours of a load that a node bears never turn it on, the measured
stretch does within ten seconds; it holds the sets of cameras and the longest hold too.
`detection-brake.spec.ts` holds the limits, `detection-guard.spec.ts` the films,
`egress-transcode-manager.spec.ts` that a conversion counts from its start. No spec proves what a real node
does: that needs one under load.
