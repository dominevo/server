---
id: D1202
title: A folded addon keeps its id, and its installed npm copy is a leftover every node removes
status: accepted
date: 2026-12-18
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/**
  - packages/system/src/builtins/terminal/**
  - server/backend/src/folded-package.ts
  - server/backend/src/single-copy-cleanup.ts
---

## Context

`provider-personal-devices` (hub-only) and `terminal` (any node) were npm
addons that every node had to install and update separately, although both are
core: the app registers phones through the first, the Terminal camera block
depends on the second. Earlier folds (device-history, core) only got "the first
registrant wins": nothing removed the leftover npm copy, agent scans did not skip
it and the backfill delivered it again. Moving the code was never the risk; the
risk was the data keyed by the addon id (settings, records, keychain owner,
addons-data, `/addon/<id>/*` routes, a device's `providerAddonId`).

## Decision

A fold moves the source into `packages/system/src/builtins/<name>` and keeps the
addon id byte-identical, so nothing is migrated. The old package is deleted from
the workspace and a package that is `@dominevo/*` and whose declared ids are all
closure builtins is a folded leftover: scans skip it, install/update refuse it
and the healthy-boot sweep removes the folder and its manifest row on every
node. Placement is unchanged (`personal-devices` hub-only, `terminal` any-node,
both `isolate`, each in its own runner; an agent spawns an isolated any-node
closure builtin). Catalog texts move to the `server` namespace
(`personalDevicesAddon.*`, `terminalAddon.*`), not a per-package namespace the
closure does not load. Runtime dependencies (`@xterm/*`) move to the system and
server manifests; files the addon needs at run time ship under
`system/assets/<name>` and are found through the package root. The retired npm
packages are deprecated, never reused.

## Consequences

A fix to either addon now needs a server publish and `applyServerUpdate` on every
node instead of `dominevo deploy`. The old npm release history stays in the git
log of the deleted package directories. The leftover rule stays permanently, so a
node that was offline during the fold is cleaned when it next boots healthy.

## Enforcement

`server/backend/src/__tests__/folded-personal-devices-terminal.spec.ts` reads the
real closure manifest and fails if either retired package stops being a folded
leftover; `folded-package.spec.ts` covers the sweep itself.
