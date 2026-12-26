---
id: D1189
title: A device tile is a projection of the hero model, and the hub rebuilds an action's call
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/types/src/device/tile/**
  - packages/types/src/capabilities/device-tiles.cap.ts
  - server/backend/src/device-tiles/**
---

## Context

The notification controls, the watch, widgets and the lock screen each need a small
card of a device: a glyph, a state, one primary action and at most two secondary
controls. `camera-controls` answered it for the notification alone, with its own
family table and its own idea of when a device is "on". A second table beside the
hero model would have disagreed with the admin hero within a release, and a client
that sent `cap`, `method` and arguments to run an action would have made the hub a
generic command relay for any credential a phone holds.

## Decision

A tile is `projectDeviceTile(heroModel)`, one pure function beside `projectDeviceRow`,
decided by one table (`TILE_LOOK`: tone, animation, primary action and confirmation per
kind, role and state). Where the hero's eight states cannot say a fact (a jammed lock, a
cover half open) the model carries `tileState`; the projection never guesses it. The admin
hero takes its tone and animation from the same table whenever `tileState` is present.
One tone is not in the table: a climate device that is on has the colour of its mode, and `lit` says
whether it works or waits (D1275, which amends the rule of planning#1422). `tileToneOf` applies it
to the tile, the hero and the row; only the tone changes, never the `state` word on the wire.
Heating has its own tone, `heat`, apart from the amber of a device that is on: a thermostat in heat
and a heater that is on. The tile state of a water heater or a heat pump says only that it is on, so
the hero model carries what it is doing beside it (`tileState.activity`), decided by the one rule the
device card also reads (`heating-activity.ts`): a water heater heats while it is on, not away and its
water is known to be under the target; a heat pump follows its compressor and its active circuit.
Heating is `heat`, a cooling heat pump is `info`, a pump that does nothing is muted, and a water
heater that is on without heating stays `primary`. A missing temperature is never heating (D393). A
camera's quick control of a water heater takes the same tone.

`run` takes a tile reference and an action id, never a cap, a method or arguments. The hub
rebuilds the model now, refuses an action the tile does not offer (`stale`), resolves the
model's own call through `TILE_ACTION_SOURCES`, snaps and checks a value, checks the subject
(ownership, `view`, the right to run that call), and refuses a device credential on a guarded
tile (lock, gate, garage, alarm) that did not state the phone was unlocked (`phone-locked`).
A camera's linked action is a tile of its own (`ref.kind === 'action'`), run through
`actions.run` as the caller.

Every text on the wire is `{ key, params, text }` rendered in the caller's `locale`
(default `en`: the server holds no user language). `at` is the last state change (a linked action's is its link record's stamp). A read
carries a `revision` token, a hash of the ordered refs, the locale and every field of each
tile; `ifChangedSince` is that token, so an unlink, a lost view or a
locale switch is a change. A device the caller may not actuate is read with `canActuate: false`.

## Consequences

`camera-controls` and `device-tiles` share one linked-set module (who sees and runs what);
`camera-controls` keeps its shipped shape and gains `guarded` and corrected defaults (a siren
and a plain cover are off, a lock, gate and garage are on behind the unlock). The projection
reads the hero, so a device kind with no hero contribution has no tile. A client draws only
what the table gives it; a new look is a table row, not a client release.

## Enforcement

`tile-look.spec.ts` pins the table, `tile-contract-vectors.json` and `tile-wire-golden.json`
pin the wire, and `device-tiles-provider.spec.ts` fails if `stale`, `no-access`,
`not-linked` or `phone-locked` stops being refused. Nothing checks that a new hero kind
gets a `tileState`; review only.
