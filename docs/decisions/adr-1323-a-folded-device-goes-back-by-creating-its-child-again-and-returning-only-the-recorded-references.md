---
id: D1323
title: A folded device goes back by creating its child again and returning only the recorded references
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/container-unfold.ts
  - packages/system/src/builtins/device-manager/container-move-back.ts
  - packages/system/src/builtins/device-manager/form-change.ts
  - packages/system/src/builtins/device-manager/form-stays.ts
  - packages/system/src/builtins/device-manager/fold-autopilot.ts
  - packages/types/src/device/repoint-selection.ts
---

## Context

D1204 folds a container into its child and D1216 lets the operator pick the form, but a fold was
final. Going back is not the fold run in reverse. The child was removed and an id is never used
again. The parent holds references of its own beside the ones the fold moved onto it. And the
fold's own record had a hole: a hub killed between the re-point and the stamp ran the re-point
again, found nothing left to move and stamped an empty list, so nothing could ever be returned.

Three other ways were weighed. Returning EVERYTHING that names the parent is simple and wrong: an
automation written for the folded device, or a group that always held the container, would jump to
the child. Reserving the child's id before it exists would let the preview name it, but makes the
core invent a row its provider never registered, which a kill leaves behind as a ghost. A separate
"undo" method beside `setDeviceForm` gives two apply paths and makes a change from one form to
another two operations, with a device the operator did not ask for in between.

## Decision

The way back is a change of form. `setDeviceForm` on a folded device goes back and then, if another
form was asked for, folds. The parent keeps its id and history; the provider creates the child
again, under a new id; only the references recorded by the fold as the child's own return to it,
through a re-point that names them (`only`). An owner says it honoured the list (`selected`); one
that does not is never asked to write. What cannot be proved to be the child's stays on the parent
and the preview says which and why.

The operation is journaled on the device row (`formChange`) in the same write that commits it, and
the fold journals what it moved before it moves it. An apply on a folded device carries the stamp
of the preview it confirms, and refuses when the state is not the one previewed.

The per-device settings of the integration are the exception to "only the recorded": all of them go
to the child, also those made while folded. Keeping each with the form it was made for would need a
second store keyed by form; the child IS that form, so its own store does it. The container reads
none of them.

A reference its owner refuses is tried again at spaced, persisted times for about a day, long enough
for an owner to restart or a bridge to come up, and never by the number of registers. What then
stays is written on the row (`formLeft`), shown, and tried again when the same form is picked. What
the confirmed preview named as staying holds nothing up: a hand-edited automation would otherwise
lock the form for a day over something the operator already accepted.

## Consequences

Every owner of references must honour `only`, or what it holds stays on the parent. An owner whose
dry run depends on what the target has must honour `targetWithout`, or its preview of a change from
one form to another describes the state before the way back. A way back
whose provider never creates the child again stays pending: it cannot be cancelled, because the
fold it left no longer exists. A device folded before the record existed keeps every reference.

## Enforcement

`scripts/check-resync-bundlers.ts` names the addons that bundle the helper that carries the stamp.

Specs: `device-form-left` (the spaced tries, what is left, the preview), `device-form-back` (kills the hub at every effect of a fold, a way back and a change of
form), `repoint-selection`, `device-repoint`, and one selection spec per owner.
