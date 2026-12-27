---
id: D1295
title: "A zone count is questioned on the review set, and a wrong one is only reported"
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/review-count.ts
  - packages/addon-post-analysis/src/notification-center/review-count-answer.ts
  - packages/addon-post-analysis/src/notification-center/review-count-ledger.ts
  - packages/addon-post-analysis/src/notification-center/review-freeze.ts
---

## Context

The correction bar (D1229) answers about boxes. A notification that a zone filled, emptied or changed its count is
about a number, and the usual mistake is an object nobody boxed: there was no box to correct, so no way to say it.
An emptied zone has no object at all, and a rule with no picture had no bar.

## Decision

The count is a question of its own on the review set, beside the boxes: the number, the class, the zone, and which
boxes were counted. It is answered right, or wrong with the real number, 0 to 5 or "6 or more", never the number
counted. When 6 or more were counted, "6 or more" is that number, and cannot be the correction.

- **One answer per person.** The set is shared by everyone the change was sent to. A box is one fact and its first
  answer stands for all; a count is one person's word, so each has their own and is told nobody else's. The same
  answer sent again is saved and leaves no second record; a different one is told which stands.
- **Independent of the boxes**, in one request or two: either may be refused and the other saved.
- **Only reported.** The answer goes to a ledger (`count-verdicts`) and, with the clean frame, to the Library's
  notification verdicts. It marks no track, and never changes the zone, the rule or a detector. Setting the state
  from an answer was rejected: the answer comes minutes later, about a scene that has moved on.
- **The question does not need the picture.** Without a clean frame the set is frozen with the question alone, and
  says why. When another notification of the same change has the frame, the set takes it and keeps the answers.
- **A frame of another moment is no evidence.** A departure is pictured on who left (D691), a moment before the
  number that is asked about: "counted 0" over a photo with the car in it, kept as a confirmed 0, would teach the
  opposite. Such a set has no frame and no boxes. The same holds for an arrival pictured before it was seen.
- **The frame is bounded.** Nothing in the training store expires, so the frame of a count is kept only while the
  camera's marked tracks and its open frames of counts together are under the per-camera limit of marked tracks.
  With no room the report is kept and its picture is not. It works one way: marking a track does not count these
  frames, so they never refuse an answer about a box.
- **The push names it apart.** A set that asks about a count and has no frame or no box travels as `reviewCount`,
  never beside `review`: an app that knows only `review` could not draw it. A set with no box and no count has
  nothing to ask, and the push names neither.

## Consequences

An installed app sees no difference on a set with a frame, and is not told of one without: the notification has no
bar. A departure had a bar to correct the box of the object that left; it no longer has one, in any app. A set with
a frame can still hold the box of an object that left; `count.boxIds` says which were counted.

A right answer keeps its frame too, as a right box does, and says so. The report is on the training frame as `countVerdicts`,
and is never a box proposal.

No screen shows the reports yet: neither the admin pages nor the training page reads `countVerdicts`, and a report
without a picture, as every departure's is, is only in the ledger.

## Enforcement

`review-plane.spec.ts` (the question, every answer, the frame that is missing or cannot be kept),
`dispatcher-occupancy-debug.spec.ts` (what a notification carries, with and without the flag),
`review-set-store.spec.ts`, `retrain-collection-service.spec.ts`, `count-frame-budget.spec.ts`,
`group-face-and-live.spec.ts` and `push-payload.spec.ts` (who gets `reviewCount`, and until which shrink step).
