---
id: D1339
title: A recipe without a "Run code" step is run by one shared automation host
status: accepted
date: 2026-12-31
applies-to:
  - packages/system/src/builtins/automation-host/**
  - packages/system/src/builtins/core-blocks/automation-host-converger.ts
  - packages/system/src/builtins/core-blocks/automation-host-watch.ts
  - packages/system/src/builtins/core-blocks/automation-moves.ts
  - packages/system/src/builtins/core-blocks/automation-placement.ts
  - packages/system/src/builtins/core-blocks/shared-host-setting.ts
  - packages/system/src/kernel/transport/acting-addon.ts
  - packages/system/src/kernel/transport/acting-grants.ts
---

## Context

Every link and every automation made in the app had a process of its own. On a hub with many of
them that is the largest share of memory of a feature that does almost nothing per block, and after
a restart each one is dead until its process has been compiled, forked and connected. D1305 made
their behaviour one function that takes a recipe as data, so one process can run many.

## Decision

**An automation made in the app, unchanged by hand and without a "Run code" step, is interpreted by
the `automation-host` builtin, one isolated hub-only runner fed the whole set by `core-blocks`, as
the composer is (D659). A script, a block edited by hand and an automation with a code step keep a
process each.**

- **Placement reads declared facts only** (`automation-placement.ts`): the recipe literal the code
  carries, the stored `generatedHash` (or the template's own fingerprint), the step kinds, one
  cluster setting and the runner state of the host.
- **Never two runtimes of one block.** A block is not sent to the host while its own process is up
  or being launched, and not launched while the host may run it, which includes an apply whose
  answer was lost. A supervisor that has just started asks the host first.
- **What one automation throws is its own.** Every way back into a runtime (a subscription, a
  timer, a promise it started, attributed through the async context) goes through its guard: the
  error is logged with the block's id and the block goes on, queue, waits and subscriptions intact.
  The same error of one block is written once per 5 minutes, with how often it repeated.
  A runtime is torn down only when it cannot start; 5 such failures in 10 minutes leave it stopped
  until it is saved or restarted, with the alert a crash-looping process raises (D877).
- **Only `core-blocks` feeds the host.** The capability is door-only, has no HTTP route and
  answers the caller stamp of `core-blocks` alone. The runner id `automation-host` is reserved: a manifest that asks for it
  is not loaded.
- **A block keeps its identity.** The host calls and logs as `core-block-<id>`, so the run ledger,
  the log pane, "run now", cap usage and the actor of a device command are unchanged. The hub
  accepts that claim from the runner `automation-host` only, and only for a block it gave that
  runner and that the runner still runs.
- **Its own chain.** The set is applied apart from the launch queue, links first, so links serve
  before the scripts have been launched.
- **`running` means the host answered for it.** A host that is down, silent or not yet fed reads
  `starting` with the reason, and "run now" refuses with the same reason.
- **The hub asks the host whether it answers**, every 10 s with a 5 s limit. Four misses (a stall
  of at least 35 s; a 20 s one costs at most three) restart its process and tell the operator. A
  process that has not answered yet has 60 s first. Three restarts in 60 minutes, or a restart that
  fails and leaves no process, leave the host out for 30: every automation gets a process. A host
  the supervisor marked `failed` or `refused` (D6) is left out the same way.
- **Answering is not enough.** An apply that is refused, or not taken within 15 s, is asked again at
  each answer; four answers that each found a new failed apply restart the host, with the same
  alert and the same fallback. An apply that lands ends the count.
- **A person's "restart" of one automation never restarts the host.** On a host that does not take
  it the answer is "busy", the others keep running, and the next apply carries the request again.
- **One episode is one alert**, said again only when the host is left out. It ends after 10 minutes
  of answers without a miss or a failed apply, counted only while the automations are on the host:
  the time it was left out does not count. The alert and the notification say what happened in their own words.
- **Switching a block off or deleting it ends its open alert**, also one raised before the hub
  restarted.
- **The way back is one setting** (`sharedAutomationHost`, on by default, on `core-blocks`): off,
  every automation gets its own process. It does not depend on the host answering: a silent host is
  ended first, then the processes are started. Nothing stored changes. The setting is read once per
  launch plan and takes effect with it.
- **Moves go 8 at a time**, what acts on a lock or an alarm first, then the links: only the batch in
  hand is without a runtime.

It amends decision 4 of `docs/design/2026-08-08-automation-scripts-custom-devices.md` and the
one-process-per-block rule, which now holds for hand-written blocks. D5 is untouched: data is
applied, code is not reloaded.

## Consequences

- An error in `runAutomation` or in the host reaches every hosted automation at once.
- One heap for all of them: memory is accounted to the host, not to an automation.
- A blocked event loop in the host stops every hosted automation for up to 45 s, after which the
  process is restarted.
- A hosted automation is no entry in the process list or the topology.

## Enforcement

- `automation-runtimes.spec.ts`: containment, keep and replace, the failure limit, a stopped step.
- `automation-host-routing.spec.ts`: placement and every move, with both planes in one fake world
  that records any block with two runtimes.
- `automation-host-liveness.spec.ts`: a silent, slow or dead host, what a block may be said to be
  doing, alerts, and the length of a move.
- `automation-host-acting.spec.ts`, `child-call-refusal.spec.ts`, `door-only-capability.spec.ts`,
  `addon-loader-reserved-runner.spec.ts`: who may feed the host, claim to be a block, or share its
  runner.
