---
id: D1305
title: An automation made in the app has one implementation, and it takes the recipe as data
status: accepted
date: 2026-12-28
applies-to:
  - packages/types/src/automation/run/**
  - packages/types/src/automation/codegen.ts
  - packages/system/src/builtins/core-blocks/compile-block.ts
---

## Context

The generator wrote about 1100 lines of glue into every automation: the subscription of each
trigger, the queue, the cooldown, the traces, the call of each step. Most of the behaviour was
already in the library, but the part that joins it was text in a template string. No type check
read it, a stored automation kept the glue of the day it was saved, and nothing could run a recipe
without compiling it.

The approved goal is one process for all the links and automations made in the app, where one that
breaks stops alone and saving one does not restart the others. That needs an implementation that
takes a recipe as data. Writing a second one beside the generated text would give two behaviours
that drift apart.

## Decision

**How an automation made in the app behaves is written once, in `runAutomation(host, recipe,
codeSteps)` (`packages/types/src/automation/run/`). The block the generator writes holds the
recipe, one function per "Run code" step, and that one call.**

- The function keeps nothing outside the call. The clock, the logger, the block id, the hub client,
  the event bus and the network come in with the host, so one process can run many. What it returns
  ends every timer and subscription it made.
- A run that its conditions or its cooldown refuse is over in the same turn, with no `await` before
  the refusal: a second trigger of that instant is judged, not dropped as an overlap.
- A "Run code" step is found by its path in the recipe. It is given `vars`, `scope`, `env` and
  `sleep`, and `ctx` from the block around it. The names that the old text happened to have in
  scope (the engine's own functions and state, and what it imported) are not part of that. A step
  that seems to use one gets a **warning in the editor** and in the form of an automation made from
  a template (its save, and its conversion to a free automation), with the step and the name
  (`run/code-step-names.ts`), and can be saved and ejected all the same: the reading is a guess
  that does not follow scopes, and a guess never locks anybody out. If the name is really missing,
  the step fails when it runs, and the log and the trace say which step and which name. The warning
  counts steps from 1, as the editor shows them. The log line has that number as `stepNumber`,
  beside `step`, which counts from 0 like the trace's path (`actions.1` is step 2). Handing the
  names over was the other way: it would have tied the engine's inner state to texts nobody can
  see. What rewrites a block with nobody watching (the pass at the hub's start, a template's
  re-expansion, a device's replacement or removal) leaves such a block on the text it has, which
  still runs, and says why; so does a rename. Until its step is corrected, such a block follows no
  replaced or removed device. A block that already has today's text is not held back: its step lost
  the names when it was saved (`codeStepsLostByRewrite`).
- "Eject to code" keeps the recipe in the block as plain data, under a declaration that no reader
  takes for an automation: the code uses it, so a block without it does not start.
- **No timeout per step.** Every call to the hub already ends: a process waits 60 s for an answer
  (`DEFAULT_UDS_REQUEST_TIMEOUT_MS`, `socket-channel.ts`) unless the method declares its own time,
  and a call to another node 60 s (`REMOTE_CALL_TIMEOUT_MS`, `cap-route-resolver.ts`). Probes and
  HTTP requests have their own limit in the recipe.
- A press that arrives while the hub is stopped stays lost. Nothing is replayed at the start.
- Hand-written scripts, and a generated block that was edited by hand, are not touched.

This is the first of two approved parts and changes no process: one block, one process, as before.
**The second part is approved and not built:** one host process that runs the recipes of all
eligible blocks through this same function, fed like the composer (D659). A block with a "Run code"
step, a script and a block edited by hand keep a process each. This record will say how it routes
them when it lands.

It amends decision 4 of `docs/design/2026-08-08-automation-scripts-custom-devices.md` ("it does not
get an engine"). Its reason stands: there is one store, one recipe and one implementation.

## Consequences

- `BLOCK_COMPILER_REVISION` is 3, so every block is compiled once more at the first start of the
  new version. Until its turn in the launch queue a block is not running, as at every start. If its
  compile is refused, the last good build of the same source runs and the block says so.
- The revision compiles the **stored** source again, it does not write it again. The new text
  reaches an untouched instance of a built-in template at the start (its regeneration), and any
  other automation when it is next saved. Until then that automation runs the glue it was saved
  with, on the library of today. So the library exports the old text imports must stay, and the
  second part must read the recipe of a block, never look for the call in its code.
- The agreed next step, with the second part: a pass at the start writes the new text into the
  blocks whose `generatedHash` is intact, never into one with a "Run code" step, and keeps the old
  source until the new one has compiled.
- A change of behaviour goes to `automation/run/`. From the next save on, an automation takes it by
  the compiler revision alone.
- An error in this function reaches every automation at once, where a wrong text reached only the
  ones saved since.

## Enforcement

- `generated-block.spec.ts` runs generated blocks end to end and passed unchanged over the move.
- `run-automation.spec.ts`: two automations in one process, nothing left after a stop, the refusal
  in the same turn, a code step that is missing. `automation-behaviour.spec.ts`: what a run asks of
  the hub, where the old specs read it in the text.
- `code-step-names.spec.ts`: what counts as a use of a lost name, and that the list is exact, read
  from a stored block of the previous generator that is kept as a fixture.
- `AutomationEditor.notices.spec.tsx`: the warning stands beside Save and stops nothing; a recipe
  that no code can be generated for says why there too. `lost-code-step-names.spec.ts`: the passes
  nobody watches leave such a block as it is and log the reason, and rewrite one that has today's
  text. `TemplateInstanceEditor.spec.tsx`: the same warning at the save and at the conversion.
- At the move, a harness played the previous text and the new one against the same scripted events
  and clock, and compared every call, log line and trace. It is deleted with the previous text.
- Nothing checks that behaviour is not written into `codegen.ts` again: review only.
