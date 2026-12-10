---
id: D1150
title: A double press is synthesised at the source, opted into per device as a device setting
status: accepted
date: 2026-12-09
supersedes:
applies-to:
  - packages/system/src/kernel/moleculer/double-press-gate.ts
  - packages/system/src/kernel/moleculer/double-press-settings.ts
  - packages/system/src/kernel/moleculer/device-cap-proxy.ts
  - packages/system/src/builtins/device-manager/double-press-config-schema.ts
  - packages/types/src/capabilities/event-emitter.cap.ts
---

## Context

Many remotes and wall buttons send only a press; a double press is two of them
close together. A linked trigger or a rule already filters on
`kinds: ['double-press']` (the vocabulary kind exists), but no driver produces
one for a device that cannot say it itself. Pairing the presses in each
consumer would have every rule re-implementing the window, and two rules on the
same button would disagree about what counted. The operator chose the opt-in to
be a device setting (planning#1084), not a Customize kind.

## Decision

The kernel holds a press at the source, in the process that owns the device.
`DoublePressGate` sits on the bus a device's driver emits through
(`gateEventBus`, wired where the device context is built). For a device that
opted in, a `press`-kind fire is held for the window; a second press of the SAME
`sourceId` inside it becomes ONE `EventEmitted` fire of `eventType`
`double-press` (no single), and a press nobody pairs is released as the single
when the window ends, late by the window. Buttons never pair across `sourceId`;
a fire that is not a `press` kind passes on at once. A device that did not opt in
is never touched.

The opt-in is two keys in `ctx.settings` (the per-device store, D865/D870):
`doublePressEnabled` and `doublePressWindowMs` (default 400, bounded 150..1500).
It is edited as a derived-form device setting (D14): the `event-emitter` cap is
`deviceConfig` and the kernel installs `getOptions` / `setSettings` at
`registerNativeCap`, so no provider writes a contribution. While opted in, the
device's vocabulary gains a `double-press` twin per button that has a press.

## Consequences

Every `event-emitter` provider gets the feature with no code. The price of the
opt-in is a delayed single press, which is why it is per device and off by
default. A held press lost to a crash is one missed press (events are telemetry,
D8). Turning the opt-in off releases what is held and logs it (D391). The slice's
`lastEvent` and the event count change only when the gate RELEASES an event (a
pass-through, the single after the window, the double): while opted in, a write
filter on the slice (`installWriteFilter`) keeps a driver's write from moving
them, so a reader of the slice never sees a press that is still held. The gate moves
them on what the bus carries, so a driver that patches the slice WITHOUT
emitting on the bus keeps `lastEvent` frozen while the device is opted in.

Removing the device (`teardownLocal`, which the removal, a rebuild and the
runner shutdown all pass through) disposes its gate: held presses are dropped
and logged with the device tag, never emitted for a device that is gone, and the
slice subscription is released. Before the opt-in is read at registration, a
press goes out at once and the pass-through is logged; a store that does not
answer leaves the device off, logged.

## Enforcement

`double-press-gate.spec.ts` (two presses give one double and no single; one press
is delayed by the window; different buttons never pair; not opted in is
immediate; turning it off releases), `double-press-settings.spec.ts` (store,
bounds, vocabulary twins), `double-press-config-schema.spec.ts` (the derived
form). New cap methods: a closure publish with `force_packages=@dominevo/server`.
