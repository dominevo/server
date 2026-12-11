---
id: D1163
title: Season and holiday are site modes, judged by date at read time, and a consumer opts in per time condition
status: accepted
date: 2026-12-11
supersedes:
applies-to:
  - packages/types/src/time/site-modes.ts
  - packages/types/src/capabilities/site-modes.cap.ts
  - packages/system/src/builtins/core-blocks/site-modes/**
---

## Context

Day/night lives at system level (`daylight-phase`), but "winter" and "holiday"
lived in a Home Assistant helper each automation had to read by hand. Nothing
beside the daylight settings could say which season it is, or that the house is
on holiday, and a schedule could not be gated on either.

## Decision

A singleton system cap `site-modes` (core-blocks builtin, beside
`daylight-phase`) owns `season` (`summer|winter`) and `holiday` (boolean). Each
has a source, `manual` or `schedule` (season: two MM-DD dates, cyclic so the
southern hemisphere works; holiday: inclusive date ranges). A manual override
over a schedule is stored as `{ value, since }` and holds until the first
schedule boundary local date after `since`; it is judged by date at read time, so
no timer expires it. Holiday is only a flag: a consumer names it in its own
optional `modes: { season?, holiday? }` clause on a `TimeWindow` or an
`NcSchedule`, ANDed after the window and after invert. A clause whose reading was
never answered is inactive/unknown and is logged, never guessed (D49). Consumers
re-read `getModes` at boot and on a bounded re-check (D8). `site-modes.changed`
rings where a consumer subscribes: the notification centre refreshes its site on
it and keeps the reload-tick re-check; the scheduler engine is reloaded by the
addon; the OSD gate keeps a 60 s TTL, the generated automation code and the
step-condition door re-read per evaluation.

## Consequences

A refusal because a schedule names a mode nobody read is logged per refusal
(rate-limited per rule), never only once at the cache (D49, D391). Callers that
read clock minutes by design (timelapse, summary, calendar digest, state summary,
a target's own schedule, an alarm mode's activation schedule) pass a modes-only
site, so a holiday skips their slots without changing how they place a window.
An older client re-sending an `NcSchedule` strips `modes` (the schema is a plain
`z.object`), and a notification-center `updateRule` partial patch replaces the
whole schedule: the editor must send `modes` back, as it must every other field.

Every evaluator that builds a `TimeSite` carries `site.modes` (scheduler engine,
step-condition door, generated automation code, NC schedule site, OSD gate,
group-member `when.schedule`). A modes-only window is a whole-day window. An NC
schedule still needs at least one window.

## Enforcement

Specs: the pure clause matrix, season and holiday boundaries, override expiry,
engine wake on a mode change, NC and group-member gating.
