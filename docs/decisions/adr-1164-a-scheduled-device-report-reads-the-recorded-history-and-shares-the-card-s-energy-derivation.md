---
id: D1164
title: A scheduled device report reads the recorded history, and shares the card's energy derivation
status: proposed
date: 2026-12-11
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/device-report/**
  - packages/types/src/history/energy-balance.ts
---

## Context

Operators wanted the energy card's day numbers pushed to their phone on a
schedule. The first sketch re-derived the totals in the notification centre
from the raw series. Two derivations of "what the house consumed" would drift
the first time a counter reset or a battery was present, and a notification
saying 11 kWh next to a card saying 10 would read as a bug in one of them.

## Decision

A `device-report` rule (one device, one preset, the last N hours) is a
producer cloned from the calendar-events one. It reads `device-history`
(`listSeries`, then `query` per series) at an explicit tier (5 m up to 48 h, 1 h
beyond; never `auto`, never `1d`), over a window whose end is floored to the
5-minute grid. Counter totals and the house balance come from
`@dominevo/types` `energy-balance.ts`, the module the card itself imports.

A line has three states (D393): absent from an answered listing (omitted),
unknown (failed, truncated, empty or beyond retention: "n/d"), or a number. A
failed listing stamps nothing and is retried inside the lookback; a report
where no line is a number is not sent and says why (D391). A deleted device
disables its rules and logs it; it never deletes the operator's rule.

## Consequences

The card and the notification cannot disagree. A new preset is one more read
and body module beside the energy one. Reads run as the addon (`ctx.api`
bypasses the auth tier), so creating a rule, or moving it to another device, is
admin-only.

## Enforcement

`device-report-read.spec.ts` (deltas, reset, flat vs dead, truncation, tier),
`device-report-producer.spec.ts` (window gate, idempotence, failed listing) and
the shared `energy-balance.spec.ts`.
