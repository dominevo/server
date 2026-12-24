---
id: D1236
title: A standalone HomeKit accessory is published at start only when it has what it had, under a bound
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/addon-export-hap/src/hap-export.addon.ts
  - packages/addon-export-hap/src/reconcile/accessory-shape.ts
---

## Context

The export addon comes up before the device providers and the composer. At a
start it built each accessory from the bindings, features and stream profiles
readable at that moment, and rebuilt it as the rest arrived: one camera was
published three times per start (bare, with its vendor caps about 8 s later,
as a doorbell with recording about 80 s later), and every publish is a new
accessory database for each paired controller. Only a hash of the shape was
persisted, so a start could not tell "the device stack is not up yet" from
"the device changed while the addon was down".

Publishing at once from the remembered shape was considered and rejected: a
build cannot keep a cap that is not bound, and an accessory that advertises a
service nothing serves is worse than one that is late.

## Decision

The shape each accessory was last published with is persisted
(`lastPublishedShapes`, one entry per bridge and device, parsed per entry).
An exposed device with no accessory in the process is published only when its
shape lacks nothing the remembered one had. What is missing is an unconfirmed
removal (D49): the publish waits for it, or for a confirming read
`SHAPE_REMOVAL_CONFIRM_MS` later that still finds it gone. A hold never
outlives `PUBLISH_HOLD_MAX_WINDOWS` windows: a shape still unreadable or still
moving at the last one is published as it is. A recording slot that goes away
on a live accessory is a removal too. An accessory that rides the bridge is
never held: the bridge is published at once, and an accessory absent from it
reads to a paired Home as removed, with its room and automations.

## Consequences

After a hub restart a standalone camera or television stays unpublished until
its caps are back — about 80 s longer than before on a hub whose composer
grafts late, and at most three windows. The first start after the update has
no remembered shape and behaves as before. A bridged accessory still
republishes as its caps arrive. A device removed or unexposed must clear its
remembered shape, running bridge or not.

## Enforcement

`packages/addon-export-hap/src/__tests__/start-publish-hold.spec.ts`. No guard.
