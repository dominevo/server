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

Six things were measured, or read in the hub, that a design from the protocol's words alone gets wrong:

- The times on the wire are divided by the speed already. An element that also played at twice the speed
  would be four times too fast.
- The hub is up to two seconds further than the picture on the screen. Its own way on after a pause, a
  step or a change of speed starts there: with the speed changed only by `setRate`, two seconds went by
  at the old speed first.
- Several commands have no answer: a pause, a finger inside the picture that is shown, a second position
  in the same gap, a speed or a `resume` that changes nothing. The hub tells a state only when it changes,
  so `goLive` while live never stopped is answered once at most, and never again. A view that waits for
  one of these waits for ever.
- The answers do not come in the order of the numbers. A `resume` or a `setRate` that the hub heard before
  a position is done after the picture there, in a second `run` with the older number; when that cannot
  be read, the refusal says `setRate`, also for a `resume`. The answer to an older `goLive` may be the only
  live picture there will be: a hub that is live already sends no other.
- A step ends what moves, also when it is worked off after a `resume` that was sent later.
- Two seconds of sound of the old place are in the element when the picture is at a new one already.

## Decision

A view has one timeline, live or recorded, that outlives its streams. It goes from one to the other
with a command on the stream there is; a view that starts in a recording opens in it and never opens
the live camera.

The view keeps apart what the person wants and what the hub shows, and says `live` or `playing` of what is
on the screen. A live `run` is always taken, whatever number it answers: from there on the hub shows live
pictures. `goLive` while it does is done at once, without an answer. When a recording that was on its way
comes after that, the view waits for the live picture again, and asks for it if it has not.

Commands are numbered over the life of the view. A position (`seek`, the release of a drag, `goLive`,
and a drag as a whole) makes the recorded pictures, the gaps and the refusals of an older command void,
and those without a number too, but only until it is answered itself. After its answer everything counts,
whatever its number. Nothing waits for what the hub is known not to answer: a pause stands at once, a step
is given up after 12 seconds, a second no to the same thing ends the wait.

The hub forgets a pause when it leaves the recording, and keeps it over a `goLive` it refuses at once. After a
`goLive` the view therefore does not know which it is, and says `pause` or `resume` again before it counts on it.

What a person sees is where the timeline is. After a pause, with a step under way, and at a change of speed,
the hub is sent back to the picture on the screen before it goes on. After a refused position the view is
at that picture too: `resume` and a new connection begin there and not at what was refused. Every moment
that is sent is a whole number, a little after the picture, because the moment on the wire was rounded.

A recording has a playhead of its own (`RecordedPlayhead`) in place of the live steering. The element
always plays at speed 1. Each part is placed behind a hole of one second, so that nothing plays into
it, and the playhead is sent over the hole to the picture that was asked for. The pictures the hub
sends only for the decoder take one millisecond each and are never told. A run that nobody asked for
joins when what is here was played.

A refused timeline command does not end the view, hand it to the other transport, or count as a failure:
it is told, with the reason, and the picture there is stays; live pictures that never stopped go on. After
a refused `goLive` the recording goes on, unless the hub had left it: then it stands. The one exception is
the hub's: it ends a stream that shows what the person may not see any more, and that is a stream that ended.

A quality that is chosen on the way back to live is not sent, because the hub takes none there. It is asked
for when the live picture is there, or of the recording when the way is refused.

## Consequences

- The rules of a live picture (the climb, the size of the view, the second stream, the frozen watch)
  ask first whether the picture is live. A new rule of that kind must ask too.
- A change of speed costs the hub a read, and the picture stands for that long.
- A recording that should play and does not is opened again in the same place after 15 seconds.
- A view that has shown no picture yet is opened again after 32 seconds without one. Once a picture was shown
  there is no such clock: a position that the hub never answers, against its rules, stays on `loading`.
- A hub without the feature `recorded` is not asked. The page must offer another way there.

## Enforcement

The specs `timeline-*.spec.ts` of the view and `recorded-*.spec.ts` of the sink. `timeline-pairs.spec.ts` runs
every pair of commands, from live, from a recording that plays and from one that stands, on `hub-model.ts`: a
hub written after the real one, which refuses either command or none. It is a copy: when
`media-session/timeline-stream.ts` or `media-recorded/recorded-player.ts` changes what is answered, the model
has to follow, and nothing checks that. That no picture for the decoder is seen was measured in Chrome and WebKit
with numbered pictures. A change of the placement has to be measured again: no spec
of the web player has a decoder.
