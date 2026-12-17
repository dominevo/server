---
id: D1192
title: A watch listens through an HLS audio playlist whose token dies with its session
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/watch-audio/**
  - packages/addon-pipeline/src/stream-broker/jpeg-live/serve-watch-live.ts
  - packages/addon-pipeline/src/stream-broker/jpeg-live/watch-live-handler.ts
  - packages/types/src/watch-live/watch-live-protocol.ts
---

## Context

A watch plays a camera's sound with AVPlayer (operator decision E6, planning#1282). AVPlayer
fetches a URL and cannot send an `Authorization` header, so the `live` plane (viewer tier, the
hub's live-media gate on every request, Bearer credential) cannot carry it.

## Decision

- The session response of the `live` plane gains `audio: { url }`, only when the camera has an
  audio track served from this node. A camera whose frames are relayed from another node (an
  agent) offers none, with one debug line tagged `deviceId`: audio there is a later step (E7).
- The URL is on a second, `public`-tier plane `live-audio`:
  `/addon/<broker>/live-audio/<deviceId>/<token>/index.m3u8`, segments `seg-<seq>.aac` beside it.
  The hub's gate ran when the session opened (the only place a token is minted); the token is
  the credential afterwards. It is 192 random bits, bound to the sid and the camera, dies with
  the session (delete, idle expiry, supersede, shutdown) and is never written to a log line. An
  unknown or dead token is `404` with `X-Live-Refusal: session-gone`, `no-store`.
- **An audio fetch never extends the session.** The plane is public, so nothing on it re-checks
  the credential; only the GATED requests do (the hub re-authorises every one). A listening
  client must keep the frame long-poll `GET /addon/<broker>/live/<deviceId>/frame?sid=` running,
  or send `PATCH .../session?sid=` with `{}` at least every `keepaliveMs`. A watch whose access
  is revoked stops getting those, the session idles out after the keepalive window (15 s) and the
  token dies with it: that window is the residual. There is no separate absolute cap on a
  token: it would cut a long, healthy listen and add nothing the keepalive does not already
  bound.
- Per-client limit on FAILURES: the hub charges a `public` data plane's per-client, per-plane
  bucket only when the plane answers 401/403/404/410 (no valid token, a dead one), 60 a minute;
  a spent bucket is refused up front with `429 rate-limited`. Successes, 429s and 5xx are never
  charged, so the public planes that legitimately burst (webhooks, push actions, icons) are
  untouched, and valid-token traffic is bounded by the plane's own 60 requests per 10 s per
  token, answered before the session is read. The client address is the real one
  (`clientKeyFromRequest`): behind a relay the hub does not trust (`auth.trustedProxies` unset)
  every remote user shares one address, so a relay must be listed there.
- Format: packed audio, ADTS AAC-LC, 16 kHz mono, 32 kbps, ~1 s segments, each opening with the
  ID3 `com.apple.streaming.transportStreamTimestamp` PRIV tag (90 kHz clock, monotonic across
  segments). Playlist: `VERSION:3`, `TARGETDURATION:1`, `INDEPENDENT-SEGMENTS`, 5-segment
  sliding window, monotonic `MEDIA-SEQUENCE`, no `ENDLIST`; playlist `no-store`, segments
  `max-age=5`. Packed audio is the classic audio-only live form Apple's players take without a
  container, and needs no muxer: the segmenter cuts the encoder's ADTS frames in TypeScript, so
  memory is the window and nothing else. fMP4 would need an init segment and a muxer for no
  gain at this size. Not verified on a physical watch yet.
- Source: the broker's decoded audio-chunk plane (`subscribeAudioChunks`, f32le) feeds ONE ffmpeg
  AAC encoder per camera, shared by every listening session, started on the first listener and
  stopped after a 10 s linger once the last one leaves. The binary is the node's pinned ffmpeg.
  A format change (rate, channels) restarts it. The encoder's stdin is capped (128 KB): chunks past
  it are dropped and counted, with one rate-limited line per camera, never queued. Every exit is logged with `tags: { deviceId }`;
  an encoder that dies (its exit line carries the tail of its stderr) ends that camera's audio (`503 source-unavailable`) and nothing else.

## Consequences

- The `live-audio` plane is the one public plane of the watch; its only reachable state is a
  token minted by an authorised session, and a leaked URL dies at the session's end (15 s
  without a gated request at the latest).
- A hub request line may record the path of an audio fetch (the token); the addon never does.

## Enforcement

`watch-audio.spec.ts` (the wire, token binding and death, keepalive, rate bound, no token in a
log, the shared encoder's reference count and linger, the encoder's exit lines) and
`adts-hls.spec.ts` (segment and playlist shape).
