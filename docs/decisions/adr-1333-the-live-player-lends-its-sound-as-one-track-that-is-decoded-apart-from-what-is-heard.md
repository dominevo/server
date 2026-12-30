---
id: D1333
title: The live player lends its sound as one track, decoded apart from what is heard
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/ui-library/src/media-player/**
---

## Context

A page records the live picture through a canvas. The picture's element has no sound, the sound sits in an element of the
player's own (D1323), and of a muted view the hub is not even asked for any. The recording needs a track, and what the person
hears must not change by it. The ways a browser offers lead nowhere for this player:

- **`captureStream()` of the sound's element** is missing in every Safari. Where it exists, its track ends each time
  the element gets another source, and this player makes a new source at each start: after a hole, a reconnect, a quality.
- **`createMediaElementSource()`** takes the sound of an element away from the speakers for good, once per element. WebKit has an
  open report that it gives nothing for streamed sources (bug 180696).
- **`AudioDecoder`** begins with Safari 26. Older phones have none.

Two things did not work when they were first built, and showed only when they were measured:

- The frame that is due *now* cannot be whole any more once it is decoded. Taken for late sound, it kept the track 100 ms behind
  the picture for as long as lateness is remembered.
- **While nothing goes into a track, WebKit's recorder stands, with its picture.** Of 10 s with a hole of 3 s in the sound the file had 7 s.

## Decision

**The track is made of the hub's frames a second time, apart from the element that a person hears** (`sink/sound-tap.ts`): each few
frames get an ADTS header (`fmp4/adts.ts`) and go through `decodeAudioData`, which every browser has, and are placed on the clock of an
audio context at the picture on the screen. Nothing is connected to the speakers of that context.

- **Asked for while it is lent.** `LiveSession.askForSoundTrack` makes the view want sound of the hub, muted or not; `giveBack` ends
  that. Mute and volume are of the element alone. A view that nobody asks makes no context and sends what it always sent.
- **One track until it is given back.** A reconnect, another quality, a recording or a clip changes what is in it, never the track. It is silent
  meanwhile, and `SoundTrackNews` says why. It ends when the view closes or the browser gives the context up, and says so.
- **One context for the view, a track of its own for each who asks.** One that is given back is cut off at once, whoever else has one.
- **`ended` is the last word.** A page may answer any news at once. When it hears of the end the view is closed already and lends nothing more; and
  who hears a change after somebody else who answered it hears what is so by then, or nothing.
- **The browser may stop the context at any time**, not only before the first sound. One that is `suspended` is started again at once; when that does not
  help within half a second the news is `blocked`, and the next touch is used. `interrupted` is the word of iOS when another app takes the sound, mostly for a moment: it goes on
  by itself, so it is left alone and is `blocked` only after three seconds.
- **Something always goes into it**: a constant zero, for the recorder of WebKit.
- **At the picture.** A stretch overlaps the one before by 5 ms. From 35 ms of error on, 8 ms of each stretch are left out or
  heard twice; from 150 ms on, or after a hole, it starts anew. Sound that is late is kept as far behind as it was late in the last thirty
  seconds, up to one second; the picture is never held for a track.
- **The decoder gets four frames before the ones that are wanted, and what comes out is counted from its end.** WebKit leaves out 2112 samples
  at the beginning, Chrome refuses fewer than three frames; counted from the end both give the same samples.
- **What it cannot do is typed.** `soundTrackOutlook` says it beforehand, as far as anybody knows: a right that is missing shows only
  when the hub is asked. `askForSoundTrack` itself refuses only `browser` and `view-closed`: a view without sound now may show a clip with
  sound next.

## Consequences

- Sound is decoded twice while a view is both heard and recorded: one to five ms of work for 64 ms of sound.
- **What a page can expect of the time between sound and picture:** measured in the recorded file with a flash and a beep, the sound was between
  20 ms ahead and 120 ms behind when it arrived with its picture, and mostly 130 to 380 ms behind when it arrived 200 ms late, as sound does that
  the hub converts. Single beeps soon after a reconnect were 190 to 240 ms and up to 440 ms behind. The
  canvas and the recorder of the page are in these numbers.
- After a reconnect or another quality the track has a hole as long as the picture stood, and up to some 400 ms more: whether sound is
  late shows only after 100 ms, because an error there would stay for half a minute.
- A correction is a jump in the wave. In speech it is not heard; in a steady tone it can be.
- The browser may want a touch for the context: ask in the press that starts the recording. Else the news is `blocked`, and the next touch
  is used. The same news can come in the middle of a recording. The page can record without sound until then: the track is there already.
- Only AAC of low complexity in frames of 1024 samples has such a header. The hub sends nothing else of its own; AAC that a camera sends as
  another kind is heard and not lent (`codec`).
- **Not verified:** a phone, and a web view in an app; what a phone call or another app does to a context there (it is started again when the page is
  back, and at the next touch; how long `interrupted` lasts there is assumed); whether an audio context changes how iOS treats the sound of the element that is heard.

## Enforcement

`sound-tap.spec.ts` looks at what is in the track every 5 ms, how loud and how far from the picture; `sound-track.spec.ts` at what the hub is asked
and what the person hears; `sound-track-blocked.spec.ts` stops the context before and in the middle, `sound-track-page.spec.ts` answers the news at once, and
`sound-track-places.spec.ts` follows one track through the camera, clips and a recording. Their audio context is a model that leaves out samples or refuses short input as the browsers do. The recorded
files (tone, length, reconnect, mute, flash and beep) were measured by hand in Chrome and in WebKit; no gate repeats that.
