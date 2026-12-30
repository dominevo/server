---
id: D1331
title: A clip in the live player is opened by a person, and never again by the player
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/ui-library/src/media-player/view/**
---

## Context

The hub plays a clip that a provider keeps, on the camera or on a home hub, on the live protocol (D1330). For
the player it looks like a recording (D1329) with another start. Four things make it something else:

- **To open one may wake a camera that sleeps on its battery**, and it takes up to 45 s. Everything the player
  does to get a live picture back (another connection, another stream, a retry with a pause) would wake it again.
- **Its positions are ms from its first picture**, not moments of the clock, and its length is not known at first.
- **What it can do depends on where it comes from.** `clipInfo` says it (`seekBack`, `drag`, `rates`); an older hub says it only when
  it is asked, and no hub says beforehand whether a clip can go one picture back.
- **A streamed clip does a `resume` or a new speed at once, from the last picture it sent**, and keeps nothing before
  the keyframe there. The way a recording goes on from the picture on the screen (`resume`, then `seek` back) is
  refused: the `resume` threw away what the `seek` asks for.

## Decision

**An `open` of a clip goes to the hub for a command of the page, and for nothing else.** The clip has a stream of its
own (`ViewClip`). Whatever ends it, the view says `over` once, with the reason and where it stood, and stays there. Only a view that the page closes says nothing. Per case:

| What happens | What the player does |
| --- | --- |
| The connection is lost, the hub restarts, `source-lost`, `failed`, `closed`, the decoder breaks | over; `isFinal: false` |
| Refused: `battery-asleep`, `busy`, `source-unavailable` … | over, with the hub's word |
| `not-found`, or the right is withdrawn | over and final; the picture is taken away |
| Nothing for 50 s while it opens (the hub gives up after 45 s) | over, `no-picture`; the clip is given back |
| It should move and stands for 20 s (the hub gives up a silent source after 15 s) | over, `frozen` |
| The page goes away before the hub was asked | over, `page-hidden`; the hub is not asked |
| The page goes away and comes back | goes on if the connection lived, else over |
| `reconnect`, "try now", a new address of the hub | the clip goes on as it is; nothing is opened |
| The view is made anew for the same clip, or nobody asked for it (`isAsked: false`) | over, `not-asked` |
| This system cannot show it: no secure address, or no media source | over and final, `insecure-address` or `no-media-source`; then the view is handed over |
| The last picture | `ended`; the stream stays open, and a clip that is a file can be played again on it |

Two things do open again, because they cost the camera nothing, or the contract asks for it. A connection that was
not heard for two seconds is asked for a sign of life *before* the `open`, and replaced when it is dead: nothing was asked yet.
And after `codec-unasked` the device is asked, and the clip opened once more for each codec, only when the device can play it.
That is the exception: the first `open` names the usual H.264 and H.265 strings the device can play (`sink/clip-codecs.ts`), at most
the 32 that the contract takes. The hub compares whole strings, so an unusual profile or level still costs the second `open`.

**What the page asked for last holds, also when it asks in the middle of a change.** It may answer any news at once: close the view,
open another clip, go live. After each call to the page the player looks whether it is still wanted (`attempt` of the view, the
wishes of `ClipsOfView`), and under a clip no camera is opened, however it came to that. A clip that was overtaken before
its turn is never told. `over` comes before the state `error` of the view, which is left out when the page has gone on.

**The timeline of the camera begins anew after a clip**: an open question or drag from before it is forgotten, and a picture of
the clip that is drawn late is not a moment of the camera. The last recorded picture of the camera keeps its moment
during a reconnect.

**A clip is given back the moment it is left**, also while it opens: a stream that is closed late counts against the two of a
connection. Leaving it always ends its stream, also for `goLive`: a new stream of the view's own camera follows, which may be
another camera than that of the clip.

**The two axes never meet.** `LiveSession.clip` has the commands of a clip and `onClip` its news, in ms from its first picture.
`timeline` stays that of the camera: a position or `goLive` there leads out of the clip; `pause`, `resume`, `setRate` and `step` there
are refused while a clip is shown.

**A command that this clip cannot do is told, and what was shown goes on as if nothing had been asked**, paused or playing. What
`clipInfo` rules out for certain the player refuses itself, and the hub never hears of it: a drag, and with `seekBack: false` a position
after the end. **How far back such a clip still goes only the hub knows, so it is asked.** It keeps from the last keyframe that is
at least three seconds of viewing before the newest keyframe it sent, and lets go only when it sends another one: with a keyframe every four seconds that is up to
almost six seconds behind the picture on the screen, and the player does not know how far apart the keyframes are. A limit of three seconds in the player refused jumps that the hub would have done. Without that word a
refused drag or step back is refused by the player from then on in this clip. The position is always sent *before* a `resume` or
a speed. When the hub may refuse the way back, the `resume` waits for its answer.

**The speed that counts is that of the `run`.** A speed over the fastest of `rates` is asked for as the fastest, and a hub that
answers with less than was asked is believed: the player goes on with that speed and tells it (`rate`).

**A jump that finds the camera taken** (`refused busy`) leaves the clip standing at its last picture, and nothing is waited for. The next
jump plays by itself. A `resume` is sent as a position, that of the picture on the screen: the hub would go on from the last one it *sent*.

A quality chosen in a clip is kept for the camera; the clip is not asked for it, nor for the size of the view. Nobody talks in a
clip. A clip of the provider `analytics` is a visit of the recorder and is refused with `is-a-recording`: it is played with `timeline`.

## Consequences

- After a short loss of the network the person has to press play again. The page has the position for it in `over`.
- A page that opens a clip by itself (a link, an effect) wakes a camera: the player cannot know. It says so in `isAsked`.
- On an older hub a page learns that a clip cannot be dragged from the first drag. That one cannot step back it learns from the first step everywhere.
- A way back out of a pause costs one more trip to the hub.
- At a high speed the hub can be further ahead than what it keeps. A `resume` then goes on from there, and what
  lies between is left out.

## Enforcement

The specs `clip-*.spec.ts` of the view, on `clip-hub.ts` and `clip-stream-model.ts`: a hub written after the real one, for both kinds of
clip; `clip-kept-model.ts` is what it keeps, with keyframes as far apart as a spec wants. `clip-never-again.spec.ts` counts the `open`s after each end; `clip-overtaken.spec.ts` runs every order of two and three
commands that are sent before a picture comes; `clip-allows.spec.ts` what is refused here and which speed is told; `clip-busy.spec.ts` a camera
that somebody else took; `clip-left.spec.ts` what a clip leaves behind on the timeline of the camera.
`page-calls.spec.ts` lets the page close, open or leave from inside each news. The hub is a copy: when `media-clips/streamed-clip.ts` or
`recorded/clip-stream-feeder.ts` or
`recorded/clip-kept-media.ts` changes, nothing checks that the model follows. No spec plays the bytes of a real clip in a browser.
