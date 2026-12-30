---
id: D1326
title: A camera has one talker, and the intercom provider is where that is decided
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/types/src/talk/**
  - packages/types/src/capabilities/intercom.cap.ts
  - packages/addon-pipeline/src/stream-broker/talk/**
  - packages/addon-pipeline/src/stream-broker/media-session/stream-talks.ts
  - packages/addon-pipeline/src/stream-broker/media-session/voice-intake.ts
covers:
  - packages/addon-provider-hikvision/src/intercom/**
  - packages/addon-provider-reolink/src/intercom-orchestrator.ts
---

## Context

A voice reaches a camera in several ways: the live protocol, the watch, WebRTC, HomeKit's return audio,
the ONVIF backchannel and a direct call of the `intercom` cap. A speaker plays one voice. D1191 gave
the broker a lease for the paths that go through it and left the others to the provider.

The live protocol adds one more talker, so the rule had to hold for all of them. Where it can be decided:

- **The broker's lease, extended.** An export or a script calls the cap without the broker, and a camera's
  broker may be on another node than the caller. The lease cannot see them.
- **A wrapper on the hub's router.** It sees calls that come from outside, not a call an addon makes on
  its own node, and it does not know when a camera's session is really over.
- **A wrapper provider in front of every `intercom`.** It sees everything, and it adds a hop to every
  voice frame and a second owner of the state the driver already has.
- **The provider.** Every talker passes it, whatever the way, and it is the one that knows when the
  camera has let go.

## Decision

The `intercom` provider holds the speaker with `SpeakerHold` (`@dominevo/types`) and takes it before it
touches the camera. The second talker is refused with `SpeakerBusyError`; the one who talks is never cut
off. `pushTalkAudio` and `endTalkSession` name their `sessionId`, and a provider ignores a session that
is not the one on the speaker. A holder that nobody hears any more may be replaced by the next one. The
speaker is free only when the camera's own end is done, or after a bounded wait for it.

The broker's lease (D1191) stays in front of it: it answers `busy` without a call to the camera, and it
is what the live protocol, the watch and WebRTC share. It does not read `talking` from the status: it asks
the provider to start, and the provider's rule decides.

A talk session of the broker belongs to a login and a camera, not to a person: the hub names the login on
the request and on the connection with a key of its own (`x-dominevo-user-credential`).

## Consequences

- A new `intercom` provider uses `SpeakerHold`. A caller asks `isSpeakerBusy(error)`, which also works
  for an error that came from another process.
- `sessionId` is required: the providers, the exports and the pipeline addon of one hub are updated
  together, after the server closure.
- This amends D1191, whose text leaves a talker outside the broker to the provider: the provider now has
  one rule, the same one.
- A talker that was replaced learns it from `accepted: false`. After `TALK_REFUSED_IN_A_ROW_MAX` frames in a
  row the watch and the live protocol end the talk, and WebRTC, HomeKit and ONVIF end their session by its id
  and start over. A camera that takes nothing of a session is asked again ever more rarely, by one rule for
  the three (`TalkRetry`): its speaker is not held, and a battery camera not woken, for a sound it cannot play.
- `SpeakerBusyError` has a code (`intercom.speaker-busy`). A caller of the API gets 409 in its language.
- `talking` says what the speaker does. A provider takes it back when a start that replaced a talker failed.
- On the live protocol a talk session is opened by the gated request of D1191 and a stream only attaches
  to it. The right to talk is asked in one place, and the connection carries nothing but the voice.

## Enforcement

Specs: `speaker-hold.spec.ts` (the hold), `one-talker.spec.ts` in each of the three
providers and `intercom-orchestrator.spec.ts`, `talk-attach.spec.ts` and `talk-on-a-connection.spec.ts` (the live
protocol), `caller-headers.spec.ts` (the key of a login), `talk-retry.spec.ts`, `talkback-bridge.spec.ts`,
`upstream-talk.spec.ts` and `rtsp-front.spec.ts` (starting over). The compiler
refuses a call without `sessionId`. Nothing stops a new provider from leaving the hold out: review only.
