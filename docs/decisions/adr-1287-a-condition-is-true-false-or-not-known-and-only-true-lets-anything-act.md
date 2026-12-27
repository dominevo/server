---
id: D1287
title: A condition is true, false or not known, and only true lets anything act
status: accepted
date: 2026-12-26
applies-to:
  - packages/types/src/automation/condition-eval.ts
  - packages/types/src/automation/step-condition.ts
  - packages/types/src/automation/trace.ts
  - packages/system/src/builtins/core-blocks/scheduler/scheduler-timeline.ts
  - packages/system/src/builtins/core-blocks/compile-block.ts
---

## Context

A leaf whose value the mirror did not hold counted as false, with an `unknown`
flag beside it. A `not` turned that false into true: "motion, and the door is NOT
closed" ran while nobody could say anything about the door. The generated
automation did not read the flag, and neither did the scheduler. Step conditions
and dashboards did read it, so the same tree was judged differently per place.

The flag also said too much. It was set by any unread leaf the evaluation happened
to reach, so `any(unread, true)` was "not known" and `any(true, unread)` was true:
the order of the rows changed the answer.

## Decision

1. **A leaf is true, false or not known.** `not` over not known is not known.
   `all` is false when a child is false, else not known when one is. `any` is true
   when a child is true, else not known when one is. An unread child does not stop
   the evaluation of the ones after it, so the order of the rows never matters.
2. **Only true lets anything act.** `result` is the one word for the whole tree, and an unread
   leaf that decided nothing does not make it `unknown`. `pass` is "the tree is true".
3. **Not known is:** a value nothing holds; an empty (`null`) reading compared with a
   number or an on/off value (D393); an expression that reads an unread value or
   cannot be computed; an expected value whose unit was never converted; a `for`
   whose start was not seen, while the comparison is true; a time window without a
   site clock; "triggered by" where nobody says what started the run.
4. **Not known is not:** an empty CHOICE (no preset is set is an answer), or a `for`
   whose comparison is false now (it has not held, whatever its history).
5. **The trace says it.** A node has the outcome `unknown`, on the leaf and on every
   block above it, with the reason in words.
6. **"No value" is an answer; a value that was not read is not.** Both are not known, so
   neither lets anything act, a NOT over them included. But a device that answers an empty
   number or on/off value (and an expression that cannot be computed from inputs that were all
   read) says that the comparison does not hold NOW. That is `observedFalse`: false, or not
   known only because of such an answer. It goes through the blocks by the rules of point 1,
   with the empty comparison as false. "Different from" is the exception: an empty value is not
   that number, so nothing shows that the comparison ended, and it goes through the blocks as
   true (with a `for`, as not known). It starts nothing while the value is empty, and does not arm the edge again. A value is unread while the device's state does not
   hold the field or was never read; a read that fails keeps the last value (D49), so it does
   not make a value unread.
7. **The clock of a `for`.**
   - An empty reading ends the hold. When the comparison is true again, the clock starts from
     zero. For "different from" it stops the clock, like an unread value.
   - An unread value stops the clock where it is, from the first look that finds the value
     unread to the first look that reads it again. Read again and still true: the clock goes
     on from there, so 4 minutes of 10 before an outage leave 6 to wait after it, however long
     it lasted. Read again and not true, or moved by more than the tolerance of a "stable"
     hold: from zero. The leaf is not known meanwhile, also when its time was already
     complete; such a hold is complete again as soon as the same value is back.
   - A clock whose start nobody saw stops and goes on in the same way.
8. **Automations already stored take it at the next start.** A compiled block inlines
   the evaluator, and `BLOCK_COMPILER_REVISION` moved to 2, so every stored block is
   recompiled when its node starts on this version. Nobody saves anything again. The stored
   source is not written again either: it leaves the edge alone when the evaluation says
   `unknown`. So `unknown` means "nothing says whether the tree holds", and an empty reading
   that shows the tree does not hold leaves it unset. Every other reader uses `result`.

## Consequences

Every place that judges a `when` tree, and what not known does there:

| Place | Not known |
| --- | --- |
| Automation with a trigger | does not run; the run list says what was not known |
| Automation of states only | unread: neither seeds nor moves the edge, so true, unread, true is one fire. Empty: the edge is armed again, so film, no film, film is two; for "different from" it is not, so volume, no volume, volume is one |
| Step `if` / `else`, `choose` | neither side runs (D1026) |
| `while` / `until` | the loop ends and says so (D1041) |
| `wait-until` | keeps waiting; the timeout reports it (D1039) |
| Scheduler and profile "active when", point conditions | does not act; a hold is suspended and nothing is reversed |
| Dashboard visibility | unread: the widget is shown. Empty, and the tree does not hold without it: hidden; "different from" alone does not hide |

- A NOT over a field a device never reports is never true, so such an automation
  stops running. The run list names the field.
- "Different from" a number or an on/off value is no longer true for an empty one.
- A step's `else` no longer runs when a number is empty.
- A loop ends, and says so, when a number of its condition is empty. An `until` used to go on.
- Notification gates (`deviceState`, `deviceReading`, `scene`), the overlay gate and the
  automatic device lists have their own evaluators. They have no NOT and already refuse
  a value they cannot read; they are unchanged.

## Rejected alternatives

- **Keep the flag and read it in every caller.** The flag cannot tell "an unread leaf
  was met" from "the tree is not known", so `any(true, unread)` would stop firing.
- **A NOT that keeps passing on not known, as an option per rule.** Nobody chooses "run
  when the sensor is broken" on purpose, and a second rule is a second thing to explain.
- **An empty reading leaves the edge and the clock alone, like an unread one.** A player that
  says "no duration" between two films would fire for the first film only, and "above 20 for
  10 minutes" would count minutes in which the device said it had no value.
- **An unread value starts the clock again.** A short gap in a long hold would lose all of it,
  and the time that was observed is known.
- **Every `null` is not known.** For a choice, empty means "none is set"; treating it as
  not known would make "preset is not Sleep" never true.
- **Regenerate the stored source.** What it asks is right; only the library it inlines answers
  better.
- **A new line in the generated source for the empty reading.** Only an automation that is saved
  again would have it.
- **An empty reading ends "different from" too.** "Volume is not 0" would run again each time a
  player loses its volume for a moment, and a widget with that condition would go away.

**One exception:** the service gate of a notification rule stores what not known does (D1301).

## Enforcement

- `packages/types/src/automation/__tests__/three-valued.spec.ts`: the truth tables, what
  is and is not known, empty beside unread, the clock of a `for`, the trace, a run by hand.
- `packages/types/src/automation/__tests__/generated-block.spec.ts`: a generated
  automation with a NOT over an unread value; the edge of a tree of states and the clock of a
  `for`, each on a source stored before this decision and on one generated now.
- `packages/system/src/builtins/core-blocks/__tests__/scheduler-engine.spec.ts`,
  `packages/system/src/builtins/core-blocks/__tests__/block-supervisor.spec.ts` (the
  recompile) and
  `packages/system/src/builtins/local-auth/dashboards/__tests__/visibility-conditions.spec.ts`.
