---
id: D1149
title: A relative action is one kernel default per cap, over the owner's slice and its absolute setter
status: accepted
date: 2026-12-09
supersedes:
applies-to:
  - packages/system/src/kernel/moleculer/relative-actions.ts
  - packages/system/src/kernel/moleculer/device-cap-proxy.ts
  - packages/types/src/capabilities/brightness.cap.ts
  - packages/types/src/capabilities/fan-control.cap.ts
---

## Context

A linked trigger (planning#1084) can run any vocabulary action the target
offers, but only absolute ones existed for brightness and oscillation: "set 60%"
cannot be the answer to "a button was pressed" when the press means "a bit
brighter". `switch.toggle` already showed the shape (D393): a default installed
once at `registerNativeCap`, never a copy in each driver. Writing the step in
each provider would have diverged on clamping and on what an unknown level means.

## Decision

A relative action is an optional cap method with a kernel default
(`relative-actions.ts`, next to `switch-toggle.ts`): `brightness.stepBrightness
({delta})` (actions `brightness.step`, `brightness.up`, `brightness.down`) and
`fan-control.toggleOscillating` (action `fan.oscillateToggle`). A provider that
wrote the method keeps it; one that did not gets the default, which reads the
cap's own runtime slice, computes the absolute value (clamped 0..100, or the
opposite boolean) and calls the provider's absolute setter. A missing slice or a
field that is `null` / not the expected type is unknown: the call refuses with
a typed reason (`no-slice` | `stale`) and a warn line tagged `{ deviceId }`. It
never guesses. The actions carry no `effect`, as `switch.toggle`: the outcome
depends on a state the action does not name, so a scheduler cannot hold it.

## Consequences

A driver gets both for free once it implements the absolute setter. A stale
slice makes a press do nothing (loud in the log) rather than jump to a guessed
level. Reading the slice is one read of the owner's own state, no round trip.
New cap methods: a closure publish with `force_packages=@dominevo/server`.

## Enforcement

`relative-actions.spec.ts` (clamps at 0 and 100, the opposite write, refusal and
the device-tagged log for each unknown shape, a provider-written method kept).
Codegen and `check-cap-vocabulary` cover the declared actions.
