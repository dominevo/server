---
id: D1169
title: A notification rule can be gated on a device reading, and a dwell episode waits for the gate instead of spending its notice
status: accepted
date: 2026-12-12
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/sensor-dwell-*.ts
  - packages/addon-post-analysis/src/notification-center/rule-engine.ts
---

## Context

A sensor-dwell rule (D1167) can say "the window has been open for ten minutes",
but nothing could say "only while it is raining". The existing `deviceState`
condition reads a discrete state word. A weather station reports a numeric
`rainRate`, so a rule that must fire "window open while it rains" had no way to
express the gate.

The dwell path had a bug: `fire()` called `markFired` before it read the existing
`deviceState` gate. When that word gate failed to read, the episode had already
spent its only notice, so the window stayed open, the rain was real, and nothing
was sent.

## Decision

A notification rule may carry a sibling `deviceReading` condition, not a branch
inside `deviceState`: `{ deviceId, cap, fieldPath, operator, value, unit? }`,
where `operator` is `gt`, `gte`, `lt`, `lte`, `between` or `outside`, and
`value` is a number, or `[low, high]` for the range operators. It reuses the
automation comparators (`BecomesOperatorSchema`, `compareValues`) and the
`DeviceIsLeaf` address shape. `readingGateOf` returns `boolean | null`. It is
`null` when the field is missing, `null` or non-numeric, when `lastFetchedAt` is present but
not a positive number (Ecowitt writes 0 before any sensor updated) or older than 15 minutes.
A slice with no `lastFetchedAt` key at all is judged on its value: that cap does not stamp. It is never
coerced to `0` (D393), and the engine fails closed.

On a sensor-dwell rule, a `false` or `null` gate leaves the episode inert: it is
neither ended nor reset, and the tick retries. `fire()` reads the gate fresh
before `markFired`, so a failed read never spends the notice. A new shower while
the window is still open re-notifies; that is an operator decision. The
`gateEpoch` advances only after the gate has read `false` continuously for
`DWELL_GATE_DRY_MS` (30 minutes). An unreadable read restarts the dry clock. The dedup ref is `dwell:<sensor>:<since>:<epoch>:<n|end>`, and the end
notice keys on a per-window `notified` fact that survives a reopen.

Example: a weather-station `rainRate > 0 mm/h` gates a "window open while it
rains" rule.

Alternatives rejected:

- a union inside `deviceState`: alarm guards, device prune and simulate read
  `deviceState.states` unconditionally, and a rule may need both gates at once;
- ending the episode on dry weather: the episode loses its `since`, so the
  duration the window was open is gone;
- re-notifying on every true read: a drizzle becomes a notice per tick.

## Consequences

A rule that is gated on a reading is only as fresh as the slice it reads. A slice
older than 15 minutes is `null`, so the rule waits rather than firing on stale
data. Operators see no notice while the gate is `null`, which is the intended
cost of failing closed.

`deviceState` stays a discrete-state condition, and every consumer that reads
`deviceState.states` keeps working unchanged. Any new consumer of a reading
gate must treat `null` as "unknown", never as `false` and never as `0`.

## Enforcement

Review only. The `boolean | null` return type forces each caller to decide what
`null` means. No guard or spec was named for the `fire()` ordering (gate read before
`markFired`); add a test that fails if the order is reversed.
