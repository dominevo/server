---
id: D1155
title: A button an operator authors on a notification is minted by the notification centre
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/device-command-buttons.ts
  - packages/types/src/automation/export-entities.ts
  - packages/types/src/capabilities/notification-rules.cap.ts
---

## Context

An automation or an Action can send a notification (the `notify` step), but
the notification could not carry a button. The notification centre already
has buttons that run something on a tap: single-use grants in its token
registry, a signed URL, a redemption plane that needs no session (D47), and a
`device-command` grant that freezes a device and a vocabulary action id (D983)
and resolves cap, method and arguments only at tap time. The operator asked
for the same on an automation's notification: "restart the VM" under "the
fault is still active".

Two shortcuts were on the table and both were refused. A second token plane
in the core-blocks builtin would have copied the registry, the signing key
handling and the redemption route, and a tap would have had two places to be
audited. Moving the mint into `@dominevo/types`, next to `sendToExportedTarget`,
is impossible without moving the registry too: the grant has to live in the
process that redeems it.

## Decision

The notification centre is the only place a notification button is minted.
It exposes the mint as one method of the `notification-rules` cap,
`mintDeviceCommandButtons({ targetId, buttons })`, which registers a
`device-command` grant per button exactly as its own buttons do and returns
ready `NotificationAction`s plus the buttons it dropped, each with a named
reason. `sendToExportedTarget`, the one send path the Action runtime and the
generated automation code share, calls it when the step has `buttons` and
attaches the result. A `notify` step stores `buttons: [{ label, deviceId,
actionId }]`, at most three.

## Consequences

- A button carries no value. An action with open arguments (a position, a
  temperature) is refused when the recipe is saved and again at mint time
  (`action-needs-values`).
- A button is an extra, never a condition: a mint that fails, a hub with no
  public address (`no-public-url`), a target that shows no buttons
  (`link-only-target`) or a node with no actuator costs the button and is
  logged per device; the notification is still sent, and the run trace names
  what was dropped.
- An authored button has no ownership gate. The operator chose the target and
  the command per button, as with a rule's run-action button; the built-in
  buttons keep their own gates.
- The grant lives 15 minutes and runs once, like every `device-command` grant.
  The grants are in memory: a restart of the notification centre voids the
  buttons already sent.
- The mint is `admin`: the runtime reaches it through `ctx.api`, and over the
  API only an administrator can call it.

## Enforcement

`authored-device-command-buttons.spec.ts` mints a button through the cap
method and redeems it through the real action plane (one actuation, the second
tap refused). `notify-buttons.spec.ts` pins the recipe refusals and that a
failed mint never stops the send. `actions-notify-wiring.spec.ts` pins that
the Action runtime forwards the step's buttons. No guard keeps a second mint
out: review only.
