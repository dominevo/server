---
id: D1293
title: A live picture a device cannot take is converted the same way on every transport, and starts reduced while detection is slow
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-socket/codec-table.ts
  - packages/addon-pipeline/src/stream-broker/media-socket/live-opener.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/detection-brake.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/view-conversions.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/gop-attach/current-gop.ts
  - packages/addon-pipeline/src/stream-broker/webrtc/leg-until-full.ts
  - packages/types/src/pipeline/detection-load.ts
---

## Context

The WebRTC view converts a stream that the device cannot decode. The media sockets (D1292) served
only what the camera sends, so an H.265 camera had no picture there on a device without H.265.

A conversion takes a moment to start: a process, then the first keyframe that decodes. It also takes
processor time on the node where detection runs. D1282 gives film conversions a guard that refuses new
ones and stops running ones. A person who looks at a camera now must not be refused.

## Decision

**One table for both transports.** The socket decides from the device's answers for exact codec
strings, WebRTC from the offer:

| The stream | The device | Served |
| --- | --- | --- |
| H.265 | takes it | as it is |
| H.265 | does not | converted |
| H.264 | takes it, or its profile is not known yet | as it is |
| H.264 | takes the profile at a lower level only | the next lower H.264 stream that fits, else converted |
| H.264 | takes only Baseline | converted |

**One conversion for equal views.** Both ask for the same shape (`viewEncodeProfile`) through
`ViewConversions`, so they share one child, and it ends with its last viewer.

**While it starts, the socket shows the camera's best lower H.264 stream the device takes**, and goes
over at a keyframe of the conversion. The page is told both times.

**While detection is slower than normal, a conversion that would start now starts reduced:** the
lower stream that fits, else 360 lines at 400 kbit/s. The full one follows by itself; when it fails, the
socket says `conversion-failed` with the 360 lines, which stay until the stream is closed. Nobody is
refused. A camera of 360 lines or fewer is not reduced: there is no smaller picture. What runs, who
joins it, and the exports to voice assistants and to HomeKit are not touched.
The signal is that of D1282, judged by the same code (`DetectionLoadWatch`). How often it is read, and what
turns the brake on and off, is
[D1309](./adr-1309-the-brake-of-live-conversions-reads-detection-every-two-seconds-and-lets-go-slowly.md):
with the ten seconds of the films it never acted. Two minutes that are not slow also end it: between 1.2
and 1.5 times the normal the conversions that run are what one expects to see, and the normal is not
learned while they do. A node without detection has no brake.

**A conversion's broker keeps its current GOP,** although it has no pre-buffer: who joins over the
socket starts at its keyframe (D1281) and does not wait for the next one. A WebRTC view that joins
takes the packets from there on, and shows a picture at the next keyframe.

Rejected:

- *A lower stream for good instead of a conversion.* It costs nothing, but the person chose a quality
  and would get a small picture without a way to the one they chose.
- *Waiting for the conversion with an empty picture.* The lower stream is there at once.
- *A limit on the number of viewers or conversions.* The same number is nothing on one machine and too
  much on another, and it holds back people while detection has time to spare.
- *The length of the detection queue as the signal.* The runner keeps only the newest frame of a camera,
  so the queue stays short on an overloaded node (D1282). The lost frames say it.
- *One guard that decides for films and for live pictures.* They run in different processes and give way
  in different ways: a film is refused or stopped, a live view is reduced. What they share is
  the judging, and that is one class.

## Consequences

- Detection can be slow for some seconds before a new conversion starts reduced (D1309).
- Films and live conversions react to the same counters, the live ones sooner (D1309). No order between
  them is enforced.
- The normal is learned when no live conversion ran for a minute. A live conversion is one whose
  pictures are published on the node, as every view asks for. Films, JPEG pictures and
  recordings for other platforms are not: they may run for ever, and are part of the normal.
- When a live conversion has run since before the normal was known, there is no brake. One line says it
  after five minutes.
- Detection that stays over 1.5 times the normal keeps the brake on until no live conversion ran for a
  minute and its time is learned as normal, also when the reduced views
  themselves are the reason: a full conversion would cost it more.
- WebRTC shows the reduced picture without a word on the screen; only the log says it.
- A conversion runs on the node that holds the camera's source. For a camera of another node the
  socket shows the lower stream that fits, else it refuses with `source-unavailable`. A WebRTC view
  that needs a conversion there ends: it shows a lower stream only where the table says so.
- The GOP of a conversion is kept in memory while it runs, 8 MB at most.
- The thresholds were measured with conversions on a graphics chip.
  `scripts/hub/live-conversion-times.ts` measures opening times and detection with the live ones.

## Enforcement

`codec-table-both-transports.spec.ts` runs the same table against both transports, and the brake
on WebRTC. `live-conversions-on-the-broker.spec.ts` uses the real broker: one child for both transports,
its release, the current GOP, the brake. `live-opener.spec.ts` and `full-picture-later.spec.ts` hold what
the page is told, `leg-until-full.spec.ts` the change on WebRTC, `detection-brake.spec.ts` the
readings. `egress-transcode-manager.spec.ts` and `egress-jpeg-transport.spec.ts` hold what counts as a
live conversion. No spec proves how long an opening takes: that needs a node and a camera.
