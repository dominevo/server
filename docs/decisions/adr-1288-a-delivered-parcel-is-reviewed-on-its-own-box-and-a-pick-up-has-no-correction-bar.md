---
id: D1288
title: "A delivered parcel is reviewed on its own box, and a pick-up has no correction bar"
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/review-parcel.ts
  - packages/addon-post-analysis/src/notification-center/review-freeze.ts
  - packages/types/src/capabilities/schemas/package-seen.ts
---

## Context

D1229 left every parcel out of the correction bar, because its boxes come from the tracks of the frame and a
parcel at rest usually has none: it is promoted from looks at a still scene, or from the comparison of the scene
before and after. The one detection an operator most often wants to correct was the one the app never asked
about, and a rule with the debug tools on looked broken.

Three facts of the row were not usable as they were. Its confidence is 1 when nothing scored the parcel, and a
fixed 0.5 on the scene comparison: neither is a score. Nothing said what drew the box, nor on which node. And its
best stored frame can be minutes from the delivery, with the parcel in somebody's hands.

## Decision

A delivered parcel is reviewed on the frame nearest the delivery, on the box its track had on that very frame, or
else on the box the event froze when the frame is within the bound that box is true for (5 s before, 60 s after).
With no box, or no frame in the bound, there is no bar and the log says which.

A pick-up has no bar. Its picture is of who took the parcel, and the spot is empty whether the pick-up is right or
wrong: "nothing there" would be the answer to both. Whether somebody took it is a question about the event, not
about a box, and belongs with the question about a count.

The event keeps how the parcel was seen (detector or scene comparison, the score only when there is one, the
node). It goes on the review box and beside the answer. An answer never changes the parcel.

## Consequences

The set has the shape it had, so an app already installed shows the bar with no update. "Not a parcel" is an
answer like any other, `wrong` with or without a class. The box can be called imprecise, never moved.

A flagged target now asks the clip ring for the frame of the delivery whatever its picture, once per delivery.

A parcel whose track is gone cannot be marked for retraining; its frame still lands with the notification
verdicts, with the box and the answer.

## Enforcement

`dispatcher-parcel-review.spec.ts` (every path above and its log line), `package-debug-frozen.spec.ts`,
`review-answers.spec.ts`, and `event-store-observed-at-over-real-sqlite.spec.ts` for the stored column.
