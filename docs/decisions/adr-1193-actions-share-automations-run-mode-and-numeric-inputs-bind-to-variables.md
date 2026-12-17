---
id: D1193
title: Actions share automations' run mode (default restart) and any numeric step input binds to a number variable
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/types/src/automation/numeric-input.ts
  - packages/types/src/automation/action.ts
  - packages/system/src/builtins/core-blocks/actions-service.ts
---

## Context

An Action refused a second start while one ran (`skipped-overlap`), with no way to
choose otherwise, and every number in a step (a wait, a retry window, a port) was a
literal. An operator wanted to set a duration in minutes as an Action variable and
wait on it.

## Decision

1. An internal Action carries an optional `runMode`, the automation run-mode union
   minus cooldown. Absent means `restart`, resolved only in `resolveActionRunMode`
   (no stored migration), for an addon-declared Action too: it carries no mode and a
   restart stops its source before the new run begins. The service decides admission through the
   same `RunGate` as automations: `restart` aborts the run in flight, `queued` runs
   on release, `parallel` runs up to `max`, `single` refuses. The run mode decides first;
   `minDelaySec` spaces a start only when no run is in flight. A run a restart
   replaced ends `superseded` and every caller counts it a success (a rule, a
   waited call, a parent's `action` step). The restart goes through the stop path
   (the addon source is told too) and waits, bounded and logged, for the replaced
   run to wind down. A waited start in a `queued` queue is refused by name after
   a bounded wait. Every refused or dropped activation is
   logged and traced with the verdict.
2. One shared type, `numericInput`: a literal number or `{ $var: name }`. It applies
   to the wait amount (with a `unit` of seconds, minutes or hours), wait-until
   timeout, repeat count, max iterations and pause, probe port and timeout, http
   timeout and retry window. A `$var` must name a declared number variable of the
   Action (checked on save). At run time one resolver, `resolveNumericInput`,
   requires a finite value inside each field's bounds (a wait inside
   `WAIT_MAX_SECONDS` after the unit) or the step fails with a traced message.
3. Automations keep one schema family but refuse a bound number on save: they have
   no declared variables, and their generated wait is a literal.

## Consequences

A notification rule that ran an Action twice used to be refused; with the default
`restart` the second run now replaces the first. Pick `single` to keep the old
behaviour. The UI must offer the run mode and a "link to variable" control on every
numeric field.
