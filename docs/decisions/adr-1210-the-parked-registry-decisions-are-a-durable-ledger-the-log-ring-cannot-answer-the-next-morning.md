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
A read says whether it is complete: a window that begins before the ledger's first
row is "not recorded", never "no events".

## Consequences

A runner without the ledger says so once and records nothing. A coalesced
`strike-armed` or `confirmation-look` row means "at least once in that minute", so
its absence near an edge is weak evidence. The ledger's first row is fleet-wide:
a gap inside the ledger (a runner down) is not detected.

## Enforcement

`check-collection-database-placement`, `check-durable-state-declared`, the record
kind and the retention classification; specs read the three verdicts through the
real store, and pin coalescing, the completeness rule and the device removal.
