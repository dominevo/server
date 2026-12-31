---
id: D1341
title: A value shown with a live picture stands at the moment its own picture was decoded
status: accepted
date: 2026-12-31
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-session/value-clock.ts
  - packages/addon-pipeline/src/stream-broker/media-session/value-feed.ts
  - packages/addon-pipeline/src/stream-broker/media-session/stream-values.ts
  - packages/addon-pipeline/src/stream-broker/media-session/value-offsets.ts
  - packages/addon-pipeline/src/stream-broker/media-session/value-offset-log.ts
---

## Context

A box, a motion region or a sound level belongs to one picture. The page drew each of them when
it arrived, so a box led or trailed its subject by however long detection and delivery took, and
the amount differed per camera and per node.

The live protocol gives every picture a time on the timeline of its stream. A value needs a time
on the same timeline, and three clocks are involved: the camera's, which the pictures count in;
the wall clock of the node that decoded the picture a value was computed on; and the clock of the
node that holds the connection.

Two shortcuts were looked at and not taken. The time a detection carries (`timestamp`) is the end
of inference, not the moment of the picture. And the start of a run alone
(`ptsBase + capturedAt - atMs`) is right when the run begins and then drifts, because the pictures
advance on the camera's clock while `capturedAt` advances on a wall clock.

## Decision

A value is placed by `capturedAt`: the wall clock, at the moment of the picture, of the node that
decoded it. The tracked-frame event carries it from the inference payload, unchanged, with the id
of the runner's node. The broker turns it into a time of the stream with the clock that already
ties the pictures of that stream to its own node (`PictureClock`, the one sound is placed with):
`timeOf(now - (wallNow - capturedAt))`. At the start of a run that equals
`ptsBase + capturedAt - atMs`; afterwards it follows the camera.

A time is never made up. A value without `capturedAt` gets the time of the newest picture and is
marked as such. A value whose moment lies after the newest picture is held to that picture; one
whose moment lies before the run is placed at the start of the run.

The broker subscribes to tracked frames once for all its streams, only while a live stream that
has begun a run is open. Of a frame it reads the camera first; a frame of a camera nobody watches
is counted and left there, and `capturedAt` and `runnerNodeId` are read only for a camera that is
watched.

Pictures never depend on values. A subscription that is refused, one that cannot be given back,
and a stream that cannot take a frame are each written once, and the pictures, the other streams
and the other viewers go on.

## Consequences

- The placement is as good as three things nothing here can see: the decode delay, the difference
  between the wall clocks of two nodes, and how much later a camera sends the stream that is
  analysed than the one that is watched. They are measured instead: `media stream value offset`,
  per camera and node, says how far the values stood behind the pictures (`behindMedianMs`) and
  how far the placement is from the start-of-run formula (`sinceRunMedianMs`). What was written
  of a camera and node is remembered for the process, not for the stream: an unchanged offset is
  written once however often the camera is opened, a moving one once a minute at most, and none
  of these lines counts against what a connection may write.
- The clock of the pictures follows a camera whose clock runs otherwise only after it is 100 ms
  off, so a placement can be off by that much on such a camera.
- While a live stream is open, the tracked frames of every camera reach the broker's process.
  `media value feed closed` says how many came and how many were for a watched camera, as sums
  over the subscriptions since its last line, every ten minutes at most.
- A producer that wants its values placed has to say `capturedAt`. One that cannot is shown at
  the newest picture, which is what the page did before.

## Enforcement

`value-clock.spec.ts` (the formula at the start of a run, a camera that runs slow for an hour,
held, start of run, no moment), `stream-values.spec.ts` (the line over a whole session, the
subscription from the first run to the end of the stream, a second run, that the page is sent
nothing else, that a feed which throws costs no picture, and that the lines use none of the
connection's), `stream-values-socket.spec.ts` (the same through the plane as it is served, on
both carriers), `value-feed.spec.ts`, `value-offsets.spec.ts`, `value-offset-log.spec.ts`, and
`frame-tracked-presence.spec.ts` (the event carries the capture time of the payload and leaves an
unknown one out). The bus is a required input of `serveMediaSocket`, so leaving it out does not
compile.
