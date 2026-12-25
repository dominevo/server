---
id: D1194
title: A location report is a batch, and the history records each fix at its own time
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/types/src/capabilities/personal-device-app.cap.ts
  - packages/system/src/builtins/personal-devices/devices/personal-device.ts
  - packages/system/src/builtins/personal-devices/devices/live-position.ts
  - packages/system/src/builtins/device-history/capture/capture-engine.ts
---

## Context

A phone reported one fix per call. After an offline gap it could send only the last one, so the
trail between was lost, and a fix sent late was stamped by the history at delivery time, drawing
a straight jump. Writing the history store from the addon was not an option: the capture engine
owns the change-only state (`recorded`), and a second writer would break it.

## Decision

`PersonalDeviceReportInput.locations` is an array of 1..500 fixes, oldest first; the last is the
current position (no `location`, no second path). The hub sorts an unsorted array (one debug
line) rather than refuse it. Each fix is judged alone (stale, future: ignored, ONE summary line
per report). The accepted trail goes to `device-history.recordCapSamples` first, each fix at its
own `fixAt`, through the live capture rules; then the live state moves once, to the newest fix.
A backfilled sample older than the newest point of its series is refused (`out-of-order`).

## Consequences

The 10 s report spacing still bounds calls, not fixes. A trail finer than the capture floor is
thinned like live data. The call order matters: the live event is stamped now, so recording the
trail after it would refuse the whole trail.

**Amended (planning#1317): a trail the history cannot take NOW is sent again, for a bounded time.** At first a history
failure cost the trail: the live position moved anyway, so the same fixes were stale on the next
report, and the phone, told `accepted`, had already dropped them. Now a call that fails, a newest
stored point that cannot be read (`unverifiable`) and a device type the history has not learnt yet
answer `accepted: false, reason: 'trail-not-recorded'`: the live position stays, battery, network
and readings are applied, and the phone sends the fixes again. A refusal that will not change
(`opted-out`, `out-of-order`, no history field) is `accepted: true`, or the phone would resend it
for days. The 10 s spacing applies to the retry and is the longest it can wait.

The live position waits for the history three minutes at most (`TRAIL_FAILURE_GRACE_MS`, counted from
the first failed trail of the device). The device keeps the newest refused batch and a timer: at the
bound it offers the batch to the history once more, then moves the live position with or without it,
so a phone that goes silent after one refused report does not stay at its old place. A report that
comes at the bound does the same and is `accepted: true`, so the phone drops those fixes. A position
that stays wrong on every screen for as long as the history is down is worse than a hole in the
trail. Each batch given up is one warning tagged with the device. A trail that is taken, or given up,
ends the count: the next failure has its own three minutes. The timer goes with the device, on a
removal and on a shutdown; the phone still has the fixes, because it was never told they were taken.

The live position also waits when the owner of the device cannot be read, and it never moves to a fix
from before the present owner had the device
([D1250](adr-1250-a-closed-stay-is-saved-with-its-address-and-recomputed-from-the-last-one.md)).

## Enforcement

Specs: `personal-device.spec.ts` (order, own-time samples, stale/future, sort, not-now against never, the retry at the bound),
`personal-device-late-trail.spec.ts` (a batch hours old over the real history, sent twice),
`capture-engine.spec.ts` (backfill, refusals), `personal-device-report.spec.ts` (501 refused).
