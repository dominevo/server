---
id: D1296
title: The alarm locks what it secures unless it already reads locked, and says when one did not lock
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-lock-*.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-relock-settings.ts
  - packages/addon-post-analysis/src/notification-center/alarm-locks.ts
  - packages/types/src/notification/alarm-relock.ts
  - packages/addon-matter-broker/src/devices/matter-endpoint-lock.ts
---

## Context

Secure on arm commanded only the devices that read as open. A lock whose own state is wrong reads
`locked` while its door is not: it was skipped on every arm, without a line in the log. One forced
command corrects the state, and may end `jammed`. Nobody looked at that outcome.

The command has a side effect the alarm itself watches. A bolt that meets something reports
`locking`, then `unlocked`, then `jammed` within seconds, and an alarm rule matches a lock that is
not `locked`. Locking for safety could set off the siren at night.

## Decision

1. **A lock that reads `locked` gets no command, for any reason** (amended 2026-12-27, below). The
   state is read right before each command, not taken from an older copy. On every arm the alarm
   sends `lock` to each lock the mode secures that reads anything else: `unlocked`, `unlocking`,
   `jammed`, and `locking` when it still says so after 45 s. A read that failed, on arm or after
   an opening, is tried once more 5 s later. An unknown state sends nothing and is read neither
   as open nor as secure (D49). Nor is anything sent with a door KNOWN to be open
   (`door-open`, or an open contact on the same device); that command is owed until the door
   closes. Covers and switches are unchanged. The arm never waits for a lock and is never refused
   because of one.
2. **While armed it locks again after every opening**, 10 s after the door last closed, and at an
   interval only where the operator set one (`relockEvery`, per mode and lock, 15 minutes at
   least, off by default). The interval sends only to a lock that reads `unlocked`.
3. **Each command is watched until the lock is locked, or judged within 45 s**: `jammed`,
   `not-locked`, `no-answer`, `command-failed`. A lock that says `locked` without having shown its
   bolt running (`locking`, or a lock operation it reported) is judged at 55 s. That bound is an
   ASSUMPTION: one correction was seen about 50 s after a command, and no lock promises one. A
   reported lock operation is an arrival, also while the state still says `locking`. One that
   was `locked` and since then said only `locking` is `not-known`:
   neither a success nor a failure, only a log line. A failure is one
   `alarm-lock-failed` for that lock, once per problem; a lock seen to become locked ends the
   problem. After a jam no automatic command goes to that lock until its state changes or the next
   arm.
4. **What the command makes the lock report is the alarm's, not an intrusion.** An allow list: only
   the lock's own `locking`, `locked`, `unlocking`, `unlocked` and `jammed`, from the command to its
   outcome and for 60 s after a failure. Such a match does not press the panel, runs no action of
   the alarm rule and is not pushed; each is logged. The events a lock sends beside its state have
   their own list, by token: `locked`, a jam, and an `unlocked` that names no credential of a
   person. An open door (the word or a contact), tamper, a forced lock, any other event of that
   device and any word not in a list always count, whatever their timestamp. The window ends at once with a door that opens on that device or an unlock made with
   a person's credential, and 115 s after the command at the latest, whatever the clock does.
5. **A lock is not fought.** One unlocked on purpose while armed stays unlocked until its door opens
   and closes, or a full interval passes. One that locked itself after an opening is left alone, as any
   lock that reads `locked`.
6. **A provider does not announce a move that is not one.** A Matter lock reports its state only
   when it changes, so its provider writes `locking` / `unlocking` only when the lock is not
   already where the command takes it.

The cases around it: an entry delay or a siren defers every command until the panel is armed again;
a disarm drops what is owed; a mode change is a new arm, and a command still running is not
repeated; a profile switch sends nothing, and a changed interval counts from then. What the keeper
is in the middle of is persisted with the panel. After a restart nothing is sent for 60 s, then one
lock every 5 s, and a command the restart cut is judged by reading, never sent again. When the
clock is set back, what is owed and the interval count from the new time, the window of a command
sent before it closes, and one line per lock says so.

## Amendment (2026-12-27): no command to a lock that reads locked

The first version sent the command on every arm, and at the interval, whatever the lock reported,
to correct a lock that wrongly says `locked`. On real locks a command to a bolt that was already
thrown made it jam, and the door ended UNLOCKED: the correction caused the very state it was meant
to find. A lock whose own state is wrong is rarer than a lock that jams on a needless command, so
the alarm now trusts `locked`.

What this gives up: a lock that says `locked` and is not stays as it is, and the alarm does not
know. The skip is one log line per lock (`reason: locked`). It opens no window of our own commands,
so a move of that lock counts for the alarm at once, and it is never told as a failure.

## Consequences

- The alarm must know the outcome, so it reads the lock every 2 s while a command runs. At most
  four commands wait for an answer at once.
- A lock with neither a door word nor a contact on the same device cannot be locked again after an
  opening; only the interval covers it. A door that opens and closes while the hub is down is not
  seen, and `jammed` hides a door the lock only mirrors.
- How long the window lasts: 10 s after a bolt seen running ends `locked`; 55 s from the command
  when the lock never showed it running; 60 s more after a failure. An unlock in that time with
  neither a credential nor an open door (the thumb turn, a lock forced without its door being
  seen) reads the same as the bolt backing out and does not set the alarm off. While the command is
  still being judged it is told as a lock that did not lock. A contact on the door closes that gap.
- A correction that comes later than 55 s after the command counts as the lock's own move: an
  alarm rule that watches the lock is set off by it.
- A lock that was `locked`, says `locking` and stops there is not told: nothing shows that it left.
- A provider that writes `locked` itself when it sends the command looks like a lock that reported
  it. A later correction is caught until 55 s; without one, the alarm takes it as locked.
- The lock also locks again after somebody steps out while the alarm is armed at home: 10 s after
  the door closes they are outside a locked door.
- `alarm-lock-failed` is new, so no stored rule lists it. A rule that lists another status kind of
  the alarm hears it as a stand-in: it notifies, with the event's own words, and runs no action.
  A rule only on `alarm-pending` / `alarm-triggered` does not. When nobody is told, a WARN says so.
- An interval undoes, one full interval later, an unlock somebody made on purpose; hence off by
  default and the floor.
- The last failure of each lock is kept for the screens (`live.locks` of `getAlarmConfig`) until
  the lock is seen `locked`, by a command or not; after a jam, only once that jam's 45 s are over. A lock that is absent there is not known, never "no failure" (D315).

## Enforcement

`alarm-lock-keeper.spec.ts` (timing, door rule, restart, bounds) and
`alarm-locks-end-to-end.spec.ts` (the real centre and panel: the jam sequence sets nothing off, a
real opening in the same seconds does, what is never held, who is told).
`matter-lock-command-state.spec.ts` (the state while a command runs). Each rule above was removed
in turn and a spec failed.
