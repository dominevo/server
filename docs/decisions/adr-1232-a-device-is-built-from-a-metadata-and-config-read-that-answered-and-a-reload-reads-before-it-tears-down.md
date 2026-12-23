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
  - packages/types/src/device/restore-retryable-error.ts
  - packages/system/src/kernel/moleculer/persisted-device-rows.ts
  - packages/system/src/kernel/moleculer/worker-device-restore.ts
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
wrong kind. When the bound runs out the provider's `getStatus().error` names it, and a failure that can
change by itself is still retried every ten minutes (see the amendment below); one that cannot waits
for a provider restart or a `reloadDevice`.

Known exposure, unchanged by this record and made slightly more likely: while a retry runs, the
device has no live owner, and an exporter can shrink a composed device (Alexa pushes a shrunk shape
after 90 s, HomeKit drops missing services after 120 s). Exports treating "no live owner" as unknown
rather than shrunk is a separate change.

Rows already stored as `generic` are not repaired by this. `loadContext` still builds its context on
the placeholder meta; it is a separate change because ONVIF then starts seeing its real name and
disabled flag.

## Amendment (planning#1508): one failed read costs one row, and the bound is not the end

The boot restore itself read every row's config in one `Promise.all`: one read that failed rejected the
lot, and the provider restored NOTHING. Both boot paths (the forked runner and the in-process registry)
now share `persisted-device-rows.ts`:

- each config read settles on its own; only the rows that failed are read again (1, 2 and 5 s, and only
  while the first attempt is under 10 s old, so a read that already held the boot for its timeout is not
  repeated). An answer of `null` is unread, like a throw.
- a row still unread reaches `restoreDevices` as `{ config: {}, configUnread: true }`; a row that was read
  carries no marker. `BaseDeviceProvider.restoreDevices` re-reads a marked row BEFORE `onRestoreDevices`,
  `deviceClassForRow`, `healSavedConfig` or any override sees it, so none of them can take `{}` for a
  config. A row that still does not answer is held back, with its children, and joins the bounded retry
  (D347); it is never healed, classified, quarantined as config-less or persisted from.
- an addon built before the marker (`acceptsUnreadConfigRows` absent) is never handed such a row: it
  would read `{}` as a config. The row is left out of that restore with a tagged warn and comes back at
  the next addon start.
- `listPersistedByAddon` failing is retried inline (1, 2, 5 s), then at 10, 30 and 90 s behind the
  caller, which is never held for the slow rounds; the last failure is an ERROR naming the addon.
- after the bounded rounds, a device whose last failure is `restoreRetryable` (a stored state that did not
  answer, a parent not back yet: typed, never matched on the message) is tried again every ten minutes by
  one unref'd timer per provider, cleared on shutdown. The row is dropped when it is live, answers "no
  row", or fails with something that cannot change. The permanent-failure log and state stay; a later
  success clears them. A vendor dial that failed, a missing class or a schema refusal are not on the list,
  so a camera that is simply offline is not retried by this.

### Follow-up: what runs after a late restore

A provider that wires its devices after the restore does it in `onRestorePassDone`, which the base
runs after the boot pass, a held-back row restored late, and every bounded or slow retry that built
a device (and after a reload); it must be idempotent. `restoreDevices` is not overridden for that.
A lookup that asks "does this device exist already" also asks `heldBackRows()`, or it creates a second
one beside a row that waits. A child whose parent failed for good ends with one ERROR, never a
ten-minute retry forever. A reload reads the stored config before the teardown and classifies the
row on it; the retry of a refused create reads it again. Specs: `base-device-provider-restore-pass-done.spec.ts`,
`base-device-provider-reload.spec.ts`, `restore-rows.spec.ts` (ecowitt).

## Enforcement

`device-build-refuses-unread-state.spec.ts`, `accessory-spawn-retry.spec.ts` and
`base-device-provider-reload.spec.ts` each fail without the matching site; so do
`persisted-device-rows.spec.ts`, `worker-device-restore-unread.spec.ts`,
`base-device-provider-unread-config.spec.ts` and `base-device-provider-slow-retry.spec.ts` for the
amendment. Nothing checks a NEW
`.catch(() => null)` on a load; review only.
