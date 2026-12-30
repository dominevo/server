---
id: D1335
title: A stream without pictures is paced by what the carrier confirmed, never by the page
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-session/sound-stream.ts
  - packages/addon-pipeline/src/stream-broker/media-socket/opening-sound.ts
  - packages/addon-pipeline/src/stream-broker/camera-sound/plain-sound.ts
---

## Context

A live stream on the media protocol may be asked without pictures, to listen and talk. A view is
paced by the `ack` of its page, which names pictures that were shown. A stream of sound has none, and
a page that plays sound apart from its own loop has nothing true to confirm. The connection already
measures what the carrier took (D1283).

## Decision

A stream without pictures asks nothing of the page: an `ack` is accepted and ignored. The hub hands
sound to the line only while the line is not stuck by the carrier's own confirmations, and behind that
keeps a short queue that loses its oldest sound first. It starts at the moment of the open and it
carries AAC-LC only.

## Consequences

A slow reader hears holes, never a growing delay, and costs a bounded amount of memory. What is
already with the carrier cannot be taken back, so up to that bound plus the queue can arrive late. The
hub does not know what was played. A camera that sends AAC beyond LC costs a decoder and an encoder
while such a stream listens.

## Enforcement

`media-socket/__tests__/sound-only.spec.ts` (a page that never confirms, a slow reader, no backlog)
and `camera-sound/__tests__/camera-sounds.spec.ts` (AAC beyond LC).
