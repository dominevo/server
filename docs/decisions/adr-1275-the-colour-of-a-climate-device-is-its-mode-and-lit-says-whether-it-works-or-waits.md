---
id: D1275
title: The colour of a climate device is its mode, and lit says whether it works or waits
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/types/src/device/tile/tile-look.ts
  - packages/types/src/device/tile/tile-shade.ts
  - packages/types/src/device/tile/climate-shade.ts
  - packages/types/src/device/hero/build-hero-model.ts
  - packages/addon-admin-ui/src/dashboards/widgets/TileFrame.tsx
  - packages/ui-library/src/composites/hero-scene/scene-map.ts
  - packages/ui-library/src/composites/device-card/connected/climate-model.ts
  - packages/ui-library/src/composites/device-card/scenes/climate/ClimateCard.tsx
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
solid while the device heats or cools, coloured but not lit while it reports that it does neither (idle, but also a fan that
runs on or drying). Dry,
fan-only and the automatic modes are always lit. Off, unknown and offline stay `muted` and not lit.

A device that does not report its activity is lit in its mode's colour: not known is not "waiting"
(D393), and that is how it was drawn before. The `state` word on the wire does not change: it still
says what the device does.

One function, `tileShadeOf`, gives the tone and `lit` of a device. The tile, the hero model and its row
all carry its `lit`; on the last two it is optional, and absent means an older hub.

The mode is the one the device's own climate cap reports, before any other cap's scene mode: a window
contact on the same device says open or closed, which is not what a thermostat is set to.

## Consequences

`tone` other than `muted` with `lit: false` is now a normal combination of a device a person can
drive, where it used to be a reading or an alarm. A renderer draws it as a coloured ring or a coloured
glyph on a neutral face, never as a fill, and never as grey. `lit` is read from what the hub sent: a
renderer that guesses it from the hero state (`on`) draws a waiting thermostat as a working one. That
holds for climate devices; for the other kinds the app keeps its guess from the state.

On the dashboards of the admin UI any device with a tone that is not lit is a ring in that tone, a
reading or a gateway too, not only a thermostat. That is kept on purpose: the app's widgets draw the
same. A colour a person chose for the icon also wins at rest, on purpose: it takes the ring's place.

The climate card on the device page draws the `climate-control` slice and not the hero model, so it had
a table of its own by activity. It now asks `climateShadeOf`, which asks `tileShadeOf`, for the colour
of its label, its small icon and its dial. The track of the dial is always grey; only the stretch from
the room's temperature to the target has the colour, filled while the device works and an outline
while it waits. A device that does not report its activity counts as working. An automatic mode follows
what it is doing here, although its tile is always lit: the stretch shows a movement, the tile a mode.
A fan that runs on or drying is not a movement towards the target, so there it is an outline. Dry and
fan-only have no stretch, only a thin line along the track. Without a room reading, without a target,
or with the two equal, nothing is drawn on the track and the label and the icon carry the colour. A
held low and high target keeps its band, with the same filled or outline rule.

A radiator valve that only reports (no `climate-control`) has no mode for `tileShadeOf` to read, so
`valveOnlyModel` in `connected/climate-model.ts` keeps its own rule: open is `heat` and solid; shut, or
not reported yet, is `muted`.

The scenes `ac` and `thermostat` pick only the movement from the mode, take their colour
from the hub and stand still while the device waits.

The table `TILE_LOOK` and `tile-contract-vectors.json` keep one row per kind, role and state, and a row
has no mode: the climate `idle` row stays `muted`, the tone when no mode is known. The mode's tones are
in `tileToneOf`, and a surface never copies them.

A camera's quick control carries `tone` and no `lit`, so it shows the mode's colour and cannot say that
the device waits.

## Enforcement

`tile-thermal.spec.ts` holds every mode against every activity, the contact case, the hero card, the
row, and the agreement of `cameraControlToneOf` with the tile. `tile-shade.spec.ts` holds the `lit` of
the model and the row equal to the tile's for every kind of device. `look.spec.tsx` and
`auto-list.spec.tsx` hold the ring, `hero-scene.spec.tsx` and `hero-model-view.spec.ts` the scenes.
`tile-shade.spec.ts` also holds `climateShadeOf` equal to the tile for every mode and activity, and
`climate-action.spec.tsx` holds the card's grey track, its stretch, the thin line and the valve's rule. What the other clients draw for a coloured tile that is not lit is review only.
