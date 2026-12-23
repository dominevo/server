---
id: D1232
title: A device is built from a metadata and config read that ANSWERED, and a reload reads before it tears down
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/system/src/kernel/moleculer/device-cap-proxy.ts
  - packages/system/src/kernel/moleculer/device-meta-load.ts
  - packages/system/src/kernel/moleculer/device-config-load.ts
  - packages/types/src/device/base-device-provider.ts
---

## Context

[D677](adr-0677-the-runtime-state-row-writer-never-writes-a-row-this-process-has-not-read.md) made a
device build refuse when its runtime-state load fails. The two reads next to it were left swallowed:
`loadMeta(...).catch(() => null)` and `loadConfig(...).catch(() => ({}))`.

A failed `loadMeta` built the device from the placeholder (type Generic, name = stableId, no fold).
That is not only a wrong class: `register` sends the placeholder's type and name, and the hub writes
the type unconditionally and the name over one the operator did not set. The guess was PERSISTED.
Rows stored as `generic` with no matching class are skipped at later boots and never retried.

A failed `loadConfig` built the device on schema defaults, let the accessory self-heal persist the
parent's projection over the operator's stored fields, and let `applyDerivedSpec` rebuild a device
from the patch alone. `persistConfig` merges field by field (one row per field), so the damage is the
fields the projection or the patch names, not the whole config.

The settings backend's `get` throws on an unreadable or busy store (it answers `undefined` only for a
collection that is not declared yet, and the device-row store declares first), so a failed read does
reach the caller as a failure and an answered `null` is a true "no row": `allocateDeviceId` always
leaves one.

`reloadDevice` (a fold or form change, a migration) tore the live device down first and then read
its metadata and created it. A read that failed, or a create the hub refused, left the device dead with
no retry; a migration fell back to restarting the addon, a fold only logged.

## Decision

A device build reads its stored metadata and config and REFUSES when a read did not answer
(`DeviceMetaLoadError`, `DeviceConfigLoadError`, one tagged warn each). `null` or `undefined` from
`loadMeta` is an answered "no row" and builds as a first create; an answered `{}` config builds. The
same refusal covers `create()`, the accessory child spawn (a step of its bounded retry), the rebuild
closures and `applyDerivedSpec` (which loads before it tears anything down).

`reloadDevice` reads everything that can refuse (allocate, row, class lookup, the first-class
children) BEFORE it decommissions. A create refused after the teardown, the device or a first-class
child, enters the same bounded restore retry (D347) and still throws, so a caller keeps its fallback.

## Consequences

A device may answer ten seconds to a few minutes late after a busy boot, instead of appearing as the
wrong kind. When the bound runs out the provider's `getStatus().error` names it; a device stays unbuilt
until the provider restarts or something calls `reloadDevice`.

Known exposure, unchanged by this record and made slightly more likely: while a retry runs, the
device has no live owner, and an exporter can shrink a composed device (Alexa pushes a shrunk shape
after 90 s, HomeKit drops missing services after 120 s). Exports treating "no live owner" as unknown
rather than shrunk is a separate change.

Rows already stored as `generic` are not repaired by this. `loadContext` still builds its context on
the placeholder meta; it is a separate change because ONVIF then starts seeing its real name and
disabled flag.

## Enforcement

`device-build-refuses-unread-state.spec.ts`, `accessory-spawn-retry.spec.ts` and
`base-device-provider-reload.spec.ts` each fail without the matching site. Nothing checks a NEW
`.catch(() => null)` on a load; review only.
