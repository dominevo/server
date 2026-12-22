---
id: D1212
title: An addon call to snapshot.getSnapshot goes through the snapshot wrapper, not the device-native owner
status: accepted
date: 2026-12-22
supersedes:
applies-to:
  - packages/types/src/capabilities/snapshot.cap.ts
  - packages/types/src/capabilities/capability-definition.ts
  - packages/system/src/kernel/transport/parent-unowned-call.ts
  - server/backend/src/core/moleculer/moleculer.service.ts
---

## Context

A door-open notice took a forced live picture of the linked camera in 310 ms and
then dropped it as stale ("frame 135933 ms older than the event"). `ctx.api.snapshot.getSnapshot({ deviceId, force })`
from an addon reached the camera driver (the device-native owner), because the
route prefers the exact device owner and only falls back to the singleton
provider. The snapshot wrapper therefore never stored the frame, and the date the
notification reads back (`getSnapshotOverview`, the wrapper's cache) belonged to
an older frame. The freshness judge dropped a picture that was in fact live.

## Decision

A cap method may declare `viaWrapper: true`. A NON-native call to it from an
ADDON routes to the wrapper provider with `deviceId` kept as an argument, on all
three entries (hub parent handler, `callCapabilityOnNode` for in-process addons,
agent handler, which forwards to the hub). `native: true` still answers the
device-native owner first, so the wrapper reaches its own native without a loop.
With no wrapper provider the call falls back to the native. Only
`snapshot.getSnapshot` declares it. The wrapper serves any device regardless of
its activation, so a switched-off device still returns a picture, and its
sleeping and battery gates apply: a non-forced call never wakes a sleeping camera.

The hub's own tRPC router stays native-first, so the UI refresh keeps the same
bypass; it is not changed here. A general rule over the roughly twenty
`kind: 'wrapper'` caps was rejected as unproven blast radius, and reusing
`systemOnly` was rejected because the native still implements this method.

## Consequences

Addon callers (notification stills, exporters, the pipeline, the Reolink cache
refresh) now get the wrapper's cache and gates and its latency. The freshness
judge is unchanged: a forced capture that fails and a wrapper that serves its old
cached frame is still dropped as stale. A cap change: `@dominevo/server` needs a
force-publish to reach nodes.

## Enforcement

`parent-unowned-call-via-wrapper.spec.ts` (real `LocalChildRegistry` with a native
and a wrapper child) and `moleculer-via-wrapper.spec.ts`. Nothing guards a new
method from omitting the flag: review only.
