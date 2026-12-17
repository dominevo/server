---
id: D1199
title: A spec moved off the push path runs every night, and the CI install caches are keyed on what an install depends on
status: proposed
date: 2026-12-17
supersedes:
applies-to:
  - .github/workflows/ci.yml
  - scripts/ci/**
  - scripts/check-heavy-specs.ts
---

## Context

Per-push CI had grown from about 5 to 17 minutes (planning#319, 12 green runs of
2026-12-17 against the runs of 2026-12-15). Two causes, neither a code change in
a shard. (1) `package-lock.json` changes on every `chore: publish packages`
commit, only to bump a workspace package's own version; both install caches were
keyed on the file, so 18 of 21 jobs of a run ran `npm ci` (run 50054039243) where
none did on 2026-12-15 (run 49658792644), and the Nx cache restored by prefix
froze at the first save of a lockfile. A cache saved from a `staging/*` ref is
invisible to the others, so nothing healed it before the nightly. (2) A run was
21 jobs against a hosted cap of 20: the last queued 3-7 minutes, and nine shards
queued with it when a second run overlapped. Shard slices were also unequal
(slowest 700 s, fastest 370 s).

Taking slow specs off the push path was the second lever, and measuring it showed
how small it is: the 25 slowest spec files sum to about 270 s of test body spread
over 19 shards; the rest is module collection. The mechanism for it already
existed (`*.heavy.spec.*`, `*.cluster.spec.ts`) but ran only in Checks, which
nobody dispatches routinely, so "moved off push" meant "run by nobody".

## Decision

A spec that leaves the per-push lane is run every night. The `nightly-extras` job
of `ci.yml` runs `npm run test:cluster` and `npm run test:heavy` on the schedule
and on a manual dispatch, and `check-heavy-specs.ts` refuses a `ci.yml` whose
nightly job stops running either or loses its gate. The per-push set plus the
nightly set is every spec. A spec that guards a production incident stays on push
unless its cost is extreme.

The install caches are keyed on `scripts/ci/lock-hash.mjs`, a hash of the lockfile
without the `version` of workspace members; the Nx cache is written by the nightly
under its run id and restored by prefix, so it is refreshed daily. A run is at most
20 jobs (`guards` folded into `typecheck`), with slice counts sized from measured
vitest durations.

## Consequences

A nightly can now go red for a heavy or cluster spec that passes alone and fails
on a hosted runner; that opens the tracking issue and is the point. The check
names `tests (guards)`, `tests (post-analysis-3)`, `tests (server-3)` are gone and
`tests (admin-ui-4)`, `tests (system-3)` exist. After a real dependency change the
first staging runs are cold until the nightly warms `main`'s cache.

## Enforcement

`scripts/__tests__/ci-shards-parity.spec.ts` (job count at most 20, guards inside
`typecheck`, matrix equals the shard table), `scripts/__tests__/ci-lock-hash.spec.ts`
(a workspace version bump keeps the key, a dependency change moves it),
`scripts/check-heavy-specs.ts` and its spec (the nightly job runs both lanes).
