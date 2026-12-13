---
id: D1177
title: A viewer OTA reaches stable only by promotion of the same signed bundle
status: accepted
date: 2026-12-13
supersedes:
applies-to:
  - server/backend/src/api/static/expo-updates-response.ts
  - .github/workflows/viewer-pin.yml
---

## Context

The hub served one native OTA bundle per platform, so every installed viewer
followed whatever the latest release was. A beta build had no way to run ahead
of the builds in the store. The hub holds no signing key, so it cannot build or
re-sign a bundle for another track.

## Decision

The orchestrator stages `viewer-native/<beta|stable>/<platform>/`. A release
stages into `beta` only. The hub picks the slot from the `expo-channel-name`
request header: exactly `beta` selects beta, anything else (missing, `stable`,
`production`, garbage) selects stable; the header value is mapped to the enum and
never becomes a path segment. An empty slot answers "no update" and never falls
back to the other slot. Stable receives a bundle only when `viewer-pin.yml` runs
with `promote` = true, which copies the beta directory byte for byte (manifest and
signature compared by sha256): the bytes the viewer CI signed are the bytes stable
serves. Asset requests carry no reliable slot and the signed manifest cannot name
one, so an asset key (a content hash) is looked up in the requested slot first,
then in the other.

## Consequences

A hub still shipping the flat `viewer-native/<platform>/` layout serves that one
bundle for both slots until its orchestrator is updated. A promotion is a
commit plus an orchestrator publish. Two slots double the staged bytes.

## Enforcement

`expo-updates-response.spec.ts` covers header to slot, the empty slot, the flat
layout and asset resolution; `actionlint` covers the workflow.
