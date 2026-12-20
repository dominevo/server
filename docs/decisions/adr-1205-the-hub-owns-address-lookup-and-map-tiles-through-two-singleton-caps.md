---
id: D1205
title: The hub owns address lookup and map tiles through two singleton caps; a client never contacts a geocoder or a tile host
status: accepted
date: 2026-12-20
supersedes:
applies-to:
  - packages/types/src/capabilities/geocoder.cap.ts
  - packages/types/src/capabilities/map-provider.cap.ts
  - packages/system/src/builtins/geocoder/**
  - packages/system/src/builtins/map-provider/**
  - packages/system/src/migrations/hub/2026-12-20-geo-providers.ts
  - packages/ui-library/src/composites/geo-point-picker/**
---

## Context

The orchestrator's Places settings held a geocoder address, a tile address and a credit line, and
every browser used them directly: the address search and the reverse lookup ran from the page
(each page with its own module-wide queue), and Leaflet fetched tiles straight from the tile host.
That leaked every operator's position and viewed area to a third party from each client, gave the
geocoder one rate limiter per browser tab instead of one per hub (the public service allows one
request per second), cached nothing across clients, and left a native app or a watch with no way
to draw a map at all.

## Decision

Two system singleton caps own it, on the hub. `geocoder` (`getStatus`, `reverse`, `search`) turns a
position into an address and an address into positions; `map-provider` (`getMapConfig`,
`renderStaticMap`) describes the tile layer and renders a picture. Every upstream request goes
through ONE client per provider: the geocoder spaces requests at least 1.1 s apart, rounds a
position to four decimals before it leaves or keys a cache, persists a found address (a collection
with a TTL) and states `found | none | off | failed` apart (a failed lookup is never `none`); the
tile proxy serves `/addon/map-provider/tiles/z/x/y` to signed-in principals from a disk cache
bounded by size and age. A rendered picture never travels on a cap: `renderStaticMap` returns a
one-shot ticketed path on a gated data-plane route, bound to the caller. The browser holds no
geocoder or tile address. The three settings moved out of the orchestrator (a hub migration keeps a
blank geocoder blank, meaning lookup off) and `places.getMapSettings` is deleted.

## Consequences

An operator who switched the geocoder off stays off; the default points at a public service, so a
hub that must send nothing leaves the field empty. Upstream etiquette is one place: a generic
User-Agent with no site or user detail, cache headers honoured. A client that needs a map reads
`getMapConfig` and points its tile layer at the hub path. The cost is hub bandwidth and disk for
tiles (bounded) and one more hop for an address.

## Enforcement

Specs prove the queue spacing, the cache, `failed` versus `none`, the migration (blank = off,
no overwrite, idempotent), the tile path validation, the one-shot picture ticket and that the
browser components make no network call of their own. Review only for the choice of upstream.
