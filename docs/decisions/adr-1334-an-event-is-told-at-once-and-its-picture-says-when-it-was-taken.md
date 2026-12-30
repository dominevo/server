---
id: D1334
title: An event is told at once, and its picture says when it was taken
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/addon-post-analysis/src/pipeline-analytics/services/synthetic-track.ts
  - packages/addon-post-analysis/src/pipeline-analytics/services/sensor-marker-projector.ts
  - packages/addon-post-analysis/src/notification-center/evaluation-cycle.ts
  - packages/addon-post-analysis/src/notification-center/ring-still.ts
  - packages/types/src/capabilities/snapshot.cap.ts
---

## Context

A doorbell press took 8 to 20 seconds to become a message. Four waits stood in a row, and none of
them was about the press:

- the rules were evaluated only after the marker's snapshot had been read, and the camera could take
  seconds to answer;
- the queued row waited for the outbox's next two-second tick;
- the still was looked for every half second;
- the GIF needs footage from after the press, and the one message waits for it.

The picture was also not of the press. The snapshot cap answers from a cache, and the marker stored
that frame under the time of the press, so the gate that asks for a frame within two seconds of the
event (D225) passed a frame of any age.

Tried first, and not enough: a bound on the snapshot (2.5 s). It capped one wait and left the other
three, and a camera that answered from its cache still gave an old picture.

## Decision

A device event is evaluated and delivered from the event alone. Its media owner is written first and
bare; the picture is captured in the background and lands on the same owner, and the delivery waits
for that capture to end under its own bound, never for a tick. A stored frame carries the time it was
taken: `snapshot.getSnapshot` says it in `capturedAt`, and a frame too old for its event, or whose
time is not known, is refused by name. A press is pictured from the camera's live window at its
instant; then by a snapshot with its true time; then not at all, with the reason logged.

## Consequences

- An event of a sleeping camera has no picture unless its last frame is seconds old. An honest gap
  replaces a picture of another moment.
- A provider that does not say when its frame was taken gives no picture to an event.
- The live window is used only when it is already there: nothing is started or woken for it. A press
  asks for the window to be kept, so a camera whose stream is open has one at the next press.
- D60 still holds: the retries go on after the message left, for the timeline.
- `eventToSentMs` and `pictureAgeMs` are on every delivery line, so a slow or old one is seen without
  a reconstruction.

Rejected: sending the message first and replacing it when the picture is ready. A person is told
once (D686, D692).

## Enforcement

`synthetic-track-press.spec.ts`, `sensor-transition-wiring.spec.ts` (the hand-off with a camera that
never answers), `evaluation-cycle.spec.ts`, `dispatcher-still-landing.spec.ts` and
`snapshot-capture-instant.spec.ts`.
