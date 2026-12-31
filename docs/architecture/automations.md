---
title: Automations — conditions and stored code
last-verified: 2026-12-31
applies-to:
  - packages/types/src/automation/condition-eval.ts
  - packages/types/src/automation/step-condition.ts
  - packages/types/src/automation/codegen.ts
  - packages/types/src/automation/run/**
  - packages/system/src/builtins/core-blocks/compile-block.ts
  - packages/system/src/builtins/core-blocks/block-supervisor.ts
  - packages/system/src/builtins/core-blocks/block-launch-queue.ts
  - packages/system/src/builtins/core-blocks/automation-host-converger.ts
  - packages/system/src/builtins/core-blocks/automation-placement.ts
  - packages/system/src/builtins/automation-host/**
---

# Automations

A visual automation is a recipe: one `when` tree (D980) and a list of steps. Saving it
generates TypeScript (`codegen.ts`), which is stored in the block with its recipe. Where it
runs is said under "Where a block runs".

## Where a block runs

([D1339](../decisions/adr-1339-a-recipe-without-a-code-step-is-run-by-one-shared-automation-host.md))

| Block | Runs in |
| --- | --- |
| a link, or an automation made in the app, unchanged by hand, with no "Run code" step | the `automation-host` runner, shared by all of them: the stored recipe is interpreted, nothing is compiled |
| a script, a block edited by hand, an automation with a "Run code" step | a process of its own, `core-block-<id>` |
| a composition | the composer |

`core-blocks` sends the host the whole set (`automationHost.applyBlocks`, answered to it alone) on
every converge, links first, on a chain of its own. The host keeps the runtime of a block whose
`updatedAt` did not change, stops the ones that left the set, and logs what one of them throws
without stopping it. Either way the block calls, logs and reports as `core-block-<id>`. No block
ever has both at once: its process is stopped before the host takes it, and it is not launched while
the host may run it. Blocks change plane 8 at a time, what acts on a lock or an alarm first.

A hosted block reads `running` only once the host answered for it. The hub asks the host every 10 s
(5 s limit); after four misses it restarts the process and raises an alert, which ends after 10
minutes without a miss. After three restarts in 60 minutes, or a failed restart that leaves no
process, every automation gets a process of its own for 30 minutes. A block that cannot start
5 times in 10 minutes is left stopped, with an alert, until it is saved or restarted.

The cluster setting "Run links and automations in one process" (`core-blocks`, on by default) is
the way back, and works whether or not the host answers.

## Where the behaviour is

The generated text says what the automation is, not how one behaves
([D1305](../decisions/adr-1305-an-automation-made-in-the-app-has-one-implementation-that-takes-its-recipe-as-data.md)):

```ts
const AUTOMATION_RECIPE = { … } as const
export default function block(ctx: AddonContext) {
  // only with a "Run code" step: const codeSteps = { 'actions.1': ({ vars, … }) => … }
  return runAutomation(automationHostOf(ctx), AUTOMATION_RECIPE)
}
```

`runAutomation` (`automation/run/`) is the one implementation:

| File | Holds |
| --- | --- |
| `run-automation.ts` | from a trigger to a run: the run mode, the queue, the cooldown, the trace |
| `rule-tree.ts` | what the `when` tree reads, kept in memory, and the edge of a tree of states only |
| `triggers.ts` | each trigger: its subscription, its timer, its filter |
| `build-steps.ts`, `code-steps.ts` | the recipe's steps, for the step runner that actions use too |
| `device-commands.ts` | who a step acts on, the call, "Turn on" with its "Turn off" (a time is the hub's, an empty area is held here) |
| `run-ledger.ts` | what goes to the hub: the start of a run, the traces, the holds |
| `hub-reads.ts`, `pauses.ts`, `cron.ts`, `recipe-facts.ts` | what the others read, wait for and know of the recipe |
| `host.ts` | all it needs from its process: block id, hub client, bus, logger, clock, network |

It keeps nothing outside the call, and what it returns ends every timer and subscription. A change
of behaviour goes there, never in `codegen.ts`. A step has no timeout of its own: a call to the hub
ends after 60 s, unless the method declares its own time.

A "Run code" step has `ctx` and `vars`. When one seems to name a part of the engine that the blocks
of an earlier generator had in scope (`code-step-names.ts`), the editor and the form of a
template's automation warn and save all the same; a rewrite nobody watches, and a rename, leave an
older text as it is and say why (`codeStepsLostByRewrite`). In the log, `stepNumber` is the step as
the editor numbers it, and `step` counts from 0 like the trace. "Eject to code" (`ejectRecipeFromCode`) leaves the recipe in the code as
data and changes its declaration, which is what every reader looks for.

## How a condition is judged

`evaluateWhenTree` is the one evaluator of a `when` tree. It reads memory only: a
`ConditionMirror` filled at start, moved by `DeviceStateChanged` and read again every
15 s (D49). A read that fails keeps the previous value.

A condition is **true, false or not known**, and only true lets anything act. The rules,
the table of every place that judges a tree, and what counts as not known are in
[D1287](../decisions/adr-1287-a-condition-is-true-false-or-not-known-and-only-true-lets-anything-act.md).
In short:

- `not` over not known is not known;
- `all` is false when a child is false, else not known when one is;
- `any` is true when a child is true, else not known when one is;
- the evaluation goes on past an unread child, so the order of the rows never matters.

`ConditionEvaluation.result` is the one word for the whole tree: `true | false | unknown`. To
know which part was not read, look at the nodes: `outcome: 'unknown'`, with the reason. Never
test only `!pass` where false and not known lead to different actions.

"No value" is an answer: a device that says so shows that the condition does not hold now,
while a field that was not read shows nothing. "Is different from" is the exception: an empty
value does not show that it ended. Two fields tell the cases apart, and neither lets anything
act:

- `observedFalse`: the tree is seen not to hold. It hides a widget.
- `unknown`: nothing says whether the tree holds, so the edge of a states-only automation
  stays where it is. It is **not** `result === 'unknown'`: a device that answers "no value"
  sets the second, and the first only when the answer does not show that the tree ended
  ("is different from", or a NOT over "greater than"). Stored automations read this field, so its meaning
  is a contract with sources that are not written again.

## A condition on a service value

The leaf `service-is` compares one value of a [service](services.md): `{ kind: 'service-is', ref,
operator, value, unit?, for? }`, where `ref` is what `services.read` takes. The tree names nothing
of a person: a value is read as the house, so an item of a person is refused at save.

- **Read.** `ServiceValueDirectory` keeps each answer until the `freshUntilMs` the service gave,
  at least 60 s and at most 10 minutes. `service.changed` asks again at once; the 15 s reconcile
  asks for what is due, so a dropped event only delays. Changes that come while a read is out share
  the one that follows it, and nobody waits for more than those two.
- **No event waits for a service (D49).** An automation holds every value its recipe names, those of
  its steps' conditions, `wait-until` and `repeat` included, and judges them from memory. A value
  that was not read yet is not known: its step is skipped, and the rest runs.
- **Schedulers** ask beside their queue (`scheduler-services.ts`), never on it, so a slow service
  holds back no scheduler that does not name it. After a start or an edit, a point or a hold that
  names a value nobody asked for yet waits for that first answer or its failure, for 10 seconds at
  most: then the value is not known, and the point leaves its usual trace. The later points of the
  same scheduler wait behind it, a hold does not. So the processed-until stamp never passes a point
  that waits and never goes back: a restart skips nothing and runs nothing twice, with one exception:
  a scheduler edited while a point of it waits, and a restart inside those 10 seconds, lose that
  point. Later a point is judged on what is held, its steps' conditions too.
- **An action** has no long-lived memory: a step of an action that names a value asks for it when it
  is reached.
- **Not known.** Every answer without a value is not known, whatever its reason, and the trace
  says which value and why. When the hub cannot be asked, the last answer stands for at most 10
  minutes past its time.
- **Saving.** Automations, actions and schedulers check their service conditions against
  `services.describe` and `listItems` (`service-checks.ts`). What is known to be wrong is refused
  by name. A service that cannot be asked now is saved with a log line, never read as absent.
- **On behalf of a person.** A run for somebody who is not an administrator does not read the
  house's services: its service conditions are not known.

## When stored automations take a change of the library

A compiled block **inlines** `@dominevo/types`. The build on disk carries a stamp: the
hash of its source, `BLOCK_COMPILER_REVISION` and the version of the types package. At
start the supervisor compares the stamp and recompiles a build that differs, so a stored
automation takes a change of the evaluator when its node starts on the new version.

- Do not count on the types version alone (it need not move with every build). A behaviour
  every stored automation must take bumps `BLOCK_COMPILER_REVISION`.
- The stored **source** is not generated again. A change in the text `codegen.ts` emits
  reaches an automation only when it is saved, or at the start for an untouched instance of a
  built-in template. So a rule every automation must take goes in the library, behind what the
  stored sources already ask. An automation saved before D1305 holds the glue of that day in its
  own text, and takes `runAutomation` when it is next saved: what that text imports stays exported. A spec runs a source of an older
  generator on the evaluator of today (`stored-block-before-d1287.txt`).
- When the compile fails, the last good build of the same source runs, with the old
  behaviour, and the block says so.

## In what order they start with the hub

The hub starts every block again after each of its own starts. Until its runtime listens, an
automation does nothing: a press in that time is lost and is never replayed. What follows is about
the blocks with a process of their own; the hosted ones wait only for the host and are not behind
this queue.

- **The links are launched first.** An untouched link is a block made from the built-in template
  `builtin:linked-trigger` whose code still carries the generator's fingerprint
  (`isUntouchedLink`). Links are compiled, written and forked `LINK_LAUNCH_LANES` (8) at a time.
  The lanes do not bound the children: each connects and starts to listen in its own time.
- **Then everything else**, one after another by name.
- **After the shipped templates.** A release may change a built-in template, and its instances are
  then regenerated at the start. The first pass waits for that, so a link is not started, stopped
  and started again. It waits `TEMPLATES_WAIT_MS` (20 s) at most: then it logs why and starts the
  blocks, and a link regenerated later is restarted.
- **An operator's save wins.** The regeneration goes through the same stamped write as every save
  (D1098): a block saved since it was read is left as saved, and the log says so.
- **Each turn reads the block again.** A block switched off or deleted while it waited, or while it
  compiled, is not started; one saved while it waited starts on the saved code. One saved while it
  is being started is restarted by the next pass.
- A launch that fails is logged and does not stop the queue. A hub that shuts down starts nothing
  more. Crashes and their limit stay with the process service (D6).
- The writes of one block's row run one after another (`CoreBlockStore`), so the status of a
  starting block cannot undo a save made in the same moment.

The log says how it went, with no value of any block:

| Line | Says |
| --- | --- |
| `core block runner spawned` | `link`, `restarted` (its code had changed), `compile` (`skipped`, `compiled` or `last-good-build`), `compileMs`, `writeMs`, `spawnMs`, `launchMs` |
| `core block started` | from the block itself, when it listens: `servingMs` since its process started |
| `core blocks start queue is empty` | once per start of the hub: `count`, `links`, `others`, `failed`, `dropped`, `firstMs`, `p50Ms`, `lastMs` (from the start of the queue to a process that was spawned, not to one that listens), `hubUptimeMs` |

`scripts/hub/link-start-times.ts` measures it on a dev hub with links that never fire, and removes
them. It prints the restart command and never restarts a hub.
