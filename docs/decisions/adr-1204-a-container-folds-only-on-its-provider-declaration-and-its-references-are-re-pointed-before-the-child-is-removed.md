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
