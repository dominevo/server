---
title: Automations — conditions and stored code
last-verified: 2026-12-27
applies-to:
  - packages/types/src/automation/condition-eval.ts
  - packages/types/src/automation/step-condition.ts
  - packages/types/src/automation/codegen.ts
  - packages/system/src/builtins/core-blocks/compile-block.ts
  - packages/system/src/builtins/core-blocks/block-supervisor.ts
---

# Automations

A visual automation is a recipe: one `when` tree (D980) and a list of steps. Saving it
generates TypeScript (`codegen.ts`), which is stored in the block and compiled into a
bundle that runs as its own addon.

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

## When stored automations take a change of the library

A compiled block **inlines** `@dominevo/types`. The build on disk carries a stamp: the
hash of its source, `BLOCK_COMPILER_REVISION` and the version of the types package. At
start the supervisor compares the stamp and recompiles a build that differs, so a stored
automation takes a change of the evaluator when its node starts on the new version.

- Do not count on the types version alone (it need not move with every build). A behaviour
  every stored automation must take bumps `BLOCK_COMPILER_REVISION`.
- The stored **source** is not generated again. A change in the text `codegen.ts` emits
  reaches an automation only when it is saved. So a rule every automation must take goes in
  the library, behind what the stored sources already ask. A spec runs a source of an older
  generator on the evaluator of today (`stored-block-before-d1287.txt`).
- When the compile fails, the last good build of the same source runs, with the old
  behaviour, and the block says so.
