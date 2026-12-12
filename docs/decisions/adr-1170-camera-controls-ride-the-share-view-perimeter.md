---
id: D1170
title: A notification's camera controls ride a control flag on the share-view perimeter, never the app session
status: accepted
date: 2026-12-12
supersedes:
applies-to:
  - packages/types/src/capabilities/camera-controls.cap.ts
  - server/backend/src/camera-controls/**
  - server/backend/src/auth/live-view-link.ts
  - server/backend/src/auth/scope-escalation.ts
  - packages/system/src/auth/share-view-access.ts
  - packages/addon-post-analysis/src/notification-center/action-plane.ts
---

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
gate, siren and alarm entries require a second tap (`confirm`).

`control` survives only for a subject who may command the grant's devices
(`canControlOn`, the device-command probe): `scopesWithin` refuses to mint it and
`intersectScopes` drops it at every verify.

## Consequences

A person with view-only access to a camera gets the live view but no control pass.
Arming and disarming through a quick control does not go through the notification
center's arm checks. A device hidden per viewer on a phone is a viewer preference,
not hub state, so the hub list is the server-resolved set. The `run` method is
`role: baseline` and the per-target subject check lives in the provider.

## Enforcement

`share-view-access.spec.ts` (control only on its own camera, no other method),
`scope-escalation-control.spec.ts`, `camera-controls-provider.spec.ts` (link
proofs, subject check, typed refusals, tags), `live-view-link.spec.ts` and
`action-plane-live.spec.ts` (the exchange JSON).
