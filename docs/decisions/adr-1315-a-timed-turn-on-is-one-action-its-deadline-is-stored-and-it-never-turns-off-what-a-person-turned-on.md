---
id: D1315
title: 'A timed "Turn on" is one action, its deadline is stored, and it never turns off what a person turned on'
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/types/src/automation/on-for.ts
  - packages/types/src/automation/retired-timed-runs.ts
  - packages/types/src/automation/run/device-commands.ts
  - packages/system/src/builtins/core-blocks/timed-run/**
  - packages/addon-admin-ui/src/components/device-do-action/TurnOffField.tsx
---

Amends [D993](adr-0993-a-timed-run-is-a-durable-deadline-owned-by-core-blocks.md), [D1097](adr-1097-a-timed-run-is-offered-on-every-device-that-has-a-switch.md), [D1092](adr-1092-on-for-a-time-is-a-hold-outside-the-run-and-only-what-it-turned-on-is-turned-off.md) and [D1312](adr-1312-off-when-the-area-is-empty-is-read-from-the-zone-count-and-never-waits-for-ever.md).

## Context

"Leave it on for a while" had three entries: "Turn on" with an off after it, kept by the running
automation, and "Run for minutes" and "Run for seconds", kept by the hub as a deadline (D993).
They differed in what the operator cannot see: the first lost its time when the automation was
replaced at the wrong moment, the other two switched off a device a person had turned on, and
refused a time over the maximum instead of running for the maximum.

## Decision

There is one action, "Turn on", with one option, "Turn off": never, after a time, or when the area
is empty. On the wire the step carries `onFor: { seconds, unit?, whenAreaEmpty? }`; absent is never.

- **After a time** is the hub's: every runner calls `timedRun.turnOnFor`, and the deadline is a
  stored row, as for D993. This holds for links, automations, actions, schedules and remote buttons.
- **When the area is empty** stays with the automation that sees the area (D1312), and is accepted
  only there.
- **What was on is judged by who turned it on.** Off: a row is stored, the device is turned on, the
  off is armed. On with an off pending: the deadline is replaced and nothing is sent. On with none
  pending: a person turned it on, so nothing is sent and nothing is armed.
- **An unknown state** with an off pending sends the on again and restarts the time, so it is never
  left on for ever. With none pending nothing is sent and the step fails, so nothing is turned off
  that a person may have turned on.
- Requests for one device are taken one at a time. A reading that arrives just after a command and
  still shows the state before it is that command's echo, not a person.
- A time over the maximum of the device is cut to it, with a warning. `runFor` still refuses.
- `runFor`, `cancel` and the timers of the device cards are a person's own request and are
  unchanged. `runFor` is no longer in any menu (D1097 offered it there).
- The actions with a way back are a closed table (`switch.on`, `petFountain.pumpOn`). A cover, a
  lock, a gate or a door is not in it.

Stored recipes, links, actions, schedules and templates are converted when the hub starts, before
anything reads them. Generated code is generated again; code edited by hand is left as it is and
named in the log. A failed read converts nothing of its kind and is tried again.

## Consequences

A card run a person started counts as a pending off: a link that fires meanwhile replaces its
deadline. A device held by an area link and turned on by a timed action is kept by both, and the
earlier of the two turns it off. Notification buttons carry no values, so there "Turn on" has no
time. An automation somebody ejected to code that still names a retired action keeps failing at
that step until it is edited; the log says which.

## Enforcement

`core-blocks/__tests__/timed-run-service.spec.ts` (who turned it on, unknown state, two requests at
one instant, echoes), `retired-runs-conversion.spec.ts` (a marked field survives, a second pass
writes nothing, a failed page converts nothing, a hand edit is left), `retired-timed-runs.spec.ts`,
the automation parity specs, and `TurnOffField.spec.tsx`.
