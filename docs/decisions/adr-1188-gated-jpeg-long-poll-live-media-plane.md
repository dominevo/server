---
id: D1188
title: A live picture for a watch is a gated JPEG long-poll, and every live-media plane runs the WebRTC check per request
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/jpeg-live/**
  - server/backend/src/auth/addon-route-auth.ts
  - server/backend/src/api/trpc/device-access.ts
  - packages/types/src/watch-live/**
---

## Context

The first watch picture was a PUBLIC stream-broker plane behind a five-minute signed link
(`getJpegLiveGrant`). The link was the authorisation, so a person who lost access to a camera kept
seeing it until the link expired, the check was not the one live view runs, a device credential
polling one frame per request was cut by the 120/min device limiter, and a camera whose source
lives on another node could only be served by pulling its video to the hub. A snapshot polled every
two seconds was rejected as a patch to be replaced later (planning#1282).

## Decision

A live picture for a watch is the `live` data plane of the stream-broker: `viewer` access,
`deviceExtension`, and `deviceGate: 'live-media'`. The hub answers `authorize(principal,
webrtcSession.createSession, { deviceId })` on EVERY request (`liveMediaAccessOf`), refusal and
unknown camera are the same 404, and a gated plane declared `public` fails at registration. The wire
is a session (`POST /<deviceId>/session`, `PATCH`, `DELETE`) plus `GET /<deviceId>/frame?sid&after`:
latest-frame-only, 204 keepalive, 410 for a gone session, integer-millisecond headers, `no-store`,
`Retry-After` on every 429 and 503, `wakeable` on a sleeping battery camera (woken only by
`intent: 'play'`). A camera whose source is on another node is cut there and relayed to the hub as
length-prefixed JPEGs over a node stream (D1172), the latest frame only; a frame the link has not
drained is skipped. The snapshot media plane takes the same gate. The public `jpeg` plane and
`getJpegLiveGrant` are removed.

## Consequences

A revoked session, grant or device binding ends a watch at its next poll. A token holding `snapshot`
but not `webrtc-session` loses its stills; `scripts/hub/tokens-losing-stills.ts` lists them
(read-only) before the gate ships. Gated planes have their own rate bucket, not the device
credential's. The old keychain value `jpegLiveLinkSecret` is orphaned and may be deleted.

## Enforcement

`server/backend/src/auth/__tests__/live-media-gate.spec.ts` (one case per caller kind, a mid-session
revoke), the facility and registry refusals of a gated public plane, and the watch handler and relay
specs under `stream-broker/jpeg-live/__tests__/`.

## A phone's push credential watches what its owner watches

The one token a phone's native extensions use (D1186) carries the `device-extension` scope and a few capability grants, none of them a live-view grant. The live-media gate asks the WebRTC question, so without a rule the notification stills of every phone would stop. The operator chose (2026-12-17) that these credentials get the live-view reach, limited to the cameras the user may already see. The reach is NOT stored on the credential: the verifier attaches the owner as it stands now (`Principal.liveViewOwner`), and `liveMediaAccessOf` asks `webrtcSession.createSession` of that owner exactly as the owner's own session would be asked. Credentials already minted pick it up with no re-pair, and narrowing or disabling the user narrows the credential at the next request.
