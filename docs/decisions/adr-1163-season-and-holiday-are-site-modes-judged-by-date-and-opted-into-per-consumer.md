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
re-read `getModes` at boot, on `site-modes.changed` and on a bounded re-check
(D8).

## Consequences

Every evaluator that builds a `TimeSite` carries `site.modes` (scheduler engine,
step-condition door, generated automation code, NC schedule site, OSD gate,
group-member `when.schedule`). A modes-only window is a whole-day window. An NC
schedule still needs at least one window.

## Enforcement

Specs: the pure clause matrix, season and holiday boundaries, override expiry,
engine wake on a mode change, NC and group-member gating.
