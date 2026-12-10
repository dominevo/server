---
id: D1148
title: Promote replays a tested sha on a main that moved only by bot commits on disjoint paths, without a retest
status: accepted
date: 2026-12-10
supersedes:
covers: [scripts/ci/promote-staging.sh, scripts/ship-viewer.mjs, scripts/ship-staging.mjs]
---

## Context

D1108 promotes by fast-forwarding main to the exact tested sha, so any commit
that lands on main during the 11-13 minute CI run discards a green run. Most of
those commits are not human: the viewer pin (`chore: viewer vX.Y.Z (...)`) and
the version bump of Publish Packages (`chore: publish packages ... [skip ci]`),
both pushed by `GitHub Actions <actions@github.com>`. Re-shipping for them costs
a full CI run each time and produced no information.

## Decision

D1108 is amended, not replaced. When main is not an ancestor of the tested sha,
`promote-staging.sh` still refuses, unless ALL of these hold: every commit in
`merge-base..main` has author e-mail `actions@github.com` AND a subject matching
one of the two bot shapes; no path touched by `merge-base..main` is touched by
`merge-base..<sha>`; and replaying the tested commits on main
(`git rebase --onto main merge-base`) has no conflict. Then main is
fast-forwarded to the replayed head WITHOUT a retest, and the log names every
absorbed bot commit. Any other commit, any shared path, any conflict refuses
exactly as before.

`scripts/ship-viewer.mjs --wait-staging` is run before a viewer release: it
waits (bounded at 45 minutes, then fails) while any `ci.yml` run on a
`staging/*` branch is not completed, so the pin rarely lands under a green run.

Several ready branches may ship together as a train: one branch that merges
each of them on top of origin/main. `ship-staging.mjs` does not rebase a branch
that already contains origin/main, so the train's merges are kept as resolved.
The absorb path above replays commits with a rebase; a train whose replay
conflicts is refused like any other conflict, and is merged with main and
shipped again.

## Why it is safe, and the limit

The bot commits only move version fields, the viewer submodule pointer, the
bundled viewer assets and changelog lines. With disjoint paths the tree the
tests graded and the tree promoted differ only in files the tests' subject did
not touch. The limit: a test that reads a bumped version or the viewer bundle
could in principle see a difference the retest would have caught; that is
accepted because those files are rewritten by the bot on every run anyway. A
new bot commit shape is not absorbed until added to the script.

## Consequences

The promoted sha is not a sha CI ran. The workflow-file refusal is judged on the
replayed head. The criterion is author plus subject: a human who commits with
the bot's e-mail and subject would be absorbed, which branch protection, not
this script, prevents.

## Enforcement

`scripts/__tests__/ship-staging.spec.ts`: bot-only commits absorbed, a human
commit refuses, a bot-looking subject from another author refuses, a shared path
refuses, the staging wait.
