---
id: D1311
title: A covered device that does not answer is named when the alarm arms, holds nothing back, and gets no command
status: accepted
date: 2026-12-28
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-not-answering.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-not-answering-text.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-openings.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-lock-keeper.ts
---

## Context

The arm check (D630) and the lock keeper (D1296) read the last state a device told, and neither
looked at whether the device still answers. A lock out of reach whose last word was `locked` counted
as secure and nobody was told. One whose last word was `unlocked` counted as open, and the alarm
could send it a command on the strength of an old state. The sensor table showed "offline" beside
the same device all along.

## Decision

1. **A covered opening that does not answer is neither secure nor open.** Every arm that reads the
   openings names it beside the open ones, with the last state it told and when, or without a time
   nobody knows. It never blocks, never asks for a confirmation and is not left out of the arm: the
   alarm arms as it would without it. The alarm watches it again as soon as it answers.
2. **No command goes to a lock that does not answer.** Such a read is a failed read of D1296: tried
   once more after 5 s, then the command is dropped, not owed. Once the lock answers, only the rules
   of D1296 apply, from what it says then.
3. **"Does not answer" is read in one place**, `isNotAnswering`, from the `device-status` slice
   through `deviceLivenessVerdict`: known offline, or `unknown` (not heard since the process
   started, D1099). The hold-off of that verdict is not applied: it keeps a restart from being
   announced as an outage, and here the question is whether a command would arrive now.
4. **`presumed` does not answer.** The hub writes it after a restart when the last confirmed reading
   was offline and only the integration spoke since. A lock with a flat battery reads so, with its
   last state still `unlocked`: it is named, and it gets no command at arming nor at an interval.
   The hub removes the mark on the device's own word: its driver says online, or a `lastSeenAt`
   newer than the presumption. The change time of a state is not taken as proof: it may be the
   provider reading its own copy again, or the echo of a command.
5. **A provider that never says counts as answering**: no slice, or an unreadable one. How long ago
   a device was heard is not looked at, so a battery sensor that sleeps is not named while its
   provider keeps it online.
6. **Each device is told under one heading**, in the push text, the history, the group summary and
   the drawing. One named as not answering is neither under Excluded nor under Active, nor in the
   counts of the title. One the person left out with Arm anyway is only among the bypassed ones,
   and one that refuses the arm is only among the open ones.
7. **An old state changes nothing that was kept.** It does not move the exclusion of a device left
   out of the arm, and an old `locked` does not clear the failure of a lock that did not lock.

## Consequences

- An offline device that last told "open" no longer refuses the arm. It is named instead.
- A device confirmed with Arm anyway that stops answering before the second read stays left out, as
  any device that read cannot vouch for (D630).
- Secure on arm sends nothing to a cover or a switch that does not answer either: it is not open.
- The list is the one read at arming. The message at the end of the exit delay repeats it, and a
  device that came back in those seconds is still named.
- For up to two minutes after a restart devices not heard yet are named (the bound of D1099).
- A device still presumed online does not refuse the arm when its last state is open, and is not
  secured either: an open window or cover of it is only named. So a driver must confirm the online
  its devices are seeded with, once it has their answer; one that speaks only when the value changes
  leaves them presumed until it says offline and online again.
- A mute silences the notifications of a device, not its part in the arm: a muted device is checked
  like any other, and one that does not answer is named as that and not as excluded.
- A provider that knows only that its own link is up cannot tell that one device is out of reach.
  That device is believed, as before.
- The Homematic provider knows both: a device answers when the CCU is connected and can reach it
  (`UNREACH`; `STICKY_UNREACH` is history). Its container and all its children agree on that, so a
  lock behind a CCU that stays connected is named too (`HmReachWatch`). Whether the state each of
  them shows is known is its own: a lock can be presumed beside a sensor of the same device that is
  not. A device the CCU removes is offline.
  "The CCU" there is the interface the device is on: each interface (radio, wired, groups) has its
  own connection, and one that is back does not vouch for the devices of one still down. A device
  whose interface is not known is not vouched for while any interface is down (planning#1721).
  The library recovers each interface by itself and says `CONNECTED` only after it read the values
  again; the addon asks the CCU nothing of its own. A value the library could not read again
  (`valueUnread`), kept or not, puts the devices that show it (state, reachability, sabotage) back
  to presumed until the CCU tells it, changed (`valueChanged`) or as it was (`valueConfirmed`), and
  an unread flag never clears a fault.
  A flag not read yet confirms nothing: after an outage the device is only presumed online, so it
  still does not answer here, until the CCU reports the flag. Connection settings that fail take
  the devices offline; a change that connects says nothing in between.
- The live view of the alarm lists such a device as unknown, like the arm check. The sensor table
  keeps the last state beside "offline".

## Enforcement

`alarm-not-answering.spec.ts` (who counts), `alarm-lock-keeper.spec.ts` (no command, no late one),
`alarm-arm-refusal.spec.ts` (nothing held back), `alarm-mode-coverage.spec.ts` and
`alarm-content.spec.ts` (one heading per device), `alarm-notifications.heavy.spec.ts` (exclusions),
`alarm-locks-end-to-end.spec.ts` (message, log and commands through the real centre and panel).
`device-presumed-online.spec.ts` holds what ends a presumption.
