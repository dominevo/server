---
id: D1260
title: The hub works out an automatic widget once for everybody and answers each person with what they may see
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/types/src/device-rule/**
  - packages/types/src/schemas/dashboard-auto-widgets.ts
  - server/backend/src/device-tiles/resolve-widgets.ts
  - server/backend/src/device-tiles/fleet-snapshot.ts
  - server/backend/src/device-tiles/device-facts.ts
  - server/backend/src/device-tiles/shared-read.ts
  - packages/addon-admin-ui/src/dashboards/widgets/AutoListWidget.tsx
  - packages/addon-admin-ui/src/dashboards/widgets/ComputedValueWidget.tsx
---

## Context

Two dashboard widgets have no fixed answer: `auto-list` draws the devices a rule finds now (the
lights left on), `computed-value` draws one number out of several devices. Working them out in the
browser would need the state of the whole house in every open page, and would send each person the
names and readings of devices they may not see. A page that asks on a timer costs the same on every
wall tablet, all day.

A shared answer has the opposite fault. "3 of 12 cannot be read" tells a guest that twelve exist, and
a sum that quietly leaves a member out is a different, believable number.

## Decision

`deviceTiles.resolveWidgets` works out all such widgets of a page in one call. The house is read at
most once a second for everybody, BEFORE anybody's rights, and that read never leaves the hub. Every
answer is made of it after filtering for the person who asks: rows, order, cut, `matched`, `checked`,
`unread` and `watch`.

- A device the person may not see is not mentioned in a list or a count. In a value, which names its
  devices in the document, it is a reading that is missing.
- What a device takes from another one, the room of the device it is folded under, is given only to who
  sees that one too. Without it the device has no room: in the answer, in the order and for a rule that
  names rooms.
- What is missing is said, never taken for 0 or for "nothing" (D393, D315). A mean, a median, the
  lowest, the highest and a count are given with how many answered; a sum, a difference and a formula
  give no number without every member. An empty list hides its widget only when everything answered.
  A device that did not answer is `unread` also under a rule that tests nothing.
- A device that was removed, or that the new owner of a copy cannot see, keeps its place among the
  readings without its id (`deviceId: null`). A sum, a difference and a formula then have no number, and
  the card says that a device was removed; it does not become the smaller sum of the others. The place
  goes only when an administrator says so in the settings. The widget itself stays, also when the device
  its tap opened is gone.
- A reading is one the device offers, with addresses without their credentials, also in a formula
  (D1258).
- A rule or a calculation this version does not know is kept, and its card says that it cannot be read:
  a page made on a newer hub must open after the update is taken back. It is not part of the schema of
  the document; the hub refuses it only where somebody writes it, and lets one through that is stored
  already.
- Readings are put together only when they measure the same thing. Two whose quantity is not known are
  not the same one: there is no number, and the reason is said (`unknown`). A number without a unit
  (`none`) measures the same thing only as the same reading of another device: two food levels have a
  sum, a food level and an error code have none (`mixed`). When it is the device that declares `none`,
  two of them count as not known. This holds for every operation but a formula, whose writer says how
  its readings go together, and a count, which adds no readings.
- An answer that could not be read again stays, is said to be old and hides nothing, also when it is
  an answer without a number.
- Nobody waits more than 10 s. That covers all of an answer: the house, the rights and what the devices
  offer. After it the call is refused and the page says that what it shows may be old.
- Two whole-house reads never run side by side, with one exception: a read that has not ended after 60 s
  is given up and the next may start, or one call that hangs would stop all the later ones. If it ends
  after all, it does not replace a newer one.
- What the house is made of (devices, rooms, capabilities, what they offer, their units and the role
  defaults) is held for 10 s from the end of its read. A read that took 10 s or more, whose askers were
  all refused, is held for 40 s: a page asks every 30 s, and on a hub that is always that slow it would
  otherwise never get an answer. States are read every time.
- A rule gives no access. A dashboard opens the devices in `devices` alone (D1241), and a row of a
  list is a device the person could already read.
- Only an administrator writes what a widget is worked out from (`rule`, `op`, `inputs`, `expr`). The
  hub refuses a new or changed one from anybody else and lets an unchanged one through, so others can
  still move the widget, name it and choose its colours.
- A page asks again when a device in `watch` changes, two seconds apart at the least, and at an
  interval because an event may be lost.

## Consequences

- The hub is updated before the page: a page on an older hub says that the hub needs an update.
- Thresholds are kept in the base unit, which the answer names (`baseUnit`). A formula reads base
  units too and the editor lists them beside each reading.
- A formula has no memory: the functions that remember what came before are refused.
- A sum or a mean over a rule ("all the temperatures upstairs") is not offered. Only the count is.
- A light switched off from a list keeps its row for five seconds, drawn as off, so that the list does
  not move under the finger.

- A device moved to another room, a changed unit or a changed role default can take 10 s to show in
  these widgets, and up to 40 s plus the time of the read on a hub that needs 10 s or more to read the
  house. The answer does not say so.

## Measured

2026-12-25, one run on a loaded development machine (load average 21, Node 24), in-process fakes for
the device manager and the states, so without the cost of the real ones or of the wait that gathers
callers. 300 devices, 20 rooms, one call for 20 widgets (10 lists, 10 values of up to 32 readings), a
person who does not see one device in seven:

| | p50 | p95 |
| --- | --- | --- |
| the house is held (200 calls) | 13.0 ms | 29.5 ms |
| the house is read again (30 calls) | 14.5 ms | 30.8 ms |

The first call took 26.1 ms and asked 69 devices what they offer; the 200 after it asked none. No real
hub was measured.

## Enforcement

Specs only. `server/backend/src/device-tiles/__tests__/resolve-widgets.spec.ts` (rights, missing
readings, one read for many callers, the limits and how long the house is held), `packages/types/src/__tests__/dashboard-auto-widgets.spec.ts`,
`packages/system/src/builtins/local-auth/dashboards/__tests__/auto-widgets.spec.ts` (who may save,
what a newer hub left), `removal-hook.spec.ts` beside it,
and in `packages/addon-admin-ui/src/dashboards` `auto-widgets.spec.tsx`, `pressed-rows.spec.tsx`,
`auto-list.spec.tsx` and `computed-value.spec.tsx`.
