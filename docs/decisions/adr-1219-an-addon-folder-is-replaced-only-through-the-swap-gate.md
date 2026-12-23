---
id: D1219
title: An addon folder is replaced only by two renames under the swap gate, and a runner start waits on it
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/system/src/kernel/addon-dir-swap.ts
  - packages/system/src/kernel/addon-swap-gate.ts
  - packages/system/src/kernel/addon-installer.ts
  - packages/system/src/kernel/moleculer/process-service.ts
  - server/backend/src/agent/agent-deploy-swap.ts
  - server/backend/src/core/runner-health/runner-boot-check.ts
---

## Context

An addon update, a deploy and a server-update convergence replace
`<addonsDir>/<package>` while runners start from it. A runner that started in the
gap read a missing `package.json`, died once with ENOENT and was respawned as a
crash (seen with a decoder addon on an agent). The boot check judged such a
runner as failed too ("DEGRADED 67/68" for an addon that was back two seconds
later). The update path made it worse than it had to be: `applyUpdate` renamed the
live folder to a backup BEFORE the whole npm install, so the folder was missing
for the length of the install, and the dev copy path removed and rebuilt it in
place.

## Decision

The new tree is always built beside the target first (same filesystem). The folder
is then replaced only by `swapAddonDir`: `live -> aside`, `staged -> live`, with
the in-memory `addonSwapGate` held across both renames. A runner start
(`$process.spawnRunner`, restart, restart-all, a crash respawn) awaits the gate
for every folder it loads from; there is no timer and no retry. A failed swap puts
the old copy back and releases the gate in `finally`. A journal is written before
the first rename and removed after the second; `recoverInterruptedSwaps` repairs a
process killed in between at the next boot (the old copy comes back, because the
install manifest is written after the swap). The boot check reports a runner whose
folder is being swapped as `updating` and judges it after the swap ends.

## Consequences

A gap of two renames remains (a directory rename over a non-empty directory is not
atomic); it is covered by the gate, not removed. On Windows the first rename fails
while a file under the folder is open: the swap then fails before anything moved,
the old copy stays usable, and the caller sees the error. A runner that was already
spawned and reads its package inside the gap is not covered (the gate is
in-process; the runner is another process): it is bounded by the crash supervisor
as before. Nothing else may rename or remove an installed addon folder.

## Enforcement

Specs: `addon-dir-swap.spec.ts`, `addon-swap-gate.spec.ts`,
`process-service-addon-swap.spec.ts`, `addon-installer-update.spec.ts`,
`addon-installer-tgz-staged.spec.ts`, `agent-deploy-swap.spec.ts`,
`runner-boot-check.spec.ts`. No guard.
