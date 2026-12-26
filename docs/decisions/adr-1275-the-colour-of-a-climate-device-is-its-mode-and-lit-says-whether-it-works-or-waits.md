---
id: D1275
title: The colour of a climate device is its mode, and lit says whether it works or waits
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/types/src/device/tile/tile-look.ts
  - packages/types/src/device/hero/build-hero-model.ts
---

## Context

The tone of a climate tile followed what the device was DOING; only an automatic mode had a colour
whatever it did (planning#1422, D1189). A thermostat in heat that was not calling for heat was state
`idle`, tone `muted`, not lit: drawn exactly like one that is off, under the word "Heating". Dry and
fan-only are never "heating" or "cooling", so they were grey while they ran. The surfaces were right:
they draw the `tone` and `lit` the hub sends and hold no table of their own.

## Decision

This amends the tone rule of D1189 for climate devices; the rest of it stands. A climate device that
is on takes the tone of its MODE, never of its activity: heat is `heat`; cool, dry and fan-only are
`info`; auto and heat/cool are `primary`. Activity decides only `lit`, and only in heat and cool:
solid while the device heats or cools, coloured but not lit while it reports that it does neither. Dry,
fan-only and the automatic modes are always lit. Off, unknown and offline stay `muted` and not lit.

A device that does not report its activity is lit in its mode's colour: not known is not "waiting"
(D393), and that is how it was drawn before. The `state` word on the wire does not change: it still
says what the device does.

The mode is the one the device's own climate cap reports, before any other cap's scene mode: a window
contact on the same device says open or closed, which is not what a thermostat is set to.

## Consequences

`tone` other than `muted` with `lit: false` is now a normal combination of a device a person can
drive, where it used to be a reading or an alarm. A renderer draws it as a coloured ring or a coloured
glyph on a neutral face, never as a fill, and never as grey. `lit` is read from the tile: a renderer
that guesses it from the hero state (`on`) draws a waiting thermostat as a working one.

The table `TILE_LOOK` and `tile-contract-vectors.json` keep one row per kind, role and state, and a row
has no mode: the climate `idle` row stays `muted`, the tone when no mode is known. The mode's tones are
in `tileToneOf`, and a surface never copies them.

A camera's quick control carries `tone` and no `lit`, so it shows the mode's colour and cannot say that
the device waits.

## Enforcement

`tile-thermal.spec.ts` holds every mode against every activity, the contact case, the hero card, the
row, and the agreement of `cameraControlToneOf` with the tile. What a client draws for a coloured tile
that is not lit is review only.
