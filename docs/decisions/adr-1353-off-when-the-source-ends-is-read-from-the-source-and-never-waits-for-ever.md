---
id: D1353
title: '"Off when the source ends" is read from the source itself, and never waits for ever'
status: accepted
date: 2027-01-02
supersedes:
applies-to:
  - packages/types/src/automation/source-ends.ts
  - packages/types/src/automation/area-presence.ts
  - packages/types/src/automation/on-for.ts
  - packages/types/src/automation/run/device-commands.ts
  - packages/types/src/template/linked-trigger.ts
  - packages/addon-admin-ui/src/components/device-do-action/TurnOffField.tsx
---

Amends [D1315](adr-1315-a-timed-turn-on-is-one-action-its-deadline-is-stored-and-it-never-turns-off-what-a-person-turned-on.md)
and [D1312](adr-1312-off-when-the-area-is-empty-is-read-from-the-zone-count-and-never-waits-for-ever.md);
the hold it uses is [D1092](adr-1092-on-for-a-time-is-a-hold-outside-the-run-and-only-what-it-turned-on-is-turned-off.md)'s.

## Context

"Turn on, off after a time" counts the time from the event that started it. A motion sensor does
not report an instant: it says "motion" for as long as it sees some, and most hold the reading a
minute or more after the last movement. With a time shorter than that, the time always runs out
while the sensor still says "motion", and the light goes off under somebody who is still there.
The sensor reports nothing new while its reading lasts, so nothing starts the time again. The
operator's only way out was a time long enough to cover the longest stay, which is also how long
the light stays on after a short one.

The same holds for every trigger that is a reading with two values: a door that is open, presence,
a switch that is on.

Three ways were weighed:

- **Change what "after a time" means** for a two-state source. Refused: links that work today would
  change without anybody asking, and a door contact whose light is meant to go off while the door
  stays open has no way to say so any more.
- **Let the hub's timer do it** (`timed-run`, D1315). Refused: the hub's timer knows a device and a
  deadline. Which reading started the run, and what its rest value is, only the automation knows.
- **Wait for the event that ends it** (a second trigger on the value going back). Refused: an event
  may be dropped (D8), and a missed one would leave the light on with nothing owing its off.

## Decision

"Turn off" has a fourth choice beside never, after a time and when the area is empty: **when the
source ends**. On the wire the step carries `onFor: { seconds, whenSourceEnds: true }`, a linked
trigger `onForSourceEnds: true`. Absent is exactly what it was: nothing stored is converted.

- **A source is a trigger on a value that becomes true or false** (`device-becomes` with a boolean
  `becomes`, no operator). The value that fires is the source active; the other one is the source
  at rest. The choice is refused when any trigger of the automation is something else (a button, a
  detection, a schedule, a threshold, a text value), together with "when the area is empty", with a
  time held in a variable, and outside an automation (an Action, a schedule point, a notification
  rule's list): nothing there was started by a source.
- **It is a hold of the automation** (D1092), with the rules of D1315 unchanged: on only if it is
  off, what a person turned on is left alone, a report of "off" ends the hold, a timed off already
  pending is taken over.
- **The wait is the area wait** (D1312), given another reading. `HoldWatch` in `area-presence.ts`
  is told what to read and how; `source-ends.ts` gives it the source's own field. Active: the wait
  does not run. At rest: it runs, and the device goes off when it is over. Active again: it starts
  over. With several triggers the device goes off only after all of them are at rest.
- **The state is read, an event only makes the read sooner.** The sources are read when the hold
  starts, when the block starts again with a hold stored, at every report of a source device, and
  every five seconds while a hold waits. A dropped event delays the off by at most that.
- **Unknown is not at rest.** A source that cannot be read, or whose device is offline (its last
  value is kept, and says nothing), stops the wait where it is. After thirty minutes with nothing
  known the hold ends and the device goes off. Over everything stands the device's own run limit,
  at most a day.
- **After a restart** a stored hold waits on every two-state trigger of the automation, from a read
  made at once. If the automation no longer waits for its source, the hold ends within the longest
  time the automation now holds a device for.
- **In the pages** the choice is worded by the source: "When motion ends", "When it closes again",
  and "When it goes back to how it was" for every other reading or a mix. It is offered only where
  it would be accepted, and a new link from motion is proposed with it. A stored choice stays
  listed where it is no longer offered, and leaves a link with the first source that has no end, so
  the link can still be saved.

## Consequences

The light stays on for as long as the sensor says "motion", plus the time: with a sensor that holds
its reading for ninety seconds and a time of five, that is at least ninety-five seconds after the
last movement it saw. The time is what the operator adds, not the whole stay.

A link mixing a button with a motion sensor cannot use the choice; it keeps "after a time". A
source on a text value (a lock that becomes "unlocked") is not a two-state source here, though it
may have two values in practice.

A hold costs two state reads per source every five seconds while it waits.

## Enforcement

`on-for-source.spec.ts` (a reading longer than the time, a new reading during the wait, a restart
with the source active and at rest, a source offline or unreadable, a device a person turned on,
two sources, the run limit, the absent field), `on-for.spec.ts` (where it is refused),
`linked-trigger.spec.ts`, `builtin-automation-templates.spec.ts`, `TurnOffField.spec.tsx`,
`linked-triggers-model.spec.ts`, `useDeviceLinks.state.heavy.spec.tsx` and
`source-end-context.spec.tsx`.
