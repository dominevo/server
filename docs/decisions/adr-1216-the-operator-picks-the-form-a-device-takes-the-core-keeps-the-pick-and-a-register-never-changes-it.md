---
id: D1216
title: The operator picks the form a device takes; the core keeps the pick and a register never changes it
status: accepted
date: 2026-12-22
supersedes:
applies-to:
  - packages/types/src/device/device-forms.ts
  - packages/system/src/builtins/device-manager/device-forms.ts
  - packages/system/src/builtins/device-manager/adoption-forms.ts
  - packages/system/src/kernel/moleculer/device-cap-proxy.ts
---

## Context

D1204 lets a provider fold a container into the one child it wraps, by the provider's own rule.
A board with one relay is a switch, a board with one shutter is a cover, and the rule decides.
The rule is sometimes wrong for the person who owns the board (a relay that drives a light, a
board kept as a container on purpose), and the only remedy was a code change in the provider.
Letting the provider re-decide on every register cannot hold an operator's pick: the next
register would overwrite it.

## Decision

A provider LISTS the forms its device can take (`getContainerForms`, sent with every register
as `forms`) and says which one its own rule resolves to (`automatic`, from `getContainerFold`).
A form is `{ key, type, label }`; `key` is an accessory `childKey`, or `container`, which the
core adds and a provider never lists. The operator's pick is the CHOICE: a core-owned column
(`formChoice`) that no register touches, like the list itself (`formOptions`). The provider sends
its OWN rule as `fold` next to the list, and the core resolves what is stored from its own
choice under the device lock at the register (`foldForChoice`): no choice is the provider's rule
exactly as before, `container` folds nothing, a key folds that form, and a key the provider no
longer lists folds nothing and warns once, never another key. A register built before a pick
therefore cannot beat it, and the provider never reads the choice (a failed read cannot withdraw
anything). The apply checks the stored fold against the choice again before it re-points and at
the stamp that commits it, and a pick is read, checked and written in one lock section.

Changing a device's form (`deviceManager.setDeviceForm`, reached by the `resync` cap's optional
`getForms` / `setForm`) is judged by the dry run the automatic fold already uses and applied by
the same pass: no second apply path. A refused form stores nothing and its refusals are returned,
not thrown. An applied fold is not changed here (moving it back is planning#1462); the apply
records what it re-pointed on the fold record so that step can reverse it.

At adoption the pick travels in `perCandidate[id].form`, is checked against the candidate's own
`forms` BEFORE anything is adopted, and is handed by the provider to `allocateDeviceId`, so it is
on the row at the first register and the child is never built.

## Consequences

A provider that lists no forms behaves exactly as before. The forms list is kept on the hub, so
the question "which forms" is answered while the provider is away. The container form is the
core's constant; a provider that lists the key `container` has it ignored.

## Enforcement

Specs: `device-form-choice-register`, `device-forms-register`, `device-form-set`, `adoption-forms`
(each fails when its piece is removed).
