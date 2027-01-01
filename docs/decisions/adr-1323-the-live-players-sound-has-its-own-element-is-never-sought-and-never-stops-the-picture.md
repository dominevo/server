---
id: D1323
title: The live player's sound has its own element, is never sought, and never stops the picture
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/ui-library/src/media-player/**
---

## Context

The live player of the hub's own protocol puts pictures into a media source. Sound in the same
source would stop the picture with every hole in it, and could not start later without a new source
for both. With an element of its own the sound has to be kept at the picture by hand, and the usual
means did not work when measured:

- A seek leaves the sound of a WebKit media source about 700 ms behind.
- Each change of speed silences it there for 200 to 500 ms.
- `play()` is answered only once there is something to play. A sink that waited for the answer before
  it handed over any sound stayed blocked for ever after the touch the browser had asked for.
- Starting again whenever the sound was off, without a limit, was mostly silence on an element that
  starts slowly. The owner was told that it was heard.
- Sound the hub has to convert arrives 150 to 200 ms after its pictures. Chrome waits for about
  200 ms of sound each time it runs out, so with the usual 250 ms of pictures it never settled.
- WebKit never waits. With less than about 200 ms of sound ahead of its playhead it plays short
  silences, 5 to 9 a second, while `currentTime` goes on: the page counts no stall. Measured on
  2027-01-01 on iOS 26.5 in the simulator, by recording what the system's renderer played: a buffer
  that fell to 137 ms was silent for 25 % of the time, one that fell to 163 ms for 10 %, and one that
  stayed above 215 ms never.

## Decision

The sound has an audio element and media sources of its own, and follows the picture on the screen.
It is never sought: it starts, and starts again, as a new source that is told to play before
anything is in it and begins with the frame due by the time it will be heard; what a start costs is
measured. A small error is made good on the way, with single frames on the managed source and with
speed on the plain one. A new start is made only where it would be nearer than what plays, and after
four in ten seconds the sink fails with `cannot keep up`; its owner makes another after a growing
pause. The picture never stands still for the sound: for sound that is always late it plays 5 %
slower until it is shown at most 150 ms later, only while the view is unmuted, and catches up again
when it is muted.

## Consequences

- After a hole in the sound, or a change of its source, up to half a second can be silent or off.
- On the managed source 250 ms of sound are kept ahead. Until the picture has waited for that, short
  silences can be heard for about the first two seconds.
- An unmuted view with late sound is up to 150 ms less live than a muted one.
- The view keeps the config of each stream, so a new sink does not depend on the hub to repeat it.
- Every reason for silence is told once: the hub's own, `no-track`, `codec`, `no usable config`,
  `no config`, `no-picture`. A stream that is not shown yet cannot silence the one that is.
- Sound for a recording of the picture comes from elsewhere, and leaves this element alone (D1333).
- Another way to correct the sound has to be measured on both kinds of media source first.

## Enforcement

The specs beside the code. The fake element answers `play()` only with sound at hand, starts late on
request, and throws when it is sought. What browsers do was measured by hand, on Chrome and on
WebKit; no gate repeats that.
