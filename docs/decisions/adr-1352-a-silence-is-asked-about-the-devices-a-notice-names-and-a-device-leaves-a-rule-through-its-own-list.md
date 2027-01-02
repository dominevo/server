---
id: D1352
title: A silence is asked about the devices a notice names, and a device leaves a rule through the list the rule already has
status: accepted
date: 2027-01-02
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/silenced-devices.ts
  - packages/addon-post-analysis/src/notification-center/granted-snooze.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-summary-left-out.ts
---

## Context

A silence window is keyed on a device (D46, D133). A message about several devices (a list folded
from a burst, the scheduled state summary) is one row filed under the system device, with the
devices it names in `coveredDeviceIds`. Two keys were possible for such a row: the device it is
filed under, or the devices it names. Keyed on the carrier, a person's silence of a device says
nothing about a list that names it, and a silence pressed on a list is a window on the carrier:
it covers every message filed there and none of the devices listed.

The alternative considered for a list was a window kind of its own ("this list"). It was rejected:
a list has no identity that outlives the burst, so such a window would match nothing later, and a
person would hold two kinds of silence for the same device.

For taking a device out of a rule two shapes were possible: a new per-rule "ignored devices" list,
or the lists the rule already has (`systemEvent.deviceIds`, `systemEvent.excludeDeviceIds`, D636).
A third list would be a second source of truth the rule editor does not show.

## Decision

A silence is asked about the devices a notice names, never about its carrier. The send gate judges
a row that names several devices on each of them and silences it only when every one is
(`snoozeCoverage`, `deviceIds`). Before a list or a summary is built, a device silenced for the
recipient is left out of what that recipient gets, a list or a summary says how many were left
out (per section, when it is sent per section), and a message with nothing left is not sent. An
activity digest is built without the silenced cameras, as it is without the stopped ones. A row
that tells of a danger is never left out of a list.

A list names its devices (`listedDevices`) whatever else it says; `coveredDeviceIds` stays the
narrower fact that it is about devices ALONE. A pressed "Silence" opens one device window per
device named, except a device in danger; a message that names no device opens a window on its rule,
and a list that names only devices in danger offers no silence. Every press answers the windows it
opened, and taking it back ends exactly those.

A recipient that is a group of people is judged as a whole before the message is built: a device
leaves the group's list only for a window set for everybody or when every person behind the group
silenced it. At the send gate each member is judged on its own person's windows, as for a single
notice (planning#1557).

A device leaves a rule through the list the rule has: a rule with an include list loses the device
from it, and the last device cannot be removed (an empty include list means every device); a rule
with an exclude list, or with none, gains it in the exclude list. The change writes the rule's
full conditions through the rule's own update, and it is taken back only while the rule has not
been written since: a later edit is never overwritten (`rule-changed`). The comparison is made on
the stored rule at the write itself; a removal that lost the race is planned again on the new rule. Every row of a list carries
the id of its device, and both actions are granted by the delivery the row came with: the person is
read from the session and judged again at the press.

## Consequences

- A window on the system device silences no list that names a device: a list that also speaks of
  a node or a danger is asked about its devices and the system device together. Windows are bounded in time, so one stored
  earlier ends by its own clock; nothing migrates it.
- A member of a group who silenced only some devices of a list still gets the list whole: one
  delivery has one content. Their own single notices of those devices stay silenced.
- A row left out of a list is released alone and ended by the send gate, so the reason is in the
  history and the window's digest counts it. An item left out of a scheduled summary is counted
  in the summary's own note, not in a digest.
- A burst with one device left is that device's ordinary notice, with no count of the others.
- An alarm rule and a row that announces an intrusion are never silenced and never left out: the
  decision is `snoozeDecision` everywhere.
- A per-row silence may last longer than a button's (`NC_ROW_SILENCE_MINUTES`); it still ends by
  the clock.

## Enforcement

Specs: `silenced-devices.spec.ts`, `silence-reaches-lists.spec.ts`, `granted-snooze-devices.spec.ts`,
`state-summary-silenced-devices.spec.ts`, `list-names-devices.spec.ts`, `row-actions.spec.ts`,
`notification-rules-row-actions.router.spec.ts`, `notification-list-row-device.spec.ts`. No guard: review only for a new
path that builds one message out of several devices.
