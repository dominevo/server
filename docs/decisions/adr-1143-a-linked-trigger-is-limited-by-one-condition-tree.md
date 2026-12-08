---
id: D1143
title: A linked trigger is limited by one condition tree, not by two fixed gates
status: accepted
date: 2026-12-08
supersedes:
applies-to:
  - packages/types/src/template/linked-trigger.ts
  - packages/types/src/template/builtin-automation-templates.ts
  - packages/system/src/builtins/core-blocks/automation-template-instances.ts
---

## Context

A Customize trigger (`builtin:linked-trigger`, D1086) could be limited by two
things only: a time window (`active`) and one device state (`activeWhen`), each
a template input folded into the automation `when` by its own `gate` binding.
Anything else an operator can say in an automation condition (an "any of", a
"not", an expression, several device states) had no place, and each new kind
would have meant a third and fourth fixed input.

## Decision

`LinkedTriggerParams.condition` is one optional condition tree: the automation
`when` grammar (`all` / `any` / `not` and every state leaf) with event leaves
and `triggered-by` refused (`AutomationConditionSchema`, the same schema, no
second shape). Absent means always active. The template has one `condition`
input and one `gate` binding that folds it in as `all[condition, sources]`; the
engine is untouched. `activeWindow` and `activeWhen` are retired: there is one
shape. A condition nests at most one level less than a whole `when`, because it
is wrapped beside the sources.

An idempotent migration converts stored instances: it runs in
`automationTemplateInstancesOver.reexpand`, which core-blocks calls on every
start for each built-in template, before the instance is re-expanded. `active`
becomes a `time-is` leaf, `activeWhen` a `device-is` leaf, both `all[...]`,
neither no condition. It logs the count (`migrated`) and each row with
`tags: { deviceId }`; a row whose legacy value does not parse is logged and left
untouched, and a hand-edited block is never regenerated.

## Consequences

The `time-window` and `device-state` template input kinds stay for operator
templates; only the built-in stops using them. The Customize dialog shows a
condition its two controls can say (a time window, a device state, or both) as
those controls, and any other tree read-only, until the shared condition editor
replaces it.

## Enforcement

`migrateLinkedTriggerValues` and the instance migration are pinned by specs on
each old shape (a marker field survives), idempotence, and a spec that fails
when the migration call is removed.
