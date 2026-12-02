---
id: D1119
title: A device mesh is shown by the addon that owns it, and there is no shared device-mesh capability
status: accepted
date: 2026-12-02
supersedes:
applies-to:
  - packages/types/src/capabilities/mesh-page-actions.ts
  - packages/types/src/capabilities/mesh-schemas.ts
  - packages/ui-library/src/composites/device-mesh/**
  - packages/addon-matter-broker/src/matter-mesh-page-actions.ts
  - packages/addon-provider-zigbee-z2m/src/z2m-mesh-page-actions.ts
---

## Context

The radio meshes of devices (a Matter fabric over Thread or Wi-Fi, a Zigbee2MQTT
network) were first read through a device-native `device-mesh` capability: each
node device registered a provider, a central Network tab ("Device networks")
enumerated the devices that carried it, and a per-device widget linked back to
it. The capability carried eight methods, a join-progress event and a 4-minute
request timeout for a scan. Both providers needed the same things the capability
could not give them cleanly: a scan runs for minutes and a request must not wait
for it, join and remove are protocol specific, and a central page that had to
know every radio was the wrong owner of any of it.

## Decision

A device mesh is shown by the addon that owns the radio. The addon answers the one
protocol of `mesh-page-actions` (custom actions: networks, a snapshot, a scan that
is STARTED by one action and READ back from the snapshot, node diagnostics, join,
remove) and renders the shared `AddonMeshPage` of `@dominevo/ui-library` on its own
page. There is no `device-mesh` capability, no central device-network page and no
per-device mesh widget. A new radio family adds its own page over the same actions.

## Consequences

The schemas of a mesh (`MeshTopology`, `MeshNode`, `MeshNodeDiagnostics`, the join
types) stay in `@dominevo/types` as plain schemas (`mesh-schemas.ts`), not a
capability. There is no cross-addon view of every mesh at once and no "where does
this device sit in its mesh" card on the device page; an operator opens the owning
addon's page. The `device-mesh.join-progress` event is gone: the Z2M addon keeps the
join steps of the current permit-join window (announced, interviewing, ready,
failed, left) in memory, bounded and cleared when a new window opens, and the page
reads them as the optional `events` list of the join state.

Matter's manual battery "read now" was dropped on purpose: battery levels of Matter
battery nodes keep arriving through the subscription, via `fromFoldedPowerSource`
in `matter-endpoint-device.ts`.

## Enforcement

Codegen: the capability no longer exists, so a consumer that calls `deviceMesh.*`
fails to typecheck. The addon page actions are covered by each addon's
`*-mesh-page-actions.spec.ts`.
