---
id: D1225
title: A notification live view may play as low-latency HLS from one shared remux, with the WebRTC embed as the fallback
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/types/src/live-hls/live-hls-protocol.ts
  - packages/addon-pipeline/src/stream-broker/live-hls/**
  - packages/addon-post-analysis/src/notification-center/live-exchange-plane.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/stream-broker-manager.ts
---

## Context

A notification's "watch live" opened the WebRTC embed. Its first frame waits for ICE to complete
(about six seconds in the field), and a phone's notification extension has to host a web view to
show it. The broker already holds a camera's stream and a pre-buffer, so a segmented transport the
platform player speaks natively can start at the newest buffered keyframe without a handshake.

Tried and rejected as the shape: a replacement of WebRTC (the embed stays the path for talk-back and
for every client that does not speak HLS), a per-viewer remux (one ffmpeg per phone would burn the
node's budget), and answering `remote` for a camera held by another node as the watch plane does
(a notification does not know which node holds the camera).

## Decision

LL-HLS is a PARALLEL live transport, chosen per rule (`liveTransport: webrtc | hls`, absent is
webrtc; `liveProfile`, absent is `low`, the stream the embed's `q=auto` resolves to on a phone).

- One remux per camera and stream, shared by every viewer: ffmpeg copies the video (G.711 and Opus
  audio becomes AAC in-band) and cuts fMP4 parts of about 250 ms through the egress manager
  (`cut: 'part'`, the `live-hls` restream intent). It starts on the first session, lives in a RAM
  ring (three segments, 24 MB) and stops ten seconds after the last session ends. A source that
  would need a video encode is refused by name, never transcoded. Every remux counts toward the
  node's existing live ffmpeg budget.
- Two planes of the stream-broker. `live-hls` is gated like the watch live-image plane
  (`deviceGate: 'live-media'`, `Authorization: Bearer`): `POST /<id>/session`, `PATCH ?sid=` keeps it
  alive (15 s), `DELETE` closes it. `live-hls-media` is public and its credential is a 192-bit token
  in the path, minted by the session, dead with it, and never extended by a media fetch. The
  playlist is `EXT-X-VERSION:9` with `CAN-BLOCK-RELOAD` and `PRELOAD-HINT`; a body that the peer does
  not drain is cut (D447).
- The session plane admits the notification's live-view token. That token is a `grid-view`
  share-view grant over ONE camera (D1186), and a plane refuses a share principal unless it names
  the kind in `share`; `LIVE_HLS_SESSION_PLANE` therefore carries `share: ['grid-view']`. The
  per-request device gate still asks `webrtcSession.createSession` of the grant, so any other camera
  is the same 404 as an unknown one; an expired token, and a subject that is disabled or narrowed off
  the camera, are 401. The token is stateless (600 s) and holds no rule: a session lasts as long as
  its `PATCH` calls are authorised, so at most the token's ten minutes, and a rule change does not
  reach a session already open.
- A camera held by another node is never answered `remote`. The hub asks the owning node for a
  relay (`stream-broker.offerHlsRelay`, pinned); that node admits the camera itself, remuxes
  locally and offers the units as a node stream (D1172); the hub mirrors them into its own ring.
- The exchange (`live/<dlv>`) keeps its payload and adds `liveTransport` and, for `hls`,
  `hls: {sessionPath, profile}`. `embedUrl` is ALWAYS present: a refused or failed HLS session falls
  back to the WebRTC embed and the reason goes into the client's live-view timeline, with no message
  to the user.

## Consequences

The hub listener is HTTP/1.1, so a player that insists on HTTP/2 for low-latency HLS may fall back
to ordinary segment latency; the gain is measured, not promised. A viewer of an agent-owned camera
costs one compressed fMP4 relay across the mesh, never frames (D9, D18). `LIVE_HLS_SESSION_PLANE` is
the one description of the session plane, read by the broker and by the hub gate spec, so the gate
cannot drift from what is served. A share-link token of kind `grid-view` now also opens an HLS
session, for the cameras it already lets a person watch over WebRTC.

## Enforcement

`server/backend/src/auth/__tests__/live-hls-token-gate.spec.ts` runs the real signer, the real
verifier and the real gate against `LIVE_HLS_SESSION_PLANE` (own camera, other camera, expired,
subject lost the camera). `packages/addon-pipeline/src/stream-broker/__tests__/live-hls-relay-wiring.spec.ts`
and `live-hls/__tests__/serve-live-hls.spec.ts` pin the manager wiring of `offerHlsRelay`,
`offerHlsRelayAt` and the remote-owner routing. The ring, playlist, session and relay logic have
their own specs under `live-hls/__tests__/`.
