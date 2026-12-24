---
id: D1238
title: A stored device feature is added on presence and removed only on a retraction
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/device/device-feature-requirements.ts
  - packages/system/src/builtins/device-manager/feature-deriver.ts
  - packages/system/src/builtins/device-manager/child-native-caps.ts
  - packages/system/src/kernel/transport/child-cap-protocol.ts
---

## Context

A device's `derived` features (PTZ, audio, reboot, doorbell ...) are stored on
its row and follow its bindings. The deriver used to make the stored set EQUAL
to what the bindings implied whenever the device's provider answered from an
online node. "The provider is online" was read from one served cap, so a
provider that had restored `camera-info` and not yet `ptz` was online with
`ptz` absent, and the feature was removed. Ten cameras lost PTZ, audio and
reboot at a hub boot this way (planning#1509, #1510).

The first repair made the gate finer. It cannot be made fine enough: a cap that
is not bound has four readings the kernel cannot tell apart — not bound YET at
hub boot, not bound yet after a child restart or an agent reconnect, not bound
until the driver reaches the device (a driver registers probe-gated caps after
its first login, and its restore helper reports success either way), and
really gone.

Two other ideas were tried and dropped. Carrying the device caps of hub
children in the node registry would give one authority, but every reader of
the registry's native caps matches on cap name and node, never on the device:
filled, it routes a call for a device nobody serves to the child that has the
same cap for another device (`native-caps-routing-pin.spec.ts`). And "the
child finished restoring and does not list the cap" is not proof either, for
the probe-gated caps above.

## Decision

A feature the bindings imply is stored. A stored feature they do not imply is
removed only when its cap was RETRACTED, or when the cap is bound by a
provider that lacks the feature's methods. A retraction is one of:

- a `native-unregistered` or `wrapper-deactivated` event for that device and
  cap;
- a hub child's register frame that no longer lists a device cap the SAME
  connection had listed. `LocalChildRegistry`, which already holds the
  descriptors, computes that difference per connection and the hub hands it to
  the device manager through `kernel.onChildNativeCapsChanged`, before the
  manifest gate. It is the statement a dropped event would have made, over a
  channel that does not drop. The first frame of a new connection removes
  nothing.

A retraction is evidence for the settle that follows it and no longer. A cap
that is merely not bound keeps its feature, and the deriver says so once per
device and cap. The existing gate (the owner serves a cap from an online node)
still stands in front of every settle, so a removal happens in a subset of the
cases it happened in before.

The same frame also ADDS: a cap it lists that the push cache does not hold is
written there, so a dropped `native-registered` event no longer hides a cap.

The node registry carries no native cap of a hub child.

## Consequences

- A cap that disappears ACROSS a provider restart (a firmware that dropped a
  function, a driver update) keeps its feature: the new process never listed
  the cap, so it never retracts it. The cost is a control that answers "not
  available". Removing it needs a fact no provider states today ("this is the
  device's complete cap set").
- Agents have no carrier: an agent's children do not register with the hub, so
  their device caps follow the events alone. An absence never removes; a lost
  `native-unregistered` from an agent leaves the feature until the next one.
- A cap taken from a frame has no method list, so it reads as "all methods"
  until its event arrives.
- A provider that unregisters some caps of a device while it keeps serving
  others removes those features, as before.

## Enforcement

`derived-features-child-frames.spec.ts` (boot order, child restart, crossed
connections, lost events, agent devices, the limit above), the retraction cases
of `feature-deriver.spec.ts`, `child-native-caps-announce.spec.ts` (the real
frame path, before the gate) and `native-caps-routing-pin.spec.ts`. No guard.
