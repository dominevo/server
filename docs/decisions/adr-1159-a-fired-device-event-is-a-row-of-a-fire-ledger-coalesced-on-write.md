---
id: D1159
title: A fired device event is a row of a fire ledger, coalesced on write; it is never a history series
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/system/src/builtins/device-history/transitions/**
  - packages/types/src/audit/device-transition.ts
  - packages/types/src/capabilities/event-emitter.cap.ts
---

## Context

A button or a knob (cap `event-emitter`) fires events: `single`, `double`, `hold`,
`rotate_left`. Nothing recorded them. The cap declares `history: 'none'` with the
comment "events live in ledgers", and no such ledger existed. The Interactions list
of a device reads `device-transitions`: the stored commands (D1022) and the changes
derived from the device's history series (D1084). A button has neither, so its list
showed only online flips.

The first idea was an enum `history` block on `lastEvent.eventType`. An enum series
is change-only: two `single` presses in a row are one point, and a press is not a
state that holds until the next one. A counter series loses which event fired.

## Decision

Each fire is a row of the record kind `device-event-fires` (events database, class
`ledger`, owner `device-history`). The device-history builtin writes it from
`EventCategory.EventEmitted`, using the payload's `deviceId`, `eventType`,
`sourceId` and `timestamp`. `deviceTransitions.listTransitions` merges the rows as
device rows: cap `event-emitter`, field `event`, `to` the event, outcome and actor
`device`, and a `fire` object with the burst (`eventType`, `sourceId`, `lastAt`,
`count`).

Consecutive fires of the same event of the same part of a device are ONE row while
each fire comes less than 1 s after the previous fire of the burst
(`FIRE_BURST_WINDOW_MS`, the operator's choice) and the row is under 60 s long
(`FIRE_BURST_MAX_MS`). The row keeps the first fire as `at`, the last as `lastAt`
and a `count`. The rule runs on write, in `event-fires-ledger.ts`, from in-memory
state only: the open burst is never read back from the store (D49). A burst is
written once when it opens and at most once per 2 s (`FIRE_FLUSH_MS`) while it
grows. One device opens at most 60 rows per minute (`FIRE_ROWS_PER_MINUTE_MAX`);
fires past it are refused, counted and logged with the device (D391).

Retention is the command ledger's: the same retention pass, the same
`transitionDays`, one cutoff. A removed device's rows are deleted by the existing
`device-removal-hook` of device-history (D865), under the count `deviceEventFires`.

## Consequences

- `EventEmitted` is telemetry and may be dropped (D8, D11). A fire the bus lost is
  a press missing from the history. That is accepted: nothing reads this ledger to
  decide a state, an automation or a notification.
- A burst still open when the process dies keeps the count of its last write, at
  most 2 s behind. After a restart the next fire opens a new row.
- The burst rule differs from the derived changes' (D1084), which nets a FIELD from
  its value before a burst to its value after. A fire has no value to net: the count
  is the fact.
- The fleet list (`listRecentTransitions`) and `getTransition` still answer stored
  commands only.
- The event is shown by its native token. The device's event vocabulary (D1044) is
  not joined on read.
- The device card's own event list (`history.events`) stays unfed: with
  `device-transitions` present the Interactions pane already shows the fires, and
  without it there is no ledger to read.

## Enforcement

Specs on the real records engine: `event-fires-ledger.spec.ts` (one row per press,
the burst rule, the write bound, the refusals, sweep, removal),
`transitions-service.spec.ts` (the merge under one cursor, the filters, the shared
sweep) and `device-history-readiness.spec.ts` (the bus subscription, the removal
hook). No guard.
