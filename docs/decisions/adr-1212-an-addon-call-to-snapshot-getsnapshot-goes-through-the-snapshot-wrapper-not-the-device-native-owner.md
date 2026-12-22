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
  - packages/system/src/kernel/transport/local-child-registry.ts
  - server/backend/src/core/moleculer/moleculer.service.ts
  - server/backend/src/agent/main.ts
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

A cap method may declare `viaWrapper: true`. A NON-native call to it from an ADDON that
names no node reaches the WRAPPER provider, with `deviceId` kept as an argument. Three
entries enforce it, in the order a call meets them:

1. **The `LocalChildRegistry` sibling short-circuit** (hub and agent) — where a forked
   addon's `cap-call-out` is first decided. `resolveChildId(cap, deviceId)` prefers the
   device owner, so it is bypassed for a `viaWrapper` method: the deviceId-less singleton
   child (the wrapper) answers, and the device travels in the args only. No wrapper child
   on this node ⇒ the call goes to `onUnownedCall`, never to the device owner here.
2. **The parent handler** (`onUnownedCall`, hub). It drops the deviceId from the route only
   when a wrapper is REACHABLE: a hub-local route is a wrapper by construction, a route
   ending on another node counts only when that node hosts a wrapper addon
   (`nodeHostsWrapper`; a native-only agent registers the same cap name). An agent has no
   resolver: it forwards the call to the hub with its deviceId kept, and the hub decides.
3. **`callCapabilityOnNode`** for in-process addons, gated by `origin.addonCall` and by the
   same reachability test on the target node.

`native: true` still answers the device-native owner first, so the wrapper reaches its own
native without a loop. An explicit node pin wins over the rule at every entry. With no
reachable wrapper the call keeps its deviceId and reaches the native, as it always did. The
wrapper serves any device regardless of its activation (`setWrapperActive`), so a switched-off
device still returns a picture, and its sleeping and battery gates apply: a non-forced call
never wakes a sleeping camera. A dispatch failure on the wrapper is logged with the device and
thrown, never silently turned into a native call. Claimed-status and device-call-redirect hooks
already read the device from the args for `systemOnly` methods, so passing the args' deviceId to them changes nothing: a covered device is still redirected.

Only `snapshot.getSnapshot` declares it. The snapshot wrapper is an `execution.isolate`
builtin, i.e. a forked runner child of the hub, like the camera drivers and the notification
center that call it.

The hub's own tRPC router stays native-first, so the UI refresh keeps the same bypass; it is
not changed here. A general rule over the roughly twenty `kind: 'wrapper'` caps was rejected
as unproven blast radius, and reusing `systemOnly` was rejected because the native still
implements this method.

## Consequences

Addon callers (notification stills, exporters, the pipeline, the Reolink cache
refresh) now get the wrapper's cache and gates and its latency. The freshness
judge is unchanged: a forced capture that fails and a wrapper that serves its old
cached frame is still dropped as stale. A cap change: `@dominevo/server` needs a
force-publish to reach nodes.

## Enforcement

`local-child-registry-via-wrapper.spec.ts` (a real child's `cap-call-out` with a native and a
wrapper sibling), `parent-unowned-call-via-wrapper.spec.ts` and `moleculer-via-wrapper.spec.ts`. Nothing guards a new
method from omitting the flag: review only.
