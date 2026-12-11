---
id: D1166
title: A staged sha may be rebased onto a main that moved, without a retest, when the affected project sets are disjoint
status: accepted
date: 2026-12-11
supersedes:
covers: [scripts/ci/promote-staging.sh, scripts/ci/promote-decision.mjs, .github/workflows/ci.yml]
---

## Context

D1108 promotes by fast-forwarding main to the exact tested sha, and D1148
absorbed main moving by bot commits only. Any other commit that landed during
the ~13 minute run still threw the work away: on 2026-12-11, 12 of 18 red CI
runs were `promote: main moved` with every shard green, because a server and a
viewer session ship in parallel with no shared queue. The re-run costs another
~13 minutes and usually changes nothing, since the two changes touch unrelated
packages.

## Decision

When main is not the tested base's descendant chain, `promote` rebases the
staged commits onto main and pushes that sha, as a fast-forward, only if ALL
hold: (1) the nx-affected project set of the commits main gained and that of
the staged commits (both computed by `test-affected.sh --projects-only`, the
same way the shards are chosen) are disjoint; (2) no file on either side is a
root/global input: any `package.json`, `package-lock.json`, `tsconfig*`,
`nx.json`, `.github/**`, `scripts/ci/**`, `packages/types/src/generated/**`,
any `*.cap.ts`, any generated file, `docs/reference/**`, or any path outside
`packages/`, `server/` and `docs/`; (3) the rebase applies without conflict.
The push is never a force; when it loses a race the whole decision is made
again on the new main, at most 3 times, then the run fails. Every other case
fails as before with "main moved" plus the reason, and a success logs both
sets and every file that was checked. The bot-only path (D1148) runs first.

The promoted sha is a rebased sha whose combination no run tested, and its CI
does not re-run (D1108). That is accepted because the two sides affect no
common project, so neither can change what the other's tests exercise; the
nightly full run stays the safety net.

## Consequences

The promote job installs dependencies and builds the nx plugin, but only when
main moved. A change that moves generated files, capabilities or root config
still needs a rebase and a re-run: the rule is conservative on purpose. nx's
graph decides "disjoint", so an undeclared coupling (a runtime string contract
between two packages) is not seen; such a change should not rely on promote.

## Enforcement

`scripts/__tests__/promote-smart.spec.ts` (disjoint promotes, overlap, global
file and conflict refuse, a lost race decides again, three lost races fail),
run in a temp git repo with a stubbed affected command.
