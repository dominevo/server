---
id: D1271
title: "An occupancy change keeps a clean picture, and what its count was made of goes through the debug tools"
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/occupancy-debug.ts
  - packages/addon-post-analysis/src/notification-center/occupancy-watcher.ts
  - packages/addon-post-analysis/src/notification-center/review-freeze.ts
---

## Context

A drawing of the occupancy notification showed the zone and the box that changed on its picture. D1249 says
nothing is drawn on a rule's picture, but it was written about detections and does not name occupancy.

The debug tools of D1229 were no help for a count. The review set needs a subject track, and a zone that
emptied, or one filled by a parked object, has none: no correction bar at all. With a track, the set held every
box of the frame and every zone of the camera, and nothing about the count. Nothing recorded which objects had
been counted, so nobody could say why a count was 2.

The debug still also took the place of the picture BEFORE the AI check read it, so on a one-picture notifier
the model was asked about a frame with boxes drawn on it.

## Decision

D1249 covers occupancy: its picture is the clean frame. The zone, the boxes counted, the one that changed, the
counts, the threshold, the wait, the scores, the model and the AI check travel only behind a target's
`debugTools`, in the tools detections use: the review set in the app, the debug still and lines of text elsewhere.
There is no second mechanism.

What a count was made of is taken by the watcher at the confirmed change and frozen on the outbox row. A piece of
data nobody kept is said to be unknown or left out, never worked out afterwards. A model is always shown the
clean frame, for every kind of rule.

## Consequences

- A row for a target without the flag carries none of it.
- A parked object has no score and no detector model, and says so. After a restart that lost the baseline, or when
  several boxes moved at once, the row says it is not known which one changed.
- A box of a parked object can be answered in the bar; it has no track to mark for retraining.
- Extends D1249 and D1229; changes neither.

## Enforcement

`occupancy-debug.spec.ts` (the boxes, the rows, what is unknown), `dispatcher-occupancy-debug.spec.ts` (the set with no
subject track, the still, the text, a target with the flag off, and the clean frame at the AI check).
