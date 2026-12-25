---
id: D1263
title: The alarm has its own zone stage, and a refused subject is judged again where it is now
status: accepted
date: 2026-12-25
supersedes:
covers:
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-zone-gate.ts
  - packages/addon-post-analysis/src/pipeline-analytics/alarm-zone-state.ts
  - packages/types/src/capabilities/zone-rules.cap.ts
---

## Context

A camera that also sees a neighbour's garden or a road needs the alarm to ignore that part of the
picture. The only tools were a `detection` exclusion, which also removes the events and the
recordings, and a zone condition repeated in every alarm rule. A `motion` exclusion looks like the
answer and is not: it says nothing about detections.

Two facts made the obvious version wrong:

- A track's `zones` are every zone it crossed. Judged on those, somebody who walks out of the
  excluded zone into the garden is never an alarm.
- Object events come only when a movement state changes or when a zone membership changes, and a
  membership is ANY overlap. A subject that leaves the excluded zone while its box still touches it
  produces no further event, so "the next event will be judged again" can wait for ever.

## Decision

`alarm` is a fourth zone rule stage. It is judged only for a detection rule that triggers the panel
by itself (`ruleAutoTriggersAlarm`, D701), after the rule's own conditions, by the detection
stage's own evaluation (`ZoneEngine.filterDetections`), on the subject's CURRENT box.

A refusal is an ordinary non-match (`failedCondition: 'alarmZones'`): no trigger, no push, no
action, no cooldown, no track marked as told. The refused match is held in memory, and every
processed frame that observes the track judges its new box. The first one that passes hands the
match back, for that rule only, and the whole rule is evaluated again.

Every doubt lets the alarm go off: rules not in memory, a read that failed, no box, a deleted zone,
an `include` rule none of whose zones exist. The gate reads memory only (D49). Because an unknown
zone never refuses, the boot replay first loads the zones of the cameras it replays, for at most
five seconds.

## Consequences

- Recordings, events, tracks, sensors and every rule not gated on the panel are untouched.
- An `include` rule limited to a class refuses every other class, as on the detection stage.
- A rule delivered at track end is not filtered: a closed track has only the union of everywhere it
  went, not a current box. The camera says so once in its log.
- Package events are judged but not held: a package has no walk-out.
- A held match lives in memory (512 tracks, ten minutes without a frame). A restart drops it, and a
  subject still in view is then judged by its next event.
- A `zone-rules` slice stored before this stage has no `alarm` key; absent reads as "no rules".

## Enforcement

`alarm-zone-gate.spec.ts` runs the real centre and the real panel, the walk-out with and without a
further event included. `alarm-zone-wiring.spec.ts` proves that the frame path feeds the gate.
