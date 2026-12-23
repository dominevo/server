---
id: D1219
title: An addon folder is replaced only through the swap - built beside, two renames, a journal
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/system/src/kernel/addon-dir-swap.ts
  - packages/system/src/kernel/addon-installer.ts
  - packages/system/src/kernel/fs-utils.ts
  - server/backend/src/agent/agent-deploy-swap.ts
---

## Context

An addon update, a deploy and a server-update convergence replace
`<addonsDir>/<package>` while runners start from it. A runner that started while
the folder was missing read no `package.json`, died once with ENOENT and was
respawned as a crash (seen with a decoder addon on an agent); the boot check
judged such a runner as failed too. The update path made the gap long:
`applyUpdate` moved the live folder to a backup BEFORE the whole npm install, so
the folder was missing for the length of the install, and the core-package copy
removed and rebuilt it in place.

## Decision

The new tree is always built beside the target first, on the same filesystem, and
everything that must be inside it (including `.install-source`) is written before
the swap. The folder is then replaced only by `swapAddonDir`: `live -> aside`,
`staged -> live`, two synchronous renames. The swap is synchronous, so nothing in
the process can observe the gap: there is no in-process gate, no wait and no
retry (D3). The only readers that can hit it are other processes, bounded as
before by the crash supervisor (D6).

- A journal file (one per swap, with its intent) is written before the first
  rename and removed after the second. `recoverInterruptedSwaps` repairs a swap a
  killed process left half done, at the next boot: for a `replace` the old copy
  comes back (the install manifest is written after the swap); for a `restore`
  (a rollback, whose staged copy is the good one) the staged copy is promoted and
  the other is kept aside. A restore is never undone by its own recovery.
- A failed second rename puts the old copy back. If that fails too the swap throws
  `AddonSwapRestoreFailedError`, keeps its journal and the caller logs that the
  next boot or a manual restore recovers it - never "the previous copy is kept".
- A bookkeeping write that fails AFTER the swap (the install manifest) swaps the
  previous copy back, so files and manifest agree, and logs what really happened.
- A package with an update in flight in this process cannot be uninstalled.

## Consequences

A gap of two renames remains (a directory rename over a non-empty directory is not
atomic). On Windows the first rename fails while a file under the folder is open:
the swap then fails before anything moved, the old copy stays usable, and the
caller sees the error. Nothing else may rename or remove an installed addon
folder, except the named exemptions of the guard.

## Enforcement

Guard `scripts/check-no-addon-dir-swap-outside.ts`. Specs:
`addon-dir-swap.spec.ts`, `addon-installer-update.spec.ts`,
`addon-installer-tgz-staged.spec.ts`, `agent-deploy-swap.spec.ts`.
