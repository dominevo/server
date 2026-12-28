---
id: D1312
title: '"Off when the area is empty" is read from the zone count, and never waits for ever'
status: accepted
date: 2026-12-28
supersedes:
applies-to:
  - packages/types/src/automation/area-presence.ts
  - packages/addon-admin-ui/src/components/device/customize/triggers/link-areas.ts
---

Extends the "on for" hold of a linked trigger
([D1086](adr-1086-an-operator-linked-trigger-is-an-automation-template-instance-on-the-target.md)).

## Context

A link that starts from a camera can be limited to areas drawn on it, and its
"off again after" may count from when the area is empty instead of from the
event (planning#1710). Something has to say that the area is empty.

- **An event that says "left the area"** was rejected: events may be dropped
  ([D11](adr-0011.md)), and a lost one
  leaves a light on.
- **The end of the track that started it** was rejected: it says nothing about a
  second person in the same area.

## Decision

While such a hold runs, the engine reads the camera's own count per area
(`zoneAnalytics.getCurrentSnapshot`) every 5 seconds. Occupied restarts the
wait. Empty lets it run. Unknown (the read failed, the camera is offline, the
count is older than the event, or it names none of the areas) stops it: unknown
is not empty. Three bounds keep a device from staying on for ever:

- 30 minutes with nothing known end the hold, or the asked time when that is
  longer. A count that says "occupied" and is never written again is nothing
  known, since the camera stopped looking;
- the device's own run limit, at most a day, ends it whoever is in the area;
- after a restart the kept hold waits again on every area of the automation.

A device that was on before the link fired is not held, so it is not turned off.

An area is stored by id. A renamed one keeps working. A deleted one matches
nothing, and the link says so; it is never dropped from the link, because a link
with no area means the whole picture. Areas belong to a camera: picking them for
one camera of a shared source splits that source.

## Consequences

- An object that stays in the area (a parked vehicle, when vehicles are among
  the classes) keeps the device on up to its limit.
- A start that names no area, a button of the same link, holds for the fixed
  time, unless an area already holds the device.
- A split needs a free place among the ten sources of a link.

## Enforcement

`area-presence.spec.ts` and `on-for-area.spec.ts` (the readings and each
bound), `link-areas.spec.ts` and `useDeviceLinks.area.heavy.spec.tsx` (never
widened, deleted areas shown).
