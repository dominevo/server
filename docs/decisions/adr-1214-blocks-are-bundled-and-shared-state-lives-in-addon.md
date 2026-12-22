---
id: D1214
title: Blocks are bundled against the per-module types build, and process-wide state lives in /addon
status: accepted
date: 2026-12-22
applies-to:
  - packages/system/src/builtins/core-blocks/compile-block.ts
  - packages/system/src/builtins/core-blocks/block-build-stamp.ts
  - packages/system/src/builtins/core-blocks/block-supervisor.ts
  - packages/types/src/addon.ts
  - scripts/check-types-state-chunk-shared.ts
---

## Context

Every operator code block runs in its own runner. `compileBlock` only
transformed a single-file block, so `import … from '@dominevo/types'` stayed a
bare specifier and the runner loaded the eager 6.3 MB root bundle: about 300 MB
more per block, 45 blocks on one hub.

The obvious fix, bundling the block against the per-module build, splits state.
`@dominevo/types` and `@dominevo/types/addon` share one chunk, and that chunk
holds process singletons the wrapper's `BaseAddon` reads: the instance-switch
tables, the debug interest and the log-channel registry. A block that inlines
its own copy of those modules records a switch the wrapper never sees. A first
reading ("root and /addon are already separate bundles") was wrong.

## Decision

A block is always bundled. The bare `@dominevo/types` resolves to the closure's
own `dist/esm` entry (its `module` export condition); every other bare import
stays external. The modules that hold process-wide state are redirected, by
resolved file, to `@dominevo/types/addon`, which the wrapper already loads, so
the block and its wrapper share one instance. Test seams (`__reset…ForTests`)
become stubs that throw. New state belongs in a module named in
`BLOCK_SHARED_STATE_MODULES` and exported from `/addon`.

A materialised build carries `dist/block.stamp.json` (source hash and compiler
stamp: revision plus the inlined types version), written after the output. A
launch whose stamp matches skips the compile; a build without a stamp is always
recompiled. When a compile fails and the build on disk came from the SAME
source, that build runs, with a warning and a note on the block; a different
source stays `failed`: older logic never runs silently. Rejected: falling back
to the bare root on a bundling failure, which silently brings the 300 MB back.

## Consequences

A compile costs about half a second where the old transform cost a
millisecond, and launches are serial, so the stamp keeps boot from paying it
for every block. The compiler stamp must be bumped (`BLOCK_COMPILER_REVISION`)
when the bundling rules change.

## Enforcement

`check-types-state-chunk-shared` (dist) proves root and /addon share one copy of
each state module; `compile-block-state-modules.spec` keeps the redirect list
equal to the modules' exports and scans for unlisted singletons;
`compile-block-shared-state.spec` runs a compiled block beside the real
wrapper; the output guard refuses a compiled block that imports the root.
