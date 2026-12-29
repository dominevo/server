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
- **An unknown state** sends the on and arms the off, with an off pending or without, and says so in
  the log. "A person turned it on" is said only of a device known to be on. An area hold keeps
  D1092's rule: with a state it cannot read and nothing pending it sends nothing.
- **An area takes a pending off over.** A hold until the area is empty that starts while a timed off
  is pending stores itself, then releases the deadline (`timedRun.releaseOff`): the device goes off
  when the area is empty. An off that is due, or stored and not read back yet, counts as pending. If
  the off left meanwhile the device is turned on again, and that on may fail: one that never arrived
  cannot be told from a late one, so the hold stays and the off is sent when the area is empty. A
  person who turned the device on in between is overruled then; a light on for ever is worse. If the
  deadline cannot be dropped both stand, and the earlier one turns it off. While the timer is asked, a report
  of "off" does not end the hold: it is judged with the answer, so no order of off, report and answer
  leaves the device on with nobody owing its off. The other way round the time is ignored: a device
  held for an area is on, and stays with the area.
- Requests for one device are taken one at a time. A reading that arrives just after a command and
  still shows the state before it is that command's echo, not a person.
- A time over the maximum of the device is cut to it, with a warning. `runFor` still refuses.
- `runFor`, `cancel` and the timers of the device cards are a person's own request and are
  unchanged. `runFor` is no longer in any menu (D1097 offered it there). `runFor` and `turnOnFor`
  keep a name in the vocabulary (`spokenCommands`): they are commands whose author is recorded and
  whose device is read again (D1062), and a history says them in words.
- The actions with a way back are a closed table (`switch.on`, `petFountain.pumpOn`). A cover, a
  lock, a gate or a door is not in it.

Stored recipes, links, actions, schedules and templates are converted when the hub starts, before
anything reads them. Generated code is generated again; code edited by hand is left as it is and
named in the log. Each row stands alone: one that cannot be moved is named with the reason, and
stops neither the others nor the start. A failed read or write is tried again while the hub runs;
a block already loaded is then rewritten through the store that holds it. The binding of a remote
button is read in the new form by its schema. A notification rule whose command filter names a
retired action is read as naming both `timedRun.runFor` and `timedRun.turnOnFor`, and the log says
so. A save that still names a retired action, from a page
opened before the upgrade, is refused with what to do.

## Consequences

A card run a person started counts as a pending off: a link that fires meanwhile replaces its
deadline, and an area link takes it over. Notification buttons carry no values, so there "Turn on"
has no time and its picker does not offer one. An automation somebody ejected to code that still
names a retired action keeps failing at that step until it is edited; the log says which. An Action
whose steps cannot be read stays in the list with the reason (`unreadable`) and does not run. An
Action with a timed "Turn on" of a plain lamp or plug can be started from a chat card, which says
when it goes off; what a card may not turn on is unchanged.

## Enforcement

`core-blocks/__tests__/timed-run-service.spec.ts` (who turned it on, unknown state, two requests at
one instant, echoes), `retired-runs-conversion.spec.ts` (a marked field survives, a second pass
writes nothing, a failed page converts nothing, a hand edit is left), `retired-timed-runs.spec.ts`,
`retired-runs-start.spec.ts` (through the addon: a bad row, the order, a late read, an old page),
`retired-runs-upgrade.spec.ts`, `on-for-area.spec.ts` (who takes over from whom),
`on-for-takeover.spec.ts` (every order of off, report and answer), the automation
parity specs, and `TurnOffField.spec.tsx`.
