---
id: D1167
title: A sensor that stays in a state is one NC dwell episode — persisted start, deadline from the slice, reconciled, never an automation hold
status: proposed
date: 2026-12-11
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/sensor-dwell-*.ts
  - packages/types/src/notification/sensor-level.ts
---

## Context

"The door has been open for 10 minutes" cannot be a transition rule: a
transition fires once, at the edge. Holding the edge in an automation timer
loses it on a restart, and events are telemetry that may be dropped (D8, D49),
so a timer armed from an event can miss both the start and the end.

## Decision

A `sensorDwell` condition makes a sensor staying in `raised` or `cleared` for
`afterSec` one episode. The episode start is the slice's `lastChangedAt` and is
persisted in the durable `sensor-dwell` ledger. The deadline is computed from
that start, a live event is only a nudge for one fresh slice read, and the
30 s reconcile tick re-reads every watched sensor before each fire. A failed
read fires and ends nothing (D49, D393); an end needs two clear reads on the
tick (one on an event). Each notice goes through `consumeEventAndReport` with
a deterministic `dedupRef` `dwell:<sensorId>:<since>:<n|end>`, so a replay is a
no-op. A deadline that passed during downtime fires once at boot.

## Consequences

Dwell notices are text-only. The cooldown key carries a dwell-phase segment so
the end follow-up is not eaten by the cooldown of the first notice. The rule is
refused at save unless it is a sensor transition with a level, not an alarm.
The removal of a device deletes its episodes (D865).

## Enforcement

Specs: `sensor-dwell-watcher`, `sensor-dwell-watch`, `sensor-dwell-store`,
`sensor-dwell-guard`, `rule-engine-sensor-dwell`, `sensor-dwell-wording`.
