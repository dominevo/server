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

Three facts of the row were not usable as they were. Its confidence is 1 when nothing scored the parcel, and on the scene
comparison it is never under 0.5: a fixed value, or the detector's score when that is higher, with no way to tell
which. Nothing said what drew the box, nor on which node. And its date is not the look's: a model check puts it up
to 30 s later, so the still the parcel was judged on read as too old for its own box.

## Decision

A delivered parcel is reviewed on the clean frame nearest the look that delivered it. The still that look stored is
found when the event names the parcel's own entry, which it does when no track carried the parcel; a parcel with a
source track uses that track's frames, or the ring. The box is the one its track had on that very frame, however far the frame is. Without it,
it is the box the event froze, when the frame is within the bound that box is true for: 5 s before the look to 60 s
after. With neither, there is no bar and the log says why. A detector track on the same parcel is not a second box.

The flag never changes the rule's own picture: the frame to review is chosen apart from it.

A pick-up has no bar. Its picture is of who took the parcel, and the spot is empty whether the pick-up is right or
wrong: "nothing there" would be the answer to both. Whether somebody took it is a question about the event, not
about a box, and belongs with the question about a count.

The event keeps how the parcel was seen: what drew the box, the instant of the look, the detector's score when it
gave one (a scene comparison has it only when the detector had a box there too), and the node. It goes on the review box and beside the answer. An answer never changes the parcel.

## Consequences

The set has the shape it had, so an app already installed shows the bar with no update. "Not a parcel" is an
answer like any other, `wrong` with or without a class. The box can be called imprecise, never moved.

A flagged app asks the clip ring for a frame when none is stored in the bound, whatever the rule's picture. A frame
that came is kept for every target of the delivery. A miss is asked again, by the next target or a retry, until the
review's own 3 s are spent; the pictures of the rules have theirs. They come after the wait for the still, so a
flagged rule with a clean picture and no stored frame can hold the send about 6 s.

When only the ring has a near frame, the push can show an older picture than the one the bar is on.

A parcel whose track is gone cannot be marked for retraining; its frame still lands with the notification
verdicts, with the box and the answer.

## Enforcement

`dispatcher-parcel-review.spec.ts` (every path above and its log line), `package-debug-frozen.spec.ts`,
`review-answers.spec.ts`, and `event-store-observed-at-over-real-sqlite.spec.ts` for the stored column.
