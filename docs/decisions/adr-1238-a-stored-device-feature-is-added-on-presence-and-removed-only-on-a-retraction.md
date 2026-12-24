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
  - packages/system/src/builtins/device-manager/device-bindings-store.ts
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

A first version of this decision removed a feature at the settle that followed
a provider's `native-unregistered` event or shrinking register frame. That is
unsafe: a provider that stops, restarts or crashes sheds its caps one by one,
in separate ticks, exactly as a live provider drops one, and for a provider
running on the hub the node it answers from (`hub`) is always online. The
statement alone cannot tell "this cap is gone" from "I am going".

## Decision

A feature the bindings imply is stored, at once (unchanged).

A stored feature the bindings do not imply is removed only on one of four
grounds.

**1. A provider retraction, confirmed by a second look.** A provider that stops
serving a cap of a device makes a CANDIDATE, never a removal. The candidate
records the addon and the identity of the connection that addon's process was
on when it spoke. It is confirmed by a bindings read that

- started at least `RETRACTION_CONFIRM_AFTER_MS` (30 s) after the candidate,
- ANSWERED, and does not list the cap, and
- finds the same provider still on the SAME connection.

A connection that closed or was replaced ends its candidates: that is what
stopping, restarting and crashing have in common and a live provider dropping
one cap does not. A read or a write that failed decides nothing; the candidate
stays for a later look, which applies the same test (D49: a read that would
destroy work is confirmed by a second read, and a failed read changes
nothing). A cap bound again ends its candidate, and so does a register
frame that adds it or a `native-registered` event that names it, at once: a cap
withdrawn, served and withdrawn again waits 30 s from the LAST withdrawal. When the read shows the owner
serving no cap of the device at all, the due candidates are dropped: the whole
device went (disabled, torn down), which takes no feature.

One look is scheduled per device, at its oldest candidate's due time; any
settle that runs after the wait is a second look as well. The look is
cancelled when the device is removed and at shutdown. It reads what is
connected NOW and decides from that: it is not a wait for a node to register,
which D3 forbids, and nothing is retried to make a provider appear.

The connection identity:

- a provider in a hub child runner: `LocalChildRegistry` numbers every accepted
  connection; the hub names it `<nodeId>#<n>` and offers
  `kernel.childConnectionOf(nodeId)`, `null` when the child is not connected.
  The candidate is made from the child's register FRAME, which
  `kernel.onChildNativeCapsChanged` hands on with the connection that sent it
  (the difference to that same connection's previous frame; the first frame of
  a connection retracts nothing, and a connection a newer one replaced says
  nothing). The child's `native-unregistered` EVENT makes no candidate: it
  does not say which connection sent it, and a predecessor's late event would
  be taken for its successor's word. It only starts a settle;
- a provider in the hub's own process: one fixed identity, and the candidate
  is made from its `native-unregistered` event;
- a provider on an agent: none. The hub cannot tell an agent runner's
  connection from its successor's, so an agent-hosted provider's retraction is
  never a candidate.

**2. The operator's switch-off of a wrapper cap that has no native.** The
persisted wrapper binding with an explicit `null` says "no wrapper". It does not
say "function off": a native provider keeps serving the cap, and one that has
not registered yet will. So the row counts only together with a FACT: the
device's owner is connected and, on that connection, lists the device's native
caps without this one (`ownerCapListing`; for a hub child from its latest
register frame through `kernel.childDeviceCaps(deviceId)`, for the hub's own
process from the capability registry). An owner that lists nothing for the
device is unknown, and unknown is never evidence.

- The fact holds when the operator switches off: the feature is removed by that
  settle. A cap the owner withdrew on this connection less than a second look
  ago does not qualify: the owner may be stopping.
- The fact is learned later (the provider was away at the switch-off, or the
  hub restarted): it makes a candidate and is confirmed like a retraction, 30 s
  later on the same connection.

A `null` on a cap that is not `kind: 'wrapper'` is ignored: the cap resolves as
if the row were absent. The recovery call for a retired wrapper activation
leaves one on `doorbell`. The row is read with the bindings at every settle and
by the boot reconcile, so a switch-off holds across a hub restart.

**3. A companion's removal.** A wrapper cap that binds through a companion
(`bindsWhenDeviceHas`, e.g. `timed-run` through `switch`) and is not bound goes
when one of its companions is gone by ground 1 or 2. A companion that is merely
not bound takes nothing with it.

**4. The provider does not implement the feature's methods.** The cap is bound
and its registration lists methods that lack the ones the feature needs
(`settleStoredFeatures`). This is sound under restarts: a method list exists
only on a live registration. An entry taken from a register frame, from the
cluster fallback, from a composer claim or from a wrapper has none and reads
as "all methods", so a restart can add a feature early and never remove one.

A cap that is merely not bound keeps its feature, and the deriver says so once
per device and cap. The existing gate (the owner serves a cap from an online
node) still stands in front of every settle.

A register frame also ADDS: a cap it lists that the push cache does not hold
is written there, so a dropped `native-registered` event no longer hides a
cap. The node registry carries no native cap of a hub child.

## Consequences

- A provider that stops, restarts or crashes costs no feature, whatever the
  order and spacing of its unregistrations, and however long it stays away.
- A provider that really drops a cap while it keeps running loses the feature
  30 s later, not at once. That includes a provider that reloads a device in
  place: a cap back within the wait is never removed; one that takes longer is
  removed and added again when it registers.
- A device the composer owns is served by the engine addon behind its block,
  in the engine's own runner. That runner's connection closes when the engine
  stops, so its retractions are never confirmed, and a composed cap stays
  bound through the persisted claim.
- A cap that disappears ACROSS a provider restart (a firmware that dropped a
  function, a driver update) keeps its feature: the new connection never
  listed the cap, so it never retracts it. The cost is a control that answers
  "not available".
- Agents: nothing an agent-hosted provider retracts removes a feature, and
  neither does a switch-off. Its features are added on presence and removed
  only by ground 4. A cap an
  agent provider really dropped keeps its feature.
- A provider in the hub's own process has one identity for the life of the
  hub. A builtin that unregisters a cap and does not register it again within
  30 s, while its owner still serves another cap of the device, loses the
  feature until it registers again.
- A wrapper whose addon the operator uninstalled keeps its feature. The
  capability registry forgets a wrapper the same way when its addon is
  uninstalled, restarting or crashed.
- A device whose type no longer admits a default-active wrapper keeps the
  feature: the type gate stops the binding and is not evidence for a removal.
- The operator's switch-off is not evidence where the hub cannot tell that a
  native is absent, and the feature is kept: a device whose owner runs on an
  agent (its register frames do not reach the hub), a device the composer owns
  (its natives come from an engine addon, and nothing says which engine is still
  to register), a device with no known owner.
- "Listed without the cap for 30 s on one connection" is not proof for a driver
  that registers a native `ptz-autotrack` only after it reached the camera. The
  two drivers that have one register it at restore from their persisted probe,
  so it is in the first frame. A camera with a `null` row whose probe was never
  persisted loses the feature 30 s after a restart if it stays unreachable, and
  gets it back when the cap registers: at the next successful login for Reolink;
  for Hikvision only at the next provider start, because its probe reads a
  network error as "not supported" and is not repeated.
- The composer drops a graft left by its previous process (`retractStale`) with
  an event only. No frame of the new connection ever listed that cap, so there
  is no candidate: a block deleted across a composer restart keeps the feature
  it gave its device. Accepted.
- A cap taken from a frame has no method list, so it reads as "all methods"
  until its event arrives.
- A late frame of a replaced connection still replaces the child's entry in
  `LocalChildRegistry` (routing, as before this decision); only its device-cap
  change is ignored.

## Enforcement

`derived-features-child-frames.spec.ts` drives the real `LocalChildRegistry`
and the device manager with a fake clock: stop with the caps unregistered 0, 5
and 200 ms apart, restart inside and after the wait, crash, boot order, two
connections of one child, an agent, a composer-owned device, the removal at
the second look, the companion, the switch-off with the provider online, away
and across a hub restart, a `null` row in front of a native (restart, stop), the
`doorbell` row, and a cap withdrawn twice.
`feature-deriver.spec.ts` holds the candidate rules one by one (failed read,
failed write, unknown claims, one look per device, removal of the device,
shutdown). `child-native-caps-delta.spec.ts` (per connection, replaced
connection), `child-native-caps-announce.spec.ts` (the service names the
frame's connection, and answers `childConnectionOf` and `childDeviceCaps` for the
live one only),
`kernel-child-native-caps.spec.ts` and `native-caps-routing-pin.spec.ts`.
No guard.
