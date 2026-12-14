---
title: Local development and worktrees
last-verified: 2026-12-14
applies-to:
  - scripts/worktree-setup.sh
  - scripts/ship-staging.mjs
  - scripts/check-worktree-links.mjs
---

# Local development and worktrees

One main clone is installed once. Every parallel worker (an agent, or you on a
second branch) gets a git worktree that borrows the main clone's
`node_modules`. Nothing is ever installed inside a worktree.

## Initialise the main clone

```bash
git clone https://github.com/dominevo/server.git && cd server
git submodule update --init viewer     # only when you touch the viewer
npm install                            # ONCE, in the main clone only
npm run build                          # or: npm run build -w packages/<pkg>
```

`types` and `ui-library` often have to be built before the packages that import
them. Keep the main clone current before any install (`git merge --ff-only
origin/main`): an old lockfile installs old dependency versions.

## Start a new worker

```bash
bash scripts/worktree-setup.sh <name> <branch>
```

This fetches, creates `.claude/worktrees/<name>` on a new `<branch>` from <!-- drift-ok: glob or runtime path, not a repo file -->
`origin/main`, copies the main clone's local git identity, and links
`node_modules` to the main clone's. Workspace packages (`@dominevo/*`) link to
the worktree's own directories, so the branch is typechecked and tested against
its own build.

Then build what the branch changes, inside the worktree, and flip the links to
the fresh builds:

```bash
npm run build -w packages/ui-library   # and/or -w packages/types
npm run build -w packages/system       # when the backend imports new system exports
bash scripts/worktree-setup.sh --link
```

`--link` is the idempotent self-heal. It links whatever is missing, never
replaces a real directory or a correct link, and does nothing in the main
clone. `npm run ship`, `verify:stage`, `verify:push`, `test:related`,
`test:pkg` and `typecheck:pkg` call it first. `--prune` lists directories under
`.claude/worktrees` that are not registered worktrees, and registered worktrees <!-- drift-ok: glob or runtime path, not a repo file -->
holding a real install; it never deletes anything.

## Ship and remove

From the worktree: `npm run ship` (rebases on `origin/main`, runs
`verify:stage`, pushes `staging/<branch>`, watches CI, which promotes main).
Before removing a worktree, check its commits landed
(`git log <base>..<branch>`).

## Never `npm install` in a worktree

The symlinked `node_modules` is the main clone's directory. An install in a
worktree, on 2026-12-14, pruned packages from the main clone's `node_modules`,
left `packages/*/.node_modules-XXXX` temp directories (ship refuses a dirty <!-- drift-ok: glob or runtime path, not a repo file -->
tree), turned the worktree's `packages/*/node_modules` into real directories <!-- drift-ok: glob or runtime path, not a repo file -->
with nested links back to main (`verify` then says "links point outside this
worktree") and left nested dependencies missing (build `MISSING_EXPORT`).

## Recovery

1. In the **main clone**: `git merge --ff-only origin/main`, then `npm install`.
2. In the worktree: delete the real `packages/*/node_modules` and <!-- drift-ok: glob or runtime path, not a repo file -->
   `server/*/node_modules` directories and any `packages/*/.node_modules-*` <!-- drift-ok: glob or runtime path, not a repo file -->
   leftovers, then `bash scripts/worktree-setup.sh --link`.
3. Rebuild the packages the branch changed.

If `node_modules` merely looks broken, run `--link` first and report to the
coordinator instead of installing.
