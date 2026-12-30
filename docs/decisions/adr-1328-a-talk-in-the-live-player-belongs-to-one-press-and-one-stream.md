---
id: D1328
title: A talk in the live player belongs to one press and one stream
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/ui-library/src/media-player/talk/**
---

## Context

A page talks through a camera with a session it asks for by request and a voice on the stream it watches
([D1326](adr-1326-a-camera-has-one-talker-and-the-intercom-provider-is-where-that-is-decided.md)). The two have different lives. The
view replaces its stream by itself, for another quality or after a fault, and the hub ends the session with the
stream. Two tabs of one browser are one login and get the SAME session.

Three simple ways are wrong:

- To take the talk along to the new stream needs a second session while the camera still lets go of the first
  talker. The microphone would stay open on a press that nobody makes any more.
- To ask for the session and the microphone at once is faster by one round trip. It holds the speaker, and wakes a camera, for as
  long as a person reads the browser's question.
- To give a session back with `DELETE` when the person let go too early ends the talk of the other tab as well.

## Decision

A talk is one press on one stream. Nothing but a press begins one: a lost session, a new stream and a reconnection end
it, with a reason of a closed list. The microphone is opened in the press; the session is asked for when it is there. A session that
came too late is given back on the stream (`talk.start`, then `talk.stop`), which reaches only a session that no other stream
speaks for, and only on a stream that is live. The next press waits until the hub has ended the talk before. The microphone is given back in the call that ends the talk
and waits for no answer.

The capture worklet is loaded from a `data:` address: a library has no file on the page's server, and the web view of an
iPhone does not load one from a `blob:` address.

## Consequences

- A change of quality while talking ends the talk with `stream-changed`. The page may keep the quality as it is while its button is held.
- If the stream is gone, or shows a recording, when the session arrives, nobody gives it back: the camera's speaker is free after the
  hub's 5 s without a voice.
- A request that was sent and then given up may still hold the speaker, for the 15 s the hub can take to open. Until then `busy` may be our
  own opening, and the next press asks again instead of being refused. If it is somebody else, the person is told that much later.
- A page with a content policy needs `data:` in `script-src`, or its own `openMicrophone`.
- What is said before `talk.started` is not heard. The page shows `starting` until then.

## Enforcement

`packages/ui-library/src/media-player/talk/__tests__/every-way-out.spec.ts`: each way out in each phase, with the microphone
given back, and the speaker given back by the player and not by the hub's silence, except in the phases it names. `talk.spec.ts` for the order of the requests. The worklet in a real iPhone web view: nothing, by hand.
