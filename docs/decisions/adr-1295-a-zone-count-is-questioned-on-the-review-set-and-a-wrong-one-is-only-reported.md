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

## Consequences

An installed app sees no difference on a set with a frame. It cannot draw one without, and shows the notification
as it does when there is no bar. The box of an object that left stays in `boxes`, as before; `count.boxIds` says
which were counted, so a freed zone has none.

A right answer keeps its frame too, as a right box does. The report is on the training frame as `countVerdicts`,
and is never a box proposal.

## Enforcement

`review-plane.spec.ts` (the question, every answer, the frame that is missing or cannot be kept),
`dispatcher-occupancy-debug.spec.ts` (what a notification carries, with and without the flag),
`review-set-store.spec.ts`, `retrain-collection-service.spec.ts`.
