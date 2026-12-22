---
id: D1210
title: The parked registry's decisions are a bounded ledger, not log lines only
status: accepted
date: 2026-12-22
supersedes:
applies-to:
  - packages/addon-post-analysis/src/pipeline-analytics/store/parked-registry-event-store.ts
  - packages/addon-post-analysis/src/pipeline-analytics/pipeline/stationary/registry-event-recorder.ts
  - packages/addon-post-analysis/src/pipeline-analytics/analysis/occupancy-audit/**
---

## Context

An audit of why a zone read free overnight needs what the parked-object registry
decided: which entry was retired, with which cause, after how many absent reads,
what armed a departure strike, whether a confirmation look was answered, which
entry was promoted. Those facts were log lines only, and the log ring holds under
an hour of fleet traffic (the same gap D409 closed for birth verdicts). When the
occupancy audit moved to the hub, the first version declared the registry history
"not readable" and three of its verdicts (occlusion, registry-churn,
registry-promotion) could no longer be returned: a feature regression.

## Decision

The registry's decisions are rows in `pipeline-analytics:parked-registry-events`,
a ledger of the D409 family: append-only, never updated, bounded by ROW COUNT
(oldest first, trimmed on append), best-effort (an append never reaches the
registry), indexed on `at` and `deviceId` + `at`, and removed with a deleted
camera through the device-removal hook (D865). One row per decision, with the same
structured fields the log line carries (`entryId`, `className`, `cause`, `reason`,
`absentReads`, `strikeAgeMs`, `parkedForMs`, `armedBy`, `look`); the log lines stay.
`strike-armed` and `confirmation-look` repeat on one entry (a flickering detector
re-arms every few frames), so they are written once per entry and kind per minute.
A read says whether it is complete, and why not: a window the ledger cannot vouch
for is "not recorded", never "no events". The ledger vouches through device-less
marker rows (`deviceId` 0, never returned as events, never trimmed): a `ledger-open`
row per boot of the writing runner, an `append-failed` row per episode of dropped
appends (kept in memory until the next successful write persists it), and one
`ledger-trimmed` watermark naming the newest `at` the ceiling ever deleted. A window
is complete only when a boot marker precedes it, no boot or failed append falls
inside it (a clean short restart is still a hole), the watermark is before it and
the read cap was not reached; otherwise `incompleteReasons` names each cause. Late
rows carry a past `at` (a promotion is stamped with the time the object became
stationary), so coverage is judged by the markers, never by the oldest row. The
trim deletes exactly the rows over the ceiling, by id, so rows tied on `at` are
not over-deleted, one trim runs at a time, and the watermark is raised BEFORE the
rows go (a failed watermark write deletes nothing). The watermark is read by its
own key and the other markers newest first from the window start, so a long marker
history cannot hide the newest; a cut read is itself an incomplete reason. The boot
marker is written only on the node that owns the ledger (the designated
post-processing node), so time before a later designation reads as incomplete.
Appends not yet landed are bounded (a small in-flight cap drops and logs, tagged
with the device, and counts as a failed append), a coalescing memo is set only
after its row landed, and a same-key append in flight is a repeat (its key is
freed when the insert settles, failed or not).

## Consequences

A runner without the ledger says so once and records nothing. A coalesced
`strike-armed` or `confirmation-look` row means "at least once in that minute", so
its absence near an edge is weak evidence. The registry is fed only on the
post-processing node and `ctx.records` is node-local, so the occupancy audit
answered on any other node reports the registry history unreadable and names the
node that holds it, instead of reading an empty ledger. Marker rows are a few per
boot and per failure episode and stay outside the row-count ceiling.

## Enforcement

`check-collection-database-placement`, `check-durable-state-declared`, the record
kind and the retention classification; specs read the three verdicts through the
real store, and pin coalescing, each completeness reason (restart, failed append,
trim watermark, late insert, cap), the in-flight bound, the tie-safe trim, the
non-post-processing node answer, the device removal and an EXPLAIN of the window
read over the real records engine.
