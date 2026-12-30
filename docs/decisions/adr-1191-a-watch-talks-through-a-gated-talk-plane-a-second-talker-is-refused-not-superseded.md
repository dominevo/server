---
id: D1191
title: A watch talks through a gated talk plane; a second talker is refused, not superseded
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/talk/**
  - packages/addon-pipeline/src/stream-broker/webrtc/talkback-bridge.ts
  - packages/types/src/watch-live/watch-talk-protocol.ts
  - server/backend/src/auth/addon-route-auth.ts
  - server/backend/src/api/trpc/device-access.ts
---

## Context

A watch has no WebRTC, so its push-to-talk reaches a camera as plain HTTP: 100 ms chunks of
G.711 µ-law posted to the stream-broker, which pushes them through the `intercom` cap
(`startTalkSession` / `pushTalkAudio` / `endTalkSession`). D771 already lets a WebRTC peer (an
Echo) talk through the same triple and says that two talkers on one camera "contend for the
camera's talk channel; the provider decides". That is a coin toss decided in a driver: the
second `startTalkSession` either throws, steals the channel or interleaves two voices, depending
on the vendor. With a watch, a second human is a realistic case (two people, two watches), and a
camera's speaker is a shared physical resource.

The first plan was to let the provider decide and surface its answer. It was dropped: the watch
cannot tell "the camera refused" from "the camera is talking to someone else", and a talker
silently replaced mid-sentence is worse than one told to wait.

## Decision

A watch talks through a gated plane, `talk` on the stream-broker: `viewer` access,
`deviceExtension: true`, `deviceGate: 'talk'`. The gate asks `intercom.startTalkSession` (the
`create` access on that camera) on every request, on the principal the verifier just returned, with
a rate bucket of its own (900 a minute, apart from the live plane's and the device credential's
120). For the hub-mediated paths the broker holds ONE per-device talk lease. A watch talk session
and the WebRTC `TalkbackBridge` both take it before they open the camera's talk session, and a
camera whose intercom status already reports `talking` counts as held. A second talker is REFUSED,
never superseded: `409 busy` with `Retry-After` set to the seconds until the holder's hard stop (a
WebRTC holder has no known end and says 10). The same sid asking again is the same session.
A session ends at 10 min from its start and after 5 s without audio, and every end calls
`endTalkSession` exactly once. This amends D771's "the provider decides" for the paths that go
through the broker; a talker that reaches an intercom provider without the broker (HomeKit's
return audio, a direct cap call) is still the provider's to arbitrate.

## Consequences

- The bridge opens nothing while a watch talks: it drops the sound frames, counts them and logs one
  warn naming the holder, and the WebRTC session itself (video, downstream audio) stays up. It
  starts talking on the first sound frame after the lease is free.
- A camera whose `talking` flag is latched by a transport death (the documented bound of the
  intercom runtime state) refuses watches until that flag clears.
- The broker decodes µ-law to s16le 8 kHz mono for a camera whose intercom ability does not list
  `g711ulaw` (Reolink drops g711 passthrough; Hikvision accepts it only for the codec it
  negotiated), so the wire stays one codec.
- The watch contract has two more refusals, `busy` and `talk-unsupported`, on top of the
  watch-live vocabulary.

## Enforcement

Specs: `talk-sessions.spec.ts` (lease, hard and 5 s stops, chunk ordering, codec branch),
`talk-handler.spec.ts` (the wire), `talkback-bridge.spec.ts` (the reverse refusal) and
`talk-gate.spec.ts` (the gate and its bucket). Nothing stops a new intercom client from skipping
the lease: review only.

## Amendments

- **A hung camera never holds the lease.** Every provider await of the plane (`hasIntercom`, `getStatus`, `startTalkSession`, `pushTalkAudio`, `endTalkSession`) is bounded at 5 s, and the lease is released in a `finally` when the session ends. A failed or timed-out open releases the lease and ends the camera session it may have started; shutdown during an open ends it too.
- **"No intercom" is a binding fact.** `talk-unsupported` (404) means the camera has no `intercom` binding. A failing or slow `getStatus` is `source-unavailable` (503, Retry-After 5); an unparseable status is logged and read as "talking unknown".
- **A latched `talking` flag does not block forever.** `talking: true` refuses `busy` only until it has stayed up for the hard stop plus 30 s (10 min 30 s); after that the plane logs a warning and lets the talk through. A `talking` report within 5 s of our own session ending is ours and is ignored.
- **A WebRTC client gets no signal while a watch holds the camera.** The bridge drops its sound frames, counts them, and logs one warning; the peer's call carries on and its talk-back starts on the first sound frame after the watch lets go.
- **A lost 201.** The same owner asking again, with or without its sid, gets its open session back; another owner is refused `busy`.
- **Chunks.** The first chunk of a session goes straight out whatever its seq (a later, lower seq is stale). A duplicate or stale chunk does not reset the idle timer.
- **The provider has the last word (D1326).** A talker that comes without the broker is refused by the `intercom` provider, by the same rule: the second one is busy, and whoever talks goes on.
