---
id: D1204
title: A container folds only on its provider's declaration, and its references are re-pointed before the child is removed
status: accepted
date: 2026-12-20
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/container-fold.ts
  - packages/system/src/kernel/moleculer/device-cap-proxy.ts
  - packages/addon-provider-homematic/src/devices/hm-container-fold.ts
---

## Context

A container with one meaningful child shows the operator two devices for one thing. Folding them means removing the child, and removal hooks delete the automations and exports that point at it. A fold that removed first lost them; one that relied on the in-memory removal fence let a provider restart respawn the child.

## Decision

The provider declares the fold (`getContainerFold`); the kernel never infers one. The fold apply re-points every reference to the parent first, refusing when a required owner cannot answer or when the child has children of its own (removal would cascade to them and nothing re-points them), then records the fold and the child's key durably (`foldedChildKeys`), then removes the child through the normal removal path. The spawn path drops specs whose key is in the parent's stored `foldedChildKeys`, whether or not the provider still declares a fold (a rolled-back provider does not bring the child back). A parent with folded keys passes its room to its descendants. Every step is re-runnable.

## Consequences

A provider must re-declare on every register and build the folded type when `fold.appliedAt` is set. A new addon that keeps references to a device joins `REPOINT_REQUIRED` or the fold refuses. A fold is never applied by a timer (D3). Amended: see the amendment below.

## P1 — the Matter broker folds a single-lock node

- `MatterNodeDevice.getContainerFold()` declares `{ type: Lock, primaryChildKey }` only when certain: the node is online, its persisted endpoint list agrees with the live snapshot, and that list is exactly one endpoint mapping to a lock. Anything else keeps the Container (the operator's rule: the Container type stays unless the provider is certain).
- After `appliedAt` the node is built as a Lock. The endpoint's behaviour (caps, report decode, events, presence, lock settings) was extracted from `MatterEndpointDevice` into `MatterEndpointBehavior`, mounted by the endpoint child unchanged and by the folded node. Node duties (network-link, BasicInformation, resync) stay on the node.
- The child's per-device settings are cleared with it (D865), so `matter-broker` implements `repointDeviceReferences`: for its own endpoint child and that child's parent node it copies the settings the node does not already hold, reporting each key; a dry run writes nothing. `matter-broker` is in `REPOINT_REQUIRED`, so a fold cannot run without it.
- The child's history is lost by design (operator decision). Applied automatically (see the amendment).

An applied fold is frozen: a later declaration cannot re-aim its type or key. A folded node mounts the lock behaviour from the endpoint its stored fold names, however many endpoints the node has now; the others keep spawning as children. If that endpoint is gone, the node keeps its type, logs a warning tagged with its device id and reports itself unavailable, never a lock without capabilities.

## P2 — the Homematic container folds into its only actuator (planning#1445)

- `HmContainerDevice.getContainerFold()` declares `{ type, primaryChildKey: act-<channel> }` only when the device has exactly ONE actuator (cover, switch, light, climate or lock) and that is CERTAIN: the actuator set persisted on the container (`config.actuators`) agrees with the one derived from the live device AND a SECOND, separate read confirmed it (`config.actuatorsConfirmed`: the read that wrote the facts cannot vouch for them, since a partial read agrees with itself; a differing read rewrites them unconfirmed). The kernel asks for the declaration at register only, so the confirmation is persisted: writing it rebuilds the device and that register declares the fold. Two actuators, none (buttons only), an unpersisted set or an unread device keep the Container. Event-emitter, sensor, diagnostic and firmware children stay children of the folded device.
- The facts the fold needs live on the container's own config (`actuators`: key, channel, kind, capabilities, role), written from the live device by its reconcile (`applyDerivedSpec`, one rebuild) and stamped at adoption, so a first register declares the fold and the child is never built. A folded device is built from the STORED fold plus these facts, never from the live device, so it restores with the CCU library not yet connected; it binds the facade when the library arrives. A `light` folds as `Light` (the type its child is created with) and keeps switch semantics.
- The actuator's behaviour (caps, command routing to the actuator channel, decode, battery) was extracted from the child into `HmActuatorBehavior` over `HmValueFeed`, mounted unchanged by the child and by the folded container. The container keeps its own duties: re-sync, error caps, reachability-driven online, the remaining children. If the absorbed actuator is gone from the facts the device keeps its type, logs a warning tagged with its device id and stays offline; no sweep brings it online.
- A folded Homematic row is stored with the ACTUATOR's type, which `deviceClasses` does not list, so the provider overrides `deviceClassForRow` and names the container by the shape of its stable id (`hm:<integration>:<address>`, not the gateway, a standalone entity or a child key). `provider-homematic` is in `REPOINT_REQUIRED` and implements `repointDeviceReferences`: it copies the child's per-device settings the container lacks (D865 clears them with the child). Channel, kind and capabilities are config and are not copied.

## Amendment (2026-12-21) — the provider's declaration applies by itself

The operator's decision: an API only for this case is not warranted, so the manual `deviceManager.applyContainerFold` cap method is deleted (no compatibility path) and device-manager applies a declaration on its own.

- **Triggers, no timer:** a register of the parent (the declaration arriving or changing), a register of a child under it, a child being linked to its parent, and one boot pass over parents with a declaration. A pass for one parent runs behind the previous one for it.
- **The rule:** run the dry run. Clean (every INSTALLED `REPOINT_REQUIRED` owner is registered and answered `ok`, no reference `cannot-repoint`, the child has no children of its own) means apply. Not clean means change nothing and log one warn tagged `deviceId` naming every blocker (D391). A retry rides on the next trigger (a register, or the readiness of a removal-hook owner that was installed but not yet registered, `owner-not-ready:<addonId>`; fixing a blocking reference triggers nothing by itself, the next register or boot re-judges it); a `settingsLost` entry of `unknown:` also refuses (`settings-unknown`), and the applied line names `settingsLost` and `externalIdentityChange`; the warn is kept per parent for the current set of blockers, so an unchanged set stays quiet and a changed one speaks again. There is no operator acceptance of a blocker: a reference nothing can re-point blocks the fold until it is fixed.
- **No child yet:** a node whose very first register already carries the declaration is stamped applied in that register (the spawn reads `foldedChildKeys`, so the child is never built) and reloaded to the declared type. The condition is a first registration with no children, so nothing can refer to a child.
- **Frozen:** an applied fold is never re-run by a register; the only repeat is one reload of an applied parent whose type has not changed yet (once per process from a register, again at boot), which cannot loop.
- **core-blocks:** its re-point provider read a linked trigger with the plain on/off/toggle parser only, so a trigger carrying any other vocabulary action (a remote's button press with its args) read as "cannot be read" and blocked every fold. It now reads the generic form first and the plain form second, and writes back in the form it read; "cannot be read" is left for values neither form reads.
