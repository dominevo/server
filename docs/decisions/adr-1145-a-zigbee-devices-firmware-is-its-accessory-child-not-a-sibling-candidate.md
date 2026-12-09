---
id: D1145
title: A Zigbee device's firmware is its accessory child, not a sibling adoption candidate
status: accepted
date: 2026-12-09
supersedes:
applies-to:
  - packages/addon-provider-zigbee-z2m/src/z2m-device.ts
  - packages/addon-provider-zigbee-z2m/src/provider-zigbee-z2m-adoption.ts
  - packages/addon-provider-zigbee-z2m/src/z2m-update-device.ts
---

## Context

The firmware of a Zigbee device (`<ieee>#update`, a `DeviceType.Update` device) was offered as a
second, top-level adoption candidate beside the device, "a sibling, never its child". Nothing tied
the two, the operator had to find and adopt it by hand, and the write-enum selects of the same
device were already accessory children created automatically. Two shapes for the same relation.

## Decision

The firmware Update device is an accessory child of the physical device, declared by
`ZigbeeDevice.getAccessoryChildren` when the server can update it, and created with it on adoption
and, for devices adopted earlier, on their next start. It is never an adoption candidate; the
picker lists it as a preview child. A flat `#update` device adopted earlier stays as it is (its
stableId cannot become a child's, and a re-parented child outside the spec list would be pruned): no
second child is declared beside it.

## Consequences

The firmware flag is stored in the device config, so a boot before the first listing does not drop
the child; an unread flat-device check answers `unknown`, which prunes nothing (D49). A flat device
adopted earlier keeps its own row until the operator removes it; removing it lets the child appear
on the next reconcile.

## Enforcement

`z2m-device.spec.ts` (firmware child) and `z2m-adoption.spec.ts` (no candidate, preview child).
