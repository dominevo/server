---
title: Maps and address lookup
covers:
  - packages/types/src/capabilities/geocoder.cap.ts
  - packages/types/src/capabilities/map-provider.cap.ts
  - packages/system/src/builtins/geocoder/**
  - packages/system/src/builtins/map-provider/**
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

## In the UI

`GeoPointPicker` takes `tileUrl`, `attribution` and `geocoderHost` (set = search offered);
`GeoAddress` and `useResolvedAddress` call `geocoder.reverse` through the generated hooks.
