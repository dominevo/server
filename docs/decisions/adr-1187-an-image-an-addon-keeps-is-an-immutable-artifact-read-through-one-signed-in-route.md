---
id: D1187
title: An image an addon keeps is an immutable artifact with an id, read through ONE signed-in route and written only through its cap
status: accepted
date: 2026-12-16
supersedes:
applies-to:
  - packages/system/src/builtins/artifacts/**
  - packages/types/src/capabilities/artifacts.cap.ts
  - packages/types/src/artifacts/artifact.ts
---

## Context

A notification group's icon was first designed as a content-addressed file behind a route of the
addon that owned groups (`bucket-asset/<hash12>`). That shape repeats for every addon that wants to
keep an image a phone must fetch: each one writes a plane, a ticket map, a size limit and an
authorization of its own, and the push carries a path the client has to know how to build. The
operator's decision (planning#1259, Q1): no old asset path is kept, and ONE fixed artifact API
serves any kind's media by id.

Rejected: a route per owning addon (the duplication above, and the phone learning one path per
kind); content addressing (a re-crop of the same source would change the address of the same
logical image, and the same bytes under two owners could not be deleted with one of them); a read
policy decided by the owner record (a second authorization model that has to agree with the
owner's own list surface).

## Decision

An addon keeps an image as an **artifact**: an immutable body with a random id (`art_` + 128 random
bits), one row naming its owner record, read policy and `staged | committed` state, served by the
hub-only `artifacts` capability's provider. Reads go through ONE route, `GET
/addon/artifacts/a/<id>`, for any authenticated principal when the row says `signed-in` (a phone's
device credential included), for the listed users when it says `users`, and always for an
administrator; every refusal to read is the same `404 unknown`. Writes go through the cap and
are allowed only to the artifact's creator or an administrator, decided from the caller the hub
stamps (never a field of the call): the writing methods are `protected` so a signed-in person can
use them from the app, an addon's own call is the system administrator, and a person's bytes
arrive through a one-shot upload ticket bound to them. The owner record keeps only the id and reconciles it with `setOwned`.

## Consequences

- `owner.addonId` is the caller's claim: a cap provider cannot learn which addon called (addon-to-
  addon calls carry no addon identity). The owner scopes the lifecycle, never a read.
- A re-crop is a new artifact; the old one goes with the next `setOwned`.
- Reading by id is "any signed-in principal holding the id", so the id is the capability to read:
  it must never be logged where a person who may not read it can see it, and the 404 is uniform.
- The store's bytes are in the `addons-data` backup location.
- The URL fetch reuses the upstream proxy's address policy with a stricter option (`denyPrivate`),
  so there is one place that judges an address.

## Enforcement

Specs in `packages/system/src/builtins/artifacts/__tests__/` (read policy, uniform 404, device
credential cannot write, id pattern before any path, setOwned scope, staged sweep, URL policy).
`scripts/method-tier-baseline.json` pins the writing methods as `protected` and the rest as `admin`. Nothing else: an addon that
serves its own image plane is caught by review only.
