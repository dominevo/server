---
id: D1204
title: A container folds only on its provider's declaration, and its references are re-pointed before the child is removed
status: accepted
date: 2026-12-20
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/container-fold.ts
  - packages/system/src/kernel/moleculer/device-cap-proxy.ts
---

## Context

A container with one meaningful child shows the operator two devices for one thing. Folding them means removing the child, and removal hooks delete the automations and exports that point at it. A fold that removed first lost them; one that relied on the in-memory removal fence let a provider restart respawn the child.

## Decision

The provider declares the fold (`getContainerFold`); the kernel never infers one. `applyContainerFold` re-points every reference to the parent first, refusing when a required owner cannot answer or when the child has children of its own (removal would cascade to them and nothing re-points them), then records the fold and the child's key durably (`foldedChildKeys`), then removes the child through the normal removal path. The spawn path drops specs whose key is in the parent's stored `foldedChildKeys`, whether or not the provider still declares a fold (a rolled-back provider does not bring the child back). A parent with folded keys passes its room to its descendants. Every step is re-runnable.

## Consequences

A provider must re-declare on every register and build the folded type when `fold.appliedAt` is set. A new addon that keeps references to a device joins `REPOINT_REQUIRED` or the fold refuses. A fold is never applied by a boot or a timer, only by the operator's call.

## P1 — the Matter broker folds a single-lock node

- `MatterNodeDevice.getContainerFold()` declares `{ type: Lock, primaryChildKey }` only when certain: the node is online, its persisted endpoint list agrees with the live snapshot, and that list is exactly one endpoint mapping to a lock. Anything else keeps the Container (the operator's rule: the Container type stays unless the provider is certain).
- After `appliedAt` the node is built as a Lock. The endpoint's behaviour (caps, report decode, events, presence, lock settings) was extracted from `MatterEndpointDevice` into `MatterEndpointBehavior`, mounted by the endpoint child unchanged and by the folded node. Node duties (network-link, BasicInformation, resync) stay on the node.
- The child's per-device settings are cleared with it (D865), so `matter-broker` implements `repointDeviceReferences`: for its own endpoint child and that child's parent node it copies the settings the node does not already hold, reporting each key; a dry run writes nothing. `matter-broker` is in `REPOINT_REQUIRED`, so a fold cannot run without it.
- The child's history is lost by design (operator decision). No automatic apply: the operator applies per lock, dry run first.

An applied fold is frozen: a later declaration cannot re-aim its type or key. A folded node mounts the lock behaviour from the endpoint its stored fold names, however many endpoints the node has now; the others keep spawning as children. If that endpoint is gone, the node keeps its type, logs a warning tagged with its device id and reports itself unavailable, never a lock without capabilities.
