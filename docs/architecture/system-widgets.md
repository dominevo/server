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
imports the same functions: when a battery is low (`battery-band.ts`), when a
consumable is due (`consumable-band.ts`, `supply-band.ts`,
`consumable-reading.ts`), when a device is offline (`device-liveness.ts`, 90 s).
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
| CPU, memory, temperature | the mirror of the `metrics.node-resources-snapshot` event; older than 150 s is not known |
| Analysis | the load each runner reports. `camerasAnalysed` counts the cameras attached now: one that waits for motion is not among them |
| Cameras, footage | `recording-archive.getFleetState`, from the recorder's memory and ledger |
| Space | the capacity on `StorageLocation`; `volumeId` tells two locations on one disk apart from two disks |

Each source is read through `held-read.ts`: at most 2.5 s, shared by the calls
that arrive together, held for 15 s. One that fails or is late makes **its own
part** `unread` or `unknown`, with `null` numbers, and never the whole answer.

Used space is one calculation, `storage-space.ts`, for the summary and for the
recordings: per class, each disk once, `(total - free) / total`. `heldBytes` is
what the system itself holds there, which is less when the disk serves other
things too.

## Bounds

Rows are at most 100 per list, sorted worst first and then cut, and `total` is
the number before the cut. Texts are cut at 80 characters. With `limit: 30` the
largest `getDeviceAttention` is about 38 KB, with 100 about 127 KB.
