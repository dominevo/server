---
title: Test lanes and heavy specs
last-verified: 2026-12-17
covers:
  - scripts/run-heavy-specs.ts
  - scripts/check-heavy-specs.ts
  - scripts/ci/lock-hash.mjs
  - scripts/ci/test-affected.sh
---

# Test lanes and heavy specs

Three lanes run tests, and a spec belongs to exactly one of them:

| Lane | Runs | Collects |
| --- | --- | --- |
| Default | `npm run test`, `verify:push`, the per-push shards of `ci.yml` | every spec except the two below |
| Cluster | `npm run test:cluster`, the `nightly-extras` job of `ci.yml` (nightly and manual), Checks `e2e` job | `*.cluster.spec.ts` (real multi-broker clusters) |
| Heavy | `npm run test:heavy`, the `nightly-extras` job of `ci.yml` (nightly and manual), Checks `e2e` job | `*.heavy.spec.*` |

A spec that leaves the per-push lane is never skipped: the nightly run executes
it (D1197).

## What qualifies as heavy

A spec whose only failure mode is **timing under machine load** (it passes
alone on an idle machine and times out when other suites share the CPU: a
fixed-count `flush`, a sleep bounded against a short TTL, a real-tree scan under
vitest's 10 s default), **or that costs seconds per push for a property a push
rarely moves** (real time spent on a scripted peer, a real `npm run build` and
`npm pack`). Heavy is not a place for a spec that is wrong or flaky for another
reason (fix those), and not for one that guards a production incident: a spec
named after an incident stays on push unless its cost is extreme. Its assertions
are never weakened to fit; it is only moved off the per-push gate.

Measure before moving: per-file seconds are in the vitest output of any CI run
(`✓ <file> (N tests) <ms>`), and most of a shard's time is module collection,
not test bodies, so moving one spec buys its own seconds and no more. First
moved on 2026-12-17 (planning#319): `publish-output.heavy.spec.ts` (19 s, real
build and pack) and `klf-gateway-teardown.heavy.spec.ts` (22 s of real waits).

## The convention

- Name it `<name>.heavy.spec.ts(x)` (rename with `git mv`, keeping history).
- Every default vitest config excludes `**/*.heavy.spec.*` unless
  `DOMINEVO_HEAVY_SPECS=1`. A project that owns a heavy spec carries that
  exclusion in its own `vitest.config.*`.
- `npm run test:heavy` (`scripts/run-heavy-specs.ts`) finds every heavy spec and
  runs each through the config of the project that owns it, with
  `DOMINEVO_HEAVY_SPECS=1`, so module resolution is the default lane's.
- The `nightly-extras` job of `ci.yml` runs `npm run test:cluster` and
  `npm run test:heavy` on the nightly schedule and on a manual dispatch of CI, on
  an idle runner; it never exists on a push. The Checks workflow runs both too
  (on-demand, the operator dispatches it). A red `nightly-extras` is a red
  nightly: the tracking issue opens.
- `scripts/check-heavy-specs.ts` fails if an owning config stops excluding
  heavy specs, if `checks.yml` stops running `test:heavy`, or if `nightly-extras`
  stops running either lane or loses its schedule / dispatch gate. A new heavy
  spec therefore cannot end up running nowhere: per-push set plus nightly set is
  every spec.

## How the per-push CI is cut

`ci.yml` runs 20 jobs (the hosted concurrency cap): 19 test shards plus
`typecheck`, which also carries the footprint and barrel guards, the repo-script
specs and the python pool. The slice counts and the light-addon groups are sized
from measured vitest durations (the tables in `scripts/ci/test-affected.sh`;
`scripts/__tests__/ci-shards-parity.spec.ts` pins the job count). The install
caches (`node_modules`, the Nx cache) are keyed on `scripts/ci/lock-hash.mjs`,
which ignores a publish's bump of a workspace package's own version: keyed on the
file they went cold on every one of the day's publish commits. A cache saved
from a `staging/*` ref is visible to that ref alone, so the nightly (on `main`)
is what warms them for everyone. The checkout is depth 1 and
`scripts/ci/changed-files.sh` deepens only as far as its base.
