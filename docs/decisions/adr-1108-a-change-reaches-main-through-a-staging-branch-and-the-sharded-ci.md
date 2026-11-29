---
id: D1108
title: A change reaches main through a staging branch graded by the sharded CI, which fast-forwards main with the tested sha
status: accepted
date: 2026-11-29
supersedes:
covers: [scripts/ship-staging.mjs, scripts/ci/promote-staging.sh, scripts/ci/verify-push.sh]
---

## Context

The full local `npm run verify:push` takes 22-28 minutes, mostly test lanes,
while the sharded `ci.yml` (18 shards) grades the same change in 11-13 minutes.
The local run was dead time for the author and loaded the shared machine.

## Decision

Authors push to `staging/<name>` (one branch per change, so a red change blocks
no other). `ci.yml` runs on those branches exactly as on main, with the affected
base at the merge-base with `origin/main`. A final `promote` job, only after
every shard is green, checks that `origin/main` is an ancestor of the tested
sha and pushes that exact sha to main (fast-forward, never forced, never
rebased), then deletes the branch. If main moved it fails with "rebase on
origin/main and push again". Locally, `npm run verify:stage` runs only the
fail-fast stages (changelog, guards, build, tsgo, footprint, scripts, canary)
and prints `verify:stage GREEN|RED`; `npm run ship` rebases, gates on that
line, pushes the staging branch and watches the run. Full `verify:push` stays
the rule when CI is unavailable.

## Consequences

A push with `GITHUB_TOKEN` does not start a run on main: the sha was already
tested, and the nightly full run stays the safety net. That token cannot push
`.github/workflows/**`, so such a change is refused by `promote` and pushed to
main by hand. Main has no branch protection or ruleset (checked 2026-11-29);
adding one would block `promote` unless the Actions app may bypass it.

## Enforcement

`scripts/__tests__/ship-staging.spec.ts` runs `promote-staging.sh` against a
real bare remote (fast-forward, main moved, workflow files).
