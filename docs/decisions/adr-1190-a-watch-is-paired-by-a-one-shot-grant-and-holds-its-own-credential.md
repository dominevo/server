---
id: D1190
title: A watch is paired by a one-shot grant and holds its own credential
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/watch/**
  - packages/system/src/builtins/personal-devices/personal-devices.addon.ts
  - server/backend/src/auth/device-credential.ts
  - packages/types/src/capabilities/personal-device-app.cap.ts
---

## Context

D1186 binds one token to one personal device and cuts it to the owner's scopes.
Its step 8 left a watch to ride the phone's token. A watch has its own
lifetime, battery and removal, and it must reach the hub when the phone is far
away; a token copied from the phone cannot be revoked without signing the phone
out, and a watch that is paired from a bare device id would let any holder of a
phone credential mint more devices.

## Decision

A watch is a personal device of kind `watch` with `pairedWith` set to the phone
it was paired through, and it holds its own device token (surface `watch`).
Pairing is a one-shot grant: a signed-in session (never a device credential)
asks `personalDeviceApp.createWatchPairing` for `dwp_` + 32 random bytes; the
phone must be the caller's own phone. At most three grants are live per user,
each lives five minutes and is consumed once. Only the grant's SHA-256 is kept,
in memory, so a restart drops pending grants; the grant is masked by the log
redactor. The watch redeems it on the public, auth-rate-limited route
`POST /addon/provider-personal-devices/watch/pair`. Every refusal is
`401 {reason:'invalid'}` (an unknown, spent or expired grant, a phone that is
gone or rebound, a replace target that is not the owner's watch, a malformed
body); an internal failure after a valid grant, such as a credential that could
not be minted, is `500 {reason:'failed'}`, so it is not mistaken for a refusal
and carries no oracle. A body the web framework cannot parse (bad JSON, wrong
content type) answers 400 or 415 before the handler runs. Replacing a watch
mints the new credential first and only then rebinds the old device, so a failed
mint leaves the old watch and its credential untouched; the mint supersedes the
old token, which ends after the rotation grace of D1186. The watch token grants device-tiles view and
create, webrtc-session create and intercom create, cut to the owner's scopes;
its live and media reach is the owner's through `liveViewOwner`, as for the
phone. Removing the watch, signing the owner out everywhere, a password change
or an admin `revokeSessions` revoke it. Removing the phone cancels the phone's
pending grants and leaves an already paired watch alone.

## Consequences

The watch keeps working with the phone off. A grant is lost on a hub restart
(the operator pairs again). The watch never receives push in v1.

## Enforcement

`watch-pairing-store.spec.ts`, `watch-pairing-service.spec.ts`,
`watch-routes.spec.ts`, `removal-hook.spec.ts` and `device-credential.spec.ts`
fail when a grant is reusable, outlives five minutes, is accepted from a device
credential, or a watch token is cut wider than its owner.
