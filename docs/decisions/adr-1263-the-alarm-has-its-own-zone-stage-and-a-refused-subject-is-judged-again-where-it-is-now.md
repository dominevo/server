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
recordings, and a zone condition repeated in every alarm rule. A `motion` exclusion is worse than
no answer: on a camera that starts detecting on motion, excluded movement starts no session, so
there is no detection, no event and no alarm for whoever walks on into the garden.

Three facts made the obvious version wrong:

- A track's `zones` are every zone it crossed. Judged on those, somebody who walks out of the
  excluded zone into the garden is never an alarm.
- Object events come only when a movement state changes or when a zone membership changes, and a
  membership is ANY overlap. A subject that leaves the excluded zone while its box still touches it
  produces no further event, so "the next event will be judged again" can wait for ever.
- A `left` event has no box, because the subject is gone. The first version read "no box" as a doubt
  and let it through: whoever crossed the excluded zone set the alarm off by going out of view.

## Decision

`alarm` is a fourth zone rule stage. It is judged only for a detection rule that triggers the panel
by itself (`ruleAutoTriggersAlarm`, D701), after the rule's own conditions, by the detection
stage's own evaluation (`ZoneEngine.filterDetections`), on the subject's CURRENT box; an event
without one is judged on the last box a frame observed for that track.

A refusal is an ordinary non-match (`failedCondition: 'alarmZones'`): no trigger, no push, no
action, no cooldown, no track marked as told. The refused match is held in memory, and every
processed frame that observes the track judges its new box. When it passes, the rule is evaluated
again, that rule only, with the track's current zones and class. The match stays held until the rule
fires, the track closes, the panel is disarmed or a bound is reached: a rule that refuses it for its
own reasons (the panel is arming, a name that is later withdrawn) is asked again, once a second at
most.

Every doubt lets the alarm go off: rules not in memory, a read that failed, no box ever observed.
A deleted zone is a doubt too, and the two modes differ:

- an EXCLUDE rule only loses the zone that is gone, and applies to the ones left;
- an INCLUDE rule that names a zone that no longer exists would refuse the people standing where that
  zone was. It puts ALL the camera's include rules out, because they answer together. The exclude
  rules still apply. One warning per rule names the missing zone.

The gate reads memory only (D49). Because an unknown zone never refuses, the boot replay first loads
the zones of the cameras an alarm rule covers, five seconds at most for all of them together.

## Consequences

- Recordings, events, tracks, sensors and every rule not gated on the panel are untouched.
- An `include` rule limited to a class refuses every other class, as on the detection stage. The
  editor says so under the rule.
- A rule delivered at track end is refused only when no frame ever showed the track where the alarm
  may go off. Its last box alone would silence somebody who came in and left again through the
  excluded zone.
- Package events are judged but not held: a package has no walk-out.
- The memory (last boxes, held matches) does not survive a restart. A `left` event replayed at boot is
  judged on the track's replayed events; without one of those it is not filtered.
- The frames of one camera are not serialised, and a fusion may overtake a queued event. A box
  replaces another only when its frame is newer, and an absorbed id answers for its survivor.
- A `zone-rules` slice stored before this stage has no `alarm` key; absent reads as "no rules".

## Enforcement

`alarm-zone-gate.spec.ts` runs the real centre and the real panel. `alarm-zone-walk-through.spec.ts`
drives it with the real `FrameProcessor`. `alarm-zone-wiring.spec.ts` proves the wiring in the booted
addon: the frame path, the state the gate reads and the read before the replay.
