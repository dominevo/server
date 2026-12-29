---
id: D1324
title: The sound of a relayed camera has a dial of its own, that is there while somebody listens
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/rtsp/relay-sound-leg.ts
  - packages/addon-pipeline/src/stream-broker/webrtc/remote-encoded-source-broker.ts
---

## Context

A node that shows a camera of another node relays its restream. That dial was `/muted-relay`: pictures
only. So a relayed camera had no sound, over WebRTC or over the live protocol, and nothing said so.

Alternatives that were rejected:

- **Take the full restream always.** The sound would cross the network for every muted view, and most
  views are muted. A device mute (D83) also closes every pull that carries sound, so the pictures would
  break off with it.
- **Take the full restream when somebody listens.** RTSP cannot add a track to a session that plays.
  Switching means a new dial, with a hole in the pictures of everyone who watches.

## Decision

The pictures stay on `/muted-relay`. The sound has a second dial, `/sound-relay`, answered with the
audio section alone. The relay asks what there is once, when it is made and whenever its pictures begin again. It
carries the sound only while somebody wants it, and hands it to its broker where the sound of a local
camera goes in. The dial is no live intent on the owner: it never opens a sleeping camera, and it is
refused at once when the owner has no description yet.

## Consequences

Two connections per relayed camera with sound. Sound starts with the first listener, so the pictures of a
burst have none before that moment. Both nodes must know the path: with an older owner the camera is shown without
sound. While somebody wants the sound of a camera without any, it is asked again every 15 s, so an unmute is noticed.

## Enforcement

`relayed-camera-has-sound.spec.ts` runs the chain over real sockets: known before it is asked for, not carried
until then, let go after the last listener, given to both transports, and no camera opened.
