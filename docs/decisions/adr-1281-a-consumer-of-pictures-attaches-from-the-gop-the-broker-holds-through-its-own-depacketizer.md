---
id: D1281
title: A consumer of pictures attaches from the GOP the broker holds, through its own depacketizer
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/stream-broker/gop-attach/**
  - packages/addon-pipeline/src/stream-broker/rtsp/restream-intent.ts
  - packages/addon-pipeline/src/stream-broker/rtsp/join-burst-admission.ts
---

## Context

A live path that hands whole pictures to a player had to wait for the camera's
next keyframe, up to a full GOP, while the broker already held that GOP as source
packets. The Annex-B plane could not help: it is armed on demand and starts at the
NEXT keyframe. A camera relayed from another node was worse off: the relay dials
the owner as an ordinary muted client, so the live-edge rule and the span bound
withheld the burst and the relay's own ring stayed empty until the next keyframe.

Alternatives that were rejected:

- **Seed the shared Annex-B plane from the packet ring.** Its other consumers
  would receive pictures older than their attach, and arming it brings the audio
  demand with it.
- **Copy the ring, then subscribe to live pictures.** The picture being received
  at that moment is half in the ring and half on the wire. It would be lost or
  delivered twice, and the pictures after it reference it.
- **Relay on the detection dial (`/muted-detection`).** It is exempt from the
  bound, but it is listed and counted as detection, and it asks for history.

## Decision

A consumer that wants whole pictures calls `StreamBroker.attachFromCurrentGop`.
Each attach owns one depacketizer and one assembler: the ring's current GOP goes
through them synchronously and the live packets follow through the same pair. No
other consumer, ring or plane is touched. The attach asks for no history, reports
what it got (`current-gop` or `next-keyframe`) and what it cost, and says whether
the stream reorders its pictures before the first one leaves. The broker does not
decide what a consumer does with a reordered stream.

The held GOP is current while its source is: a new dial ends it, and so does a
silence longer than 8 s, the time after which the broker's own RTP watchdog calls a
connection dead. The age of the keyframe does not count, because a camera may send
one a minute. Either end begins a new run at the next keyframe.

A relay between nodes declares itself with the path suffix `/muted-relay`. That
intent is exempt from the live-edge rule and from the span bound, because a relay
does not re-time what it forwards. It is not exempt from the packet ceiling.

## Consequences

- Each attach depacketizes the stream again. A path with many viewers of one
  camera attaches once and fans out itself.
- The burst is neither paced nor bounded. A consumer that forwards it onto a
  real-time clock must bound it first (D57).
- A source read through ffmpeg fills no packet ring, so an attach on it always
  waits for the next keyframe.
- Order can be known late: two pictures that look ordered can be followed by a
  reordered one. `onReordering` corrects it, and a consumer must listen to it.
- The burst is one synchronous copy, and a full ring (24 MB, 17 000 packets) took
  7 to 15 ms of the event loop on an Apple-silicon development machine, with
  outliers to 42 ms while the machine was overloaded; a 2.5 MB GOP took under
  2 ms. It is not split over turns: the packets would have to be held against the
  recycling of their slabs, for a case at the very cap. A slower host pays in
  proportion, and a path that limits how much burst it takes lowers that cost first.
- **Update order.** An owner node on an older version does not know
  `/muted-relay` and answers 404, so its cameras are dark on an updated node. There
  is no fallback to the old path. Update the nodes that own cameras first, or all
  nodes together. The refused dial is logged with that reason, and the retry that
  every dial has recovers by itself once the owner is updated.

## Enforcement

`attach-from-current-gop.spec.ts` (order, join, restart, other consumers
unchanged byte for byte), `attach-gop-edges.spec.ts` (attach inside a delivery, redial,
silence, stop), `gop-attachment.spec.ts`, `join-burst-admission.spec.ts`
and `relayed-camera-gives-its-burst.spec.ts` (a real RTSP chain across a relay).
