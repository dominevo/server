---
id: D1131
title: An oversize parked car can depart, and a TTL retirement needs proof at its spot
status: accepted
date: 2026-12-04
supersedes:
amends: D508, D501
applies-to:
  - packages/addon-post-analysis/src/pipeline-analytics/pipeline/stationary/stationary-match.ts
  - packages/addon-post-analysis/src/pipeline-analytics/pipeline/stationary/stationary-registry.ts
---

## Context

Camera 617 (planning#923), an on-motion camera, parked car at 0.41 of the frame.

- **Late free.** The car drove out as a live vehicle track and the zone stayed
  occupied for 26 wall minutes. D508 made a weak overlap on an oversize entry a
  miss, and a miss only advances a strike that already exists; the only way to
  arm one is a departing read, which an oversize entry could never produce. The
  300 s watched-time TTL was the only way out.
- **Wrong free.** At 02:26 and 04:01 the same car, parked 8.9 h and merely
  unconfirmed, was retired by the TTL. D501's proof was "this class was seen
  ANYWHERE on the camera since the last confirmation", so any vehicle elsewhere
  retired a car that had not moved. A new entry was born on the same spot and
  live tracks flapped the zone: eight notifications.

## Decision

1. An oversize entry below scene size (`SCENE_SIZED_AREA_FRAC`, 0.55, the number
   the reach limit used before D508 lowered it to 0.30) arms a departure strike
   on a same-class read with IoU at or above `wakeAssocIou` whose centre is
   OUTSIDE the entry box, outside warm-up. Confirmation stays the D279 machinery
   (an independent read 3 s later, or sustained absence). A centre still inside
   remains a miss, and a scene-sized entry keeps the miss rule entirely.
2. A TTL retirement needs a same-class read that OVERLAPS the entry's box (IoU at
   or above `wakeAssocIou`) since its last confirmation, or the 12xTTL backstop.
   A vehicle seen elsewhere proves nothing about this spot.

## Consequences

- A departure that leaves no overlapping read now waits for the backstop (about
  an hour of watched time) instead of a TTL, accepted so a car that did not move
  is never freed.
- A restart forgets the overlap evidence, which holds the entry: the safe
  direction, as in D501.
- The 0.55 constant is not a tunable, only the arming gate.

## Enforcement

`stationary-oversize-departure.spec.ts` (A and B, each verified red with its fix
removed), `stationary-ttl-needs-evidence.spec.ts`, and the oversize and
scene-sized cases of `stationary-match.spec.ts`. The `stationary entry read`
debug line and the `proofKind` of `stationary entry retired` show both paths live.
