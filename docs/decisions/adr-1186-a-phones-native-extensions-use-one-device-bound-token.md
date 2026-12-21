---
id: D1186
title: A phone's native extensions use one device-bound token from the credential-token service
status: accepted
date: 2026-12-16
supersedes: D1165, D1171
applies-to:
  - server/backend/src/auth/device-credential.ts
  - server/backend/src/auth/addon-route-auth.ts
  - packages/system/src/builtins/personal-devices/push/personal-push-service.ts
  - server/backend/src/auth/live-view-link.ts
  - server/backend/src/camera-controls/controls-version.ts
---

## Context

The phone's native extensions (notification service extension, widgets, later the Watch) run
outside the app and need to read from the hub (planning#1285). D895 fixed one bearer format:
a token from the credential-token service, carrying a scope set. A second format for the
extensions would have forked the verifier, the revocation path and the audit trail. Reusing
the person's session was refused: an extension must not hold a login.

## Decision

The credential is a credential-token with the `device-extension` scope, a `deviceBinding`
(the personal device id) on its row and a `supersededBy` link for rotation.

- **Scope set.** `device-extension` (no grant of its own; it opens only data-plane routes that
  declare `deviceExtension`, never an admin route) plus tRPC grants limited to
  `camera-controls` [view, create], `snapshot` [view] and `pipeline-analytics` [view],
  intersected with the owner's own scopes at mint time (an admin gets all three, a person
  only what the person holds). Never `'*'`.
- **Issued by the hub, asked by the addon.** `liveViewLink.mintDeviceToken` and
  `revokeDeviceTokens` accept only the caller stamp `provider-personal-devices`
  (`callerAddonId`); the owner must be an enabled user.
- **Lifetime and rotation.** 30 days. `registerPush` returns `extensionCredential
  { token, expiresAt }` on a first registration, a reinstall, or when under half the life is
  left; otherwise nothing (the phone keeps its token). A new token supersedes older live ones
  with a one-hour grace.
  The app can also send `extensionCredential: 'missing'` on `registerPush` (its app-group slot is
  empty, or the extension saw a 401 `expired` or `rotated`): the hub then always mints.
- **Revoke.** On `unregisterPush` and from the removal hook (`revokeForRemoval`), even when
  no push row is left.
- **Typed refusals.** A dead token is a 401 whose `reason` is `revoked | rotated | expired`;
  a device token on a route that does not declare `deviceExtension` is 401 `scope`. Past
  120 requests per minute per token it is a 429 with `retryAfterSeconds`.
- **Guarded controls.** The hub stamps `deviceBinding` on `CapCaller`; `camera-controls.run`
  refuses a lock, cover or siren (the entries marked `confirm`) from a device credential
  unless the call says `unlocked: true` (refusal `phone-locked`).
- **Bucket assets.** The asset plane declares `deviceExtension`: a device token reads
  images, an upload is refused 403.
- **Owner sign-out.** `logout` with `everywhere`, an admin's `revokeSessions` by user and the
  owner's `changeOwnPassword` also revoke the owner's live device tokens
  (`revokeDeviceTokensFor`, rows with a `deviceBinding`). An admin password reset runs in the
  system package, which has no handle on the token store: not wired yet.
- **Hub-owned header.** `x-dominevo-device-binding` is in the hub-owned set of the data plane:
  a client copy is dropped before the hub stamps the verified one.
- **Never logged.** The token is returned once and never written to a log line.

### Amendment (planning#1438, #1439): the credential asks, no second token is minted

The extension no longer exchanges its credential for a second, short-lived pass.

- **Controls.** `GET controls/<dlv>` answers with the credential itself: `{deviceId, items,
  listedAt, version}` (`Cache-Control: no-store`), the recipient's `cameraControls` list read
  hub-side (`cameraControls.listFor`). The `controls-view` pass and its share-view kind are gone;
  running a control stays `cameraControls.run` under the credential (a guarded one needs
  `unlocked: true`). `version` hashes the STATE-FREE list (`controlsVersionOf`, one function for
  the answer and the push, which carries `CONTROLS_GRANT:controls/<dlv>#<version>`).
- **Live.** `GET live/<dlv>` answers `{deviceId, talk, token, expiresAt, embedUrl, hubBase}`.
  `token` is a stateless live-view token (own kind and audience, an `exp`, signed with the hub's
  keychain signing key, no credential row, 600 s, one camera). The verifier re-reads the subject
  on each use. Its grant is the grid-view live perimeter for that camera, `talk` only where the
  camera has two-way audio and the user may talk, and the adaptive ladder
  (`webrtcSession.applyDownlinkProbe` limited to sessions that token opened,
  `networkQuality.reportClientStats`, both called by the embed player). Debug and counter methods
  are not granted.
- A `POST` on either path answers 405.

### Step 8, designed not built: the Watch child credential

The Watch gets the same mint with `deviceId` set to the watch's own personal device, asked
through the phone's credential, a `surface: watch` marker on the row, and revoked alone
without touching the phone's token. Nothing of it exists yet.

## Consequences

One verifier and one revocation story for every bearer. The extension scope is minted only
by the hub and refused by hand-minting (`scopesWithin`), an admin's included. Known gaps: a person owner does not
carry device-scoped reads beyond the intersected grants; bucket assets are not per-owner;
an admin password reset does not yet end the device token.
- **Accepted: no cut of an issued live token.** Revoking the device credential does not cut a
  live-view token already issued; it lasts at most 600 s and is stateless by design.
- **Accepted: the live token carries no `control`.** Controls go through `GET controls/<dlv>` and
  `cameraControls.run` under the device credential, never through the live token.
- **The ladder.** The live token opens `webrtcSession.applyDownlinkProbe` (session-bound) only.
  `networkQuality.reportClientStats` is refused: its input is a deviceId, and the hub keeps one
  sample per device, so a token holder would move every viewer's ladder of that camera.
- **Legacy rows.** Credential-token rows minted by the old controls exchange carry a retired
  `controls-view` grant. The records engine reads unvalidated, so they would break
  `auth.listTokens`; the hub deletes only those rows at boot (`retireControlsViewRows`, a
  structural check on the raw scopes, logged with the row id). Any other row that fails its schema
  is left in place and logged, so a schema regression never logs out a phone. No back-compat.

The notification extension's image fetch (`media/<deliveryId>/still`, one path-safe segment per id) is the first consumer of the extension scope in a payload: see `docs/architecture/notifications.md`, "The image of an app push" (planning#1401).

## Enforcement

Specs: `device-credential.spec.ts`, `device-credential-route-gate.spec.ts`, `authorize.spec.ts`
(device credential block), `camera-controls-provider.spec.ts` (phone-locked),
`cap-router-caller-injection.spec.ts`, `caller-headers.spec.ts`, `device-extension-mint.spec.ts`, `auth-router-sessions.spec.ts`, `personal-push-service.spec.ts`, `bucket-image.spec.ts`, `live-view-link.spec.ts` (stateless token: forged, expired, wrong camera, subject ended), `controls-version.spec.ts`, `controls-exchange.spec.ts`, `webrtc-live-view-session-scope.spec.ts`.
