---
id: D1327
title: A folded device goes back by creating its child again and returning only the recorded references
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/container-unfold.ts
  - packages/system/src/builtins/device-manager/container-move-back.ts
  - packages/system/src/builtins/device-manager/form-change.ts
  - packages/system/src/builtins/device-manager/change-retry.ts
  - packages/system/src/builtins/device-manager/form-stays.ts
  - packages/system/src/builtins/device-manager/fold-autopilot.ts
  - packages/types/src/device/repoint-selection.ts
  - packages/system/src/builtins/device-manager/container-fold-lost.ts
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
the fold journals what it moved before it moves it. An apply that folds or goes
back carries the stamp of the preview it confirms, and refuses when the state is not the one
previewed. One without a stamp is refused: the device may have changed since the caller read it.

The per-device settings of the integration are the exception to "only the recorded": all of them go
to the child, also those made while folded. Keeping each with the form it was made for would need a
second store keyed by form; the child IS that form, so its own store does it. The container reads
none of them.

A reference its owner refuses is tried again at spaced, persisted times for about a day, long enough
for an owner to restart or a bridge to come up, and never by the number of registers. What then
stays is written on the row (`formLeft`), shown, and tried again when the same form is picked. What
the confirmed preview named as staying holds nothing up: a hand-edited automation would otherwise
lock the form for a day over something the operator already accepted.

The settings of the integration are not something to accept. Left on the device they would silently
apply to the control it becomes next, so the next fold does not start while one of them is there,
however it was asked for. They are recorded by name, read from the store when their owner cannot
answer. The record never holds more than the device does: a recorded setting that is not on the
device any more is dropped at the next try, whether its child is gone or its integration cannot take
it back, so removing the setting frees the device and the refusal says so. When the names cannot be
read the record is kept: not known is not gone. A device held this way is judged again by an owner
that becomes ready, a boot or a pick, never by a register. Giving back a fold that was withdrawn follows the same spaced tries, and ends with them. It leaves
the device changeable, because picking that form again ends the wait: the wait is said on its own
(`waiting`), not as a reason the form cannot change. A
reference whose child is gone stays on the record with that reason.

An owner that cannot say what names the device holds the change up when it is one whose references a
fold strands, when the fold moved something of its, or when the fold kept no full record. Any other
is named in the preview (`unread`): one broken addon must not lock every device.

The role goes with the form. The fold records the role the device had itself beside the one it takes
from the child, and the way back restores it, so the role of one form is never left on the next. The
name and the room of the child stay on the record while it is folded, because the check that guards a
gate reads names, and the device's own may say nothing.

What a fold loses is named before it is confirmed (`lost`): a dashboard or an access grant that names the
child, its tags, its alias. No owner can move those today, and an access grant should not move without a
person: the device is more than the part it was given for. A device that takes its form by itself goes
without that list being read. The operator accepted this for boards with a single control, so ESPHome
does it too, as Homematic does; a board that is more than its control, or is called
after a way in, only offers its forms.

## Consequences

Every owner of references must honour `only`, or what it holds stays on the parent. An owner whose
dry run depends on what the target has must honour `targetWithout`, or its preview of a change from
one form to another describes the state before the way back. A way back
whose provider never creates the child again stays pending: it cannot be cancelled, because the
fold it left no longer exists. It says so while it waits. A device whose integration can never give
its settings back takes no other form than the one they were made for, until the operator removes
those settings from it. A device folded before the record existed keeps every reference.

Why a change is refused, or waits, is answered as a code with what it is about, never as a sentence:
the page says it in the reader's language and names an addon by its display name. The free words of
an addon stay, as a detail after the sentence. A stored reason this version cannot read becomes
`noted-before` and never costs the record it is in.

## Enforcement

`scripts/check-resync-bundlers.ts` names the addons that bundle the helper that carries the stamp.

Specs: `device-form-held` (settings of another form, a child that is gone, an unreadable owner, what a
wait says), `device-form-reasons` (stored reasons of another version), `device-form-freed` (what frees a device held by settings), `device-form-left` (the spaced tries, what is left, the preview), `device-form-back` (kills the hub at every effect of a fold, a way back and a change of
form), `device-form-identity` (the role and the name of the part, what is lost), `repoint-selection`, `device-repoint`, and one selection spec per owner.
