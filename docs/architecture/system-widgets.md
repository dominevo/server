---
title: The reads of the phone widgets that show the state of the system
last-verified: 2026-12-27
applies-to:
  - server/backend/src/device-tiles/health/**
  - packages/types/src/schemas/system-widgets.ts
covers:
  - server/backend/src/device-tiles/health/**
  - packages/types/src/schemas/system-widgets.ts
  - packages/types/src/device-health/**
---

# The reads of the system widgets

A phone widget has a few seconds and little memory. It asks one question and
draws the answer; every rule is the hub's. Four queries on `device-tiles` (the
hub's own provider) serve them:

| Method | Answers | Who |
| --- | --- | --- |
| `getDeviceAttention` | low batteries, consumables to replace, devices offline | every person, about the devices they may see |
| `getSystemSummary` | those three, plus nodes down, updates waiting, storage nearly full: a state, a count and the three worst | administrators |
| `getClusterSummary` | each node with CPU and memory, the analysis load, the hottest node | administrators |
| `getRecordingSummary` | each recorded camera and how long its footage goes back, the space per storage class | administrators |

The shapes are in `packages/types/src/schemas/system-widgets.ts`.

## Who may ask

The credential of a phone or a watch already reaches `device-tiles`, and nothing
was added to it. The provider decides, from the person as they are at that
moment: `health-reads.ts` reads the role live, before any source is read and
once more before the answer leaves, so somebody who stops being an administrator
gets `{ status: 'refused', reason: 'not-admin' }` at the next call. A share view
is refused too. No answer is kept per person: only the sources are held.

`getDeviceAttention` drops the devices a person may not see **before** anything
is counted. Names, places, `total` and `unread` therefore speak of their devices
only, and the name of a parent they may not see is left out. See
[D1289](../decisions/adr-1289-the-widget-reads-decide-on-the-person-in-the-provider.md).

## One rule with the notifications

`packages/types/src/device-health/` holds the rules, and the notification centre
imports the same functions for when a battery is low (`battery-band.ts`) and when
a consumable is due (`consumable-band.ts`, `supply-band.ts`,
`consumable-reading.ts`). For a device offline (`device-liveness.ts`) the two
share only the 90 s and what an accessory is: the notification follows the events
with a ledger of its own, the read judges the state as it stands. Both leave out
a state nobody confirmed (`unknown`, `presumed`), each in its own code: change
one with the other.
The storage band is the one the storage notifications hold
(`StorageLocation.pressure`). What the centre already knows, the threshold in
force and since when an episode is open, comes from
`notification-rules.getStandingState`.

- A battery threshold other than the notification's has no episode, so `since`
  is `null` there.
- A device that sleeps on battery is online: `device-status` keeps sleeping
  apart from reachable. A disabled device is not in the fleet. Neither counts as
  offline, and neither do accessories.
- A node needs attention from 90 % CPU, as the mean of the last five minutes,
  and from 85 % memory (`node-load.ts`).

## Where the numbers come from

No call wakes a device or walks the recordings.

| Part | Source |
| --- | --- |
| Devices | the state the hub mirrors (`fleet-snapshot.ts`) |
| Since when, updates, nodes down | `notification-rules.getStandingState`, the ledgers of the notifications |
| CPU, memory, temperature | the mirror of the `metrics.node-resources-snapshot` event; older than 150 s is not known. CPU is the mean of the last five minutes, in the summaries and in a `node-metric` value alike |
| Analysis | `pipeline-runner.getLocalLoad`, asked of each node by itself: one that hangs or fails is counted in `unread` and the two numbers are without it. `camerasAnalysed` counts the cameras attached now: one that waits for motion is not among them |
| Cameras, footage | `recording-archive.getFleetState`, from the recorder's memory and ledger |
| Space | the capacity on `StorageLocation`; `volumeId` tells two locations on one disk apart from two disks |

Each source is read through `held-read.ts`: at most 2.5 s, shared by the calls
that arrive together, held for 15 s. One that fails or is late makes **its own
part** `unread` or `unknown`, with `null` numbers, and never the whole answer.
The devices and their states are held the same way, so they are at most that old;
who asks is judged on every answer, after the hold.

## The state of a part of the summary

One rule for all six (`partOf` in `system-summary.ts`):

| Found wrong | Read | State |
| --- | --- | --- |
| something | however much | `attention`, with the count |
| nothing | something, and how much was not read is known | `fine`; `unread` says how much is missing |
| nothing | there is nothing to read | `fine` |
| nothing | nothing of what there is, or how much is missing is not known (a node list without its history) | `unknown`, `count: null` |

Used space is one calculation, `storage-space.ts`, for the summary and for the
recordings: per class, each disk once, `(total - free) / total`. `heldBytes` is
what the system itself holds there, which is less when the disk serves other
things too.

## Bounds

Rows are at most 100 per list, sorted worst first and then cut, and `total` is
the number before the cut. Texts are cut at 80 characters. With `limit: 30` the
largest `getDeviceAttention` is about 38 KB, with 100 about 127 KB.
