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
  - packages/addon-post-analysis/src/notification-center/footage-apart.ts
  - packages/addon-post-analysis/src/notification-center/round-record.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/prebuffer-clip.ts
  - packages/system/src/builtins/personal-devices/push/late-media.ts
  - packages/system/src/builtins/artifacts/artifact-reservations.ts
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
instant; then by a snapshot with its true time; then not at all, with the reason logged. The live
window takes its newest packet as "now", so a stream that has been silent for more than two seconds
is refused and the snapshot is asked.

What a message told at once waits for has one deadline, five seconds from the start of its send: the
still found, drawn and stored. Past it the message leaves without what is missing. Three things are
allowed to take longer, because the rule or a person asked for them: a linked camera being woken
(D998), the AI confirmation and text of the rule, and the pictures of the debug tools.

Footage does not hold back a phone that can do without it. A phone's target says what its app does
with a file still being made: leave without it (Android), or be told the id the file will have (an
app from a version that asks for it again: iPhone 0.1.257). The id is a stored reservation in the artifact
store, and it always ends: with the body, given up, or by its own time. To fill it or give it up,
the call must name the owner that reserved it. The push waits for the id one second at most; without it the message leaves all the same,
says nothing of a GIF, and the GIF joins the entry in the app's history when it is ready. That is what
an Android phone sees, so it is a case people already meet; waiting for the GIF would have made a slow
store as bad as the wait this decision removes. No push names an id whose file will not come. The
history names the GIF from the start wherever it has an id. Every other destination keeps one message
with its GIF. What a platform does is data beside the push service, never a condition in
the dispatcher.

## Consequences

- An event of a sleeping camera has no picture unless its last frame is seconds old. An honest gap
  replaces a picture of another moment.
- A provider that does not say when its frame was taken gives no picture to an event.
- The live window is used only when it is already there: nothing is started or woken for it. A press
  asks for the window to be kept, so a camera whose stream is open has one at the next press.
- D60 still holds: the retries go on after the message left, for the timeline.
- `eventToSentMs` and `pictureAgeMs` are on every delivery line, so a slow or old one is seen without
  a reconstruction.
- A group is sent in two rounds when its members differ; the outbox row holds who is still owed, and
  what the first round told and to whom. A row whose first round told somebody ends `sent` for them,
  whatever happens to the others, and there is no second round when nobody would be told.
- A still the store takes too long to keep is missing in the app, which reads by id.
- A phone that leaves without the footage shows the still; the GIF is in the app's history, shown as
  being made until it is there.
- After a restart the late GIF of a message already sent is not made, and its id ends at its time: the
  history then shows a file that is gone.

Rejected: sending the message first and replacing it when the picture or the GIF is ready. A person
is told once (D686, D692). Rejected too: an id kept in memory only, which a restart would turn from
"being made" into "unknown".

## Enforcement

`synthetic-track-press.spec.ts`, `sensor-transition-wiring.spec.ts` (the hand-off with a camera that
never answers), `evaluation-cycle.spec.ts`, `dispatcher-still-landing.spec.ts` and
`snapshot-capture-instant.spec.ts`. `clip-cut-silent-source.spec.ts` (an old packet
is never the press). For the footage: `footage-apart.spec.ts`, `footage-two-rounds.spec.ts` (what the
row keeps between the rounds, no round for nobody, no dead id, the deadline), `inbox-center.spec.ts`,
`late-media.spec.ts`, the reservation specs of the artifact store and
`artifact-making-date.spec.ts` (the waiting answers on the hub's own route).
