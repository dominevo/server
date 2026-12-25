---
title: Maps and address lookup
covers:
  - packages/types/src/capabilities/geocoder.cap.ts
  - packages/types/src/capabilities/map-provider.cap.ts
  - packages/system/src/builtins/geocoder/**
  - packages/system/src/builtins/map-provider/**
  - packages/system/src/builtins/personal-devices/stays/**
  - packages/ui-library/src/composites/geo-point-picker/**
---

# Maps and address lookup

Read this when you draw a map, show an address, or touch where tiles come from (D1205).
Two system singleton caps on the hub own every upstream request; no client contacts a geocoder
or a tile host.

## `geocoder`

| Method | Answer |
| --- | --- |
| `getStatus` | `{ enabled, host }`: whether lookup is on and the host a position is sent to (for the privacy note) |
| `reverse` | `{ state: found / none / off / failed, address? }` for a position, rounded to four decimals |
| `search` | `{ state: ok / off / failed, results[] }` for an address |

The service address is the cluster setting `geocoder.url` (a Nominatim-style `/search` endpoint).
An empty value means off: nothing is sent anywhere. One queue per provider spaces requests at
least 1.1 s apart; a found address is stored with a 90 day TTL, a `none` is remembered in memory
for an hour, a `failed` is never stored. A log line about a lookup carries the device id when a
device is in scope.

## `map-provider`

`getMapConfig` returns the tile template the client uses, a hub path
(`/addon/map-provider/tiles/{z}/{x}/{y}`, wrapped in `hubPath`), the credit line and the zoom
limit. The route serves signed-in principals from a disk cache bounded by size and age; z, x and y
are validated as integers inside the grid before an upstream URL exists.

`renderStaticMap` draws tiles, markers and the credit line into a PNG (sharp) and returns a
one-shot ticketed path on `/addon/map-provider/static/<ticket>`. The ticket is bound to the person
who asked and dies when read or after a minute; every refusal is the same 404. Picture bytes never
travel on a cap.

Settings: `map-provider.tileUrl` and `map-provider.attribution`. They were the orchestrator's
`mapTileUrl`, `mapAttribution` and `geocoderUrl` until migration `hub/2026-12-20-geo-providers`.

## Stays of a personal device

`personal-device-app.listStays({ deviceId, sinceMs, untilMs, locale })` returns `{ stays, truncated }` for a
device in a window of at most 31 days (`truncated`: the history cut the trail, so older stays may be missing),
and `getMovement({ deviceId, locale })` says whether it is at its last stay or moving on from it.

A closed stay is saved with its address (D1250): one row of the record kind `stays`, kept 365 days. About
twenty seconds after a report whose trail the history took, the recorder (`stays/stay-recorder.ts`)
computes again from the start of the last saved stay and replaces that row, so a stay that goes on
stays one row and a batch sent twice adds nothing. A history that did not answer or cut the trail
replaces nothing. A run asks for the address of the stays never asked; one that did not answer is
asked again by the hourly pass, for seven days. So the position of every closed stay of every personal
device goes to the configured address service without anyone asking (default: the public OpenStreetMap
Nominatim); clearing the service address stops it. When two records of one phone are merged, the stays
of the duplicate move to the survivor and are never computed again. The readers (`stays/stay-reader.ts`) serve the rows, compute the open stay from the trail
after the last row, and compute the time before the first row from the trail alone.

All of it reads the device-history position series
(`cap:location.latitude` / `.longitude`, step-held and change-only) through one pure function,
`clusterStays` (`personal-devices/stays/stay-clustering.ts`): consecutive fixes within
max(75 m, the fix accuracy) of the running centre, held at least five minutes. Because the series
records only a change, a stay can be a single fix followed by hours of silence: the device is
there until the next fix that is not, and a gap never ends a stay whose next fix is inside it. The
last stay before the window start is clipped to it (`startsBeforeWindow`), and one that runs to now
has `endMs: null`; one the window cut short has `endsAfterWindow`. The accuracy is not part of the recorded series, so the radius is 75 m until the
history keeps it. The address of a stay that has none saved, or is asked in another language, comes from `geocoder.reverse` (`addressState` is the
geocoder's `found | none | off | failed`, never an empty string, plus `pending` for stays the 15 s address pass did not reach: the lookups continue and a later call reads them from the geocoder cache) and `placeIds` from the places
whose circle holds the centre. The owner of the device or an admin may ask; an owner who got the device
from someone else reads only from the change of owner on (D1250).

## In the UI

`GeoPointPicker` takes `tileUrl`, `attribution` and `geocoderHost` (set = search offered);
`GeoAddress` and `useResolvedAddress` call `geocoder.reverse` through the generated hooks.
