---
id: D1329
title: A recording in the live player is a command on the same stream, and has a playhead of its own
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/ui-library/src/media-player/**
---

## Context

The player of the hub's own protocol was built for a live picture. All its rules are about "now": it
catches up, calls a picture that stands a failure, opens a second stream beside the first for another
quality, and gives the view to the other transport when the hub does not know a command. In a recording
each of these is wrong: a paused picture stands rightly, and there is nothing to catch up with.

Four things were measured, or read in the hub, that a design from the protocol's words alone gets wrong:

- The times on the wire are divided by the speed already. An element that also played at twice the speed
  would be four times too fast.
- The hub is up to two seconds further than the picture on the screen. Its own way on after a pause, a
  step or a change of speed starts there: with the speed changed only by `setRate`, two seconds went by
  at the old speed first.
- Several commands have no answer: a pause, a finger inside the picture that is shown, `goLive` while
  live never stopped. A view that waits for one waits for ever.
- Two seconds of sound of the old place are in the element when the picture is at a new one already.

## Decision

A view has one timeline, live or recorded, that outlives its streams. It goes from one to the other
with a command on the stream there is; a view that starts in a recording opens in it and never opens
the live camera.

Commands are numbered over the life of the view. A position (`seek`, the release of a drag, `goLive`,
and a drag as a whole) makes every answer to an older command void, and until it is answered also what
comes without a number. Nothing waits for an answer that the hub does not give: a pause stands at once,
a step is given up after 12 seconds.

What a person sees is where the timeline is. After a pause, and at a change of speed, the hub is sent
back to the picture on the screen before it goes on.

A recording has a playhead of its own (`RecordedPlayhead`) in place of the live steering. The element
always plays at speed 1. Each part is placed behind a hole of one second, so that nothing plays into
it, and the playhead is sent over the hole to the picture that was asked for. The pictures the hub
sends only for the decoder take one millisecond each and are never told. A run that nobody asked for
joins when what is here was played.

No answer to a timeline command ends the view, hands it to the other transport, or counts as a failure:
it is told once, with the reason, and the last picture stays.

## Consequences

- The rules of a live picture (the climb, the size of the view, the second stream, the frozen watch)
  ask first whether the picture is live. A new rule of that kind must ask too.
- A change of speed costs the hub a read, and the picture stands for that long.
- A recording that should play and does not is opened again in the same place after 15 seconds.
- A hub without the feature `recorded` is not asked. The page must offer another way there.

## Enforcement

The specs `timeline-*.spec.ts` of the view and `recorded-*.spec.ts` of the sink; each guard was removed
once to see its spec fail. That no picture for the decoder is seen was measured in Chrome and WebKit
with numbered pictures. A change of the placement has to be measured again: no spec has a decoder.
