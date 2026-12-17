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
  the credential afterwards. It is 192 random bits, bound to the sid, the camera and the
  transport the session was opened over (`x-forwarded-proto` as the hub forwards it), dies with
  the session (delete, idle expiry, supersede, shutdown) and is never written to a log line. An
  unknown or dead token is `404` with `X-Live-Refusal: session-gone`, `no-store`. Every fetch is
  the session's keepalive. A token's requests are bounded in a window (60 per 10 s, `429
  rate-limited`): the hub's media limiter is keyed by a credential and a public plane has none.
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
  A format change (rate, channels) restarts it. Every exit is logged with `tags: { deviceId }`;
  an encoder that dies ends that camera's audio (`503 source-unavailable`) and nothing else.

## Consequences

- The `live-audio` plane is the one public plane of the watch; its only reachable state is a
  token minted by an authorised session, and a leaked URL dies at the session's end (15 s
  without a fetch at the latest).
- The transport binding is as strong as the hub's forwarded header: a hub that does not forward
  it binds every token to the empty transport.
- A hub request line may record the path of an audio fetch (the token); the addon never does.

## Enforcement

`watch-audio.spec.ts` (the wire, token binding and death, keepalive, rate bound, no token in a
log, the shared encoder's reference count and linger, the encoder's exit lines) and
`adts-hls.spec.ts` (segment and playlist shape).
