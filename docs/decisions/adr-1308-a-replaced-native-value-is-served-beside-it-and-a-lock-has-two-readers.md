---
id: D1308
title: A replaced native value is served beside its replacement, and a lock has two readers
status: accepted
date: 2026-12-28
supersedes:
applies-to:
  - packages/types/src/capabilities/lock-control.cap.ts
  - packages/types/src/capabilities/customize-spec.ts
  - packages/types/src/notification/lock-bolt.ts
  - packages/system/src/builtins/device-manager/field-ownership.ts
  - packages/system/src/builtins/device-manager/device-state-claim-views.ts
  - packages/addon-post-analysis/src/notification-center/lock-door-edge.ts
  - packages/addon-post-analysis/src/pipeline-analytics/services/lock-opening-memory.ts
---

## Context

[D984](adr-0984-a-cap-may-declare-a-native-field-overridable-by-a-named-customize-extension.md)
lets a linked door contact replace a lock's `state` with `door-open`. The word the lock itself
reports is then in nobody's hands, and "when it opens" read `door-open` as an opening: a door used
on a bolt that never moved was told as "opened", and a real unlock made while the door read open
could not be told at all, because the served word did not change.

The alarm needs the opposite. A door that opens on an armed house is an opening, whatever the bolt
says.

Three ways to know the bolt were weighed. The composer could write a second claimed field, but a
link the operator already saved carries its own list of fields, so every one would have to be
migrated or saved again. The bolt could be inferred from `lastOperation`, but not every lock
reports one, and a relock or a thumb-turn often has none. The provider could write a second field
itself, once per provider, for a problem that only the merge creates.

## Decision

`customize.overridable` takes an optional `nativeAs`: while an extension REPLACES the field, the
hub's merge serves the native value under that name. `lock-control` names it `boltState`. It is
optional, and absent means "nobody replaced it" or "the hub is older": never a guess.

A lock's slice has two readers. **"When it opens", "when it locks" and "left open for" are about
the bolt**: `lockBoltWordOf` is the only place that decides the bolt's word, and an unknown bolt is
no edge. **A rule of the alarm** hears the word, `door-open` included, exactly as before.
`lock-door-edge.ts` is the only place that says which of the two a rule is judged on, so
evaluation, camera capture and text agree.

**In doubt the door is heard: a rule is ordinary only when everything the hub can read says so**
(`ruleHearsDoorAsAlarm`). A rule is the alarm's when it is gated on a panel that is `armed_*`,
`arming`, `pending` or `triggered`; when an on-match Action pulls the panel, itself or through the
Actions it runs; when the steps of any of those Actions are not known; and when one of those steps,
at any depth, starts something whose content the hub cannot read (`stepRunsUnreadableContent`): a
script run, an external automation triggered, a button or scene pressed, an HTTP request. Stopping a
script, or enabling or disabling an automation, starts nothing and does not count. This is a
question of its own beside `ruleBelongsToAlarm`, which decides what an alarm rule does NOT hear and
where an unproven Action is therefore not the alarm's.

## Consequences

- A bolt that moves behind an open door is an event of its own. It adds a row to the timeline, with
  the bolt's word, and only rules that name an edge hear it: the alarm and the rules that name no
  edge are judged on the word, which did not change.
- With a hub that does not serve `boltState`, an unlock made behind an open door is told when the
  door closes.
- A lock that never read `locked` gives no notice to a "when it opens" rule: its bolt never moved.
- An ordinary rule whose on-match Action cannot be read hears the door. An Action declared by an
  addon has no readable steps, so a rule that runs one is always judged so.
- An ordinary rule that runs a script, triggers an external automation, presses a button or sends an
  HTTP request hears the door too, also when that has nothing to do with the alarm.
- **Known limit.** The hub reads what a rule runs, not what others do with the result. A rule that
  switches a device, or sends a message, on which a separate automation pulls the panel is judged
  ordinary, and an open door on a thrown bolt is not told by it. Gating the rule on the armed panel,
  or pulling the panel from its own Action, makes it the alarm's.
- An Action edited to pull the panel counts once the centre has read the Actions again (30 s).
- A lock that reports `door-open` by itself and returns to `locked` without ever saying `unlocked`
  is no opening for an ordinary rule.
- Another cap that declares an `overridable` field and has a reader of the native value uses
  `nativeAs`; it does not write a second claimed field.

## Enforcement

On every push (the affected-tests lane) and in `npm run test:related`: `lock-bolt-edge.spec.ts`
takes one opening of the door on a thrown bolt from the bus to an ordinary and to an armed rule;
`rule-engine-sensor-transition.spec.ts` holds the choice of rule, `sensor-transition-gate.spec.ts`
the bolt's edge, `alarm-locks-end-to-end.spec.ts` the panel and the Actions read again,
`field-ownership.spec.ts` and `device-state-mirror-ownership.spec.ts` the served
native value.

Nightly and in the on-demand Checks workflow only (`npm run test:heavy`, or `test:related` with
`DOMINEVO_HEAVY_SPECS=1`): `lock-bolt-edge.heavy.spec.ts` walks all the sequences from the bus to
the rules, armed and not armed, and `lock-operation-wiring.heavy.spec.ts` the wait for the lock's
own operation. That a new reader of a lock uses
`lockBoltWordOf` is review only.
