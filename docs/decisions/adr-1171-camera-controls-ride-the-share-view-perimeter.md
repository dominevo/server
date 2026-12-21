---
id: D1171
title: A notification's camera controls ride a control flag on the share-view perimeter, never the app session
status: superseded
date: 2026-12-12
supersedes:
superseded-by: D1186
applies-to:
  - packages/types/src/capabilities/camera-controls.cap.ts
  - server/backend/src/camera-controls/**
  - server/backend/src/auth/live-view-link.ts
  - server/backend/src/auth/scope-escalation.ts
  - packages/system/src/auth/share-view-access.ts
  - packages/addon-post-analysis/src/notification-center/action-plane.ts
---

> **Superseded by [D1186](adr-1186-a-phones-native-extensions-use-one-device-bound-token.md) (planning#1438, #1439).** The one-shot exchange, the `shareToken` returned by `POST`, and the `controls-view` share kind are gone: the phone's device credential reads `GET live/<ref>` and `GET controls/<ref>` directly, and the live view token is stateless. Two accepted facts: revoking the device credential does not cut a live token already issued (at most 600 s), and the live token carries no `control` (controls go through `GET controls/<ref>` and `cameraControls.run` with the device credential). The Context below is kept as the record of what was tried.

## Context

The expanded view of an app notification can show the camera's live view, and the
operator wants it to also list and run what that camera links: its actions (D954)
and its linked devices (a light, a lock, a gate). The live view already reaches
the phone through a one-shot exchange grant that mints a ten-minute `share-view`
token (D1165). Running a device is a much stronger act than watching.

Two ways to give the notification extension that authority were weighed.
Sharing the app's own session with the extension would give a process that only
renders a push the whole of the person's reach: every camera, every method, for
the session's life, on a surface the person never opened. A leaked or logged
extension token would be a full session.

## Decision

Authority is a `control: boolean` on the `share-view` grant, mirroring `talk`.
A pass minted with it may call exactly two methods, `cameraControls.list` and
`cameraControls.run`, and only when the call's `deviceId` is one of the grant's
cameras (`checkShareViewAccess`); every other method stays refused. The live-view
exchange mints with `control: true` (TTLs unchanged: token 600 s, grant 30 min)
and now also answers `hubBase` and `deviceId` beside `embedUrl`, `shareToken`,
`expiresAt`, so the extension calls the hub for that camera and no other.

The cap `camera-controls` (`$hub`) re-proves everything the scope cannot:
a target is run only when THIS camera links it (an action through
`actions.listForCamera`, a device through `device-manager.getLinkedDevices`
minus hidden and disabled), and it runs as the token's SUBJECT, an action
through `actions.run` and a device only when the subject may run the vocabulary
method on that device. Refusals are typed (`not-linked`, `no-access`,
`unavailable`). A device entry carries one quick control derived from the device
vocabulary (D920/D983) and its state; an unreadable state is `unknown` and the
direction control is absent, never an invented off (D315, D393). Lock, cover or
gate and siren entries require a second tap (`confirm`).

An alarm panel is NOT a quick-control family. Arming and disarming go through the
alarm's own arm path (open-sensor guard, `alarm-arm-refused`, entry and exit
delays, state machine, `secureOnArm`, attribution); a vocabulary call straight to
the panel provider would skip all of it, so a linked alarm panel is neither listed
nor runnable from here.

Both `list` and `run` apply, to every linked device and before anything else about
it is shown or done, the ownership gate (planning#946, `isOwnedDeviceVisible`) and,
for a subject who is not an admin, `view` on that device. A device command is
observed and followed up through the same seams the hub tRPC mount uses (D1022,
D1062), with the subject as a `token` actor, so the audit trail and the state
refresh match a command from the admin UI. A failed read of the subject, of one
device or of the linked set is `unavailable` (never `no-access` or `not-linked`),
logged server-side with the camera's `deviceId`; what the phone is told is generic.

`control` survives only for a subject who may command the grant's devices
(`canControlOn`, the device-command probe): `scopesWithin` refuses to mint it and
`intersectScopes` drops it at every verify.

## Consequences

A person with view-only access to a camera gets the live view but no control pass.
Device rights are checked against the SUBJECT user's scopes, not the calling
token's: harmless for the share-view token, whose method set is fixed, but a narrower
API token that holds `cameraControls.run` would run with the user's rights, not its
own. A device hidden per viewer on a phone is a viewer preference,
not hub state, so the hub list is the server-resolved set. The `run` method is
`role: baseline` and the per-target subject check lives in the provider.

## Enforcement

`share-view-access.spec.ts` (control only on its own camera, no other method),
`scope-escalation-control.spec.ts`, `camera-controls-provider.spec.ts` (link
proofs, alarm excluded, ownership and view gates, subject check, observer, typed refusals, tags), `cap-router-caller-injection.spec.ts` (a share-view principal's `caller.userId` is the token subject), `live-view-link.spec.ts` and
`action-plane-live.spec.ts` (the exchange JSON).
