---
id: D1283
title: What waits on a media connection is measured by what arrived, not by the carrier's counter
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-session/**
---

## Context

Several streams share one connection between a page and the hub, and both carriers
(a web socket, a data channel) deliver in order. What was handed to the carrier can
no longer be overtaken, so the hub lets at most 128 KB wait there and keeps the rest
in a queue per stream.

The carrier cannot say how much waits. A web socket's buffer counter read 0 KB while
8 s of video were queued in the system under it. A limit on that counter limits
nothing: in the model of `first-picture-delay.spec.ts`, a small stream opening beside
one of 16 Mbit/s waited up to 260 ms longer on a 20 Mbit/s link, on both carriers.

Alternatives that were rejected:

- **The carrier's counter.** See above. A data channel's counter also stops at its
  own window, which may hold far more than the path does.
- **The page's `ack`.** It comes after 250 ms or 256 KB, per stream. That is too
  coarse for a queue of 25 ms, and it is about pictures, not about the connection.
- **Everything unconfirmed counts as waiting.** 128 KB per round trip is 10 Mbit/s at
  100 ms, so a distant viewer would lose the big stream to the limit.
- **A fixed 128 KB, measured well.** That is 52 ms at 20 Mbit/s before the new
  stream's own bytes.

## Decision

A carrier tells the session how many of the bytes handed to it have arrived, as a
running total that also reaches the last byte (`MediaSession.confirmed`). A web socket
learns it from ping control frames, which a browser answers by itself and in order; a
data channel from the confirmations of its own stack.

`LinkMeter` subtracts what the path itself holds: the speed of the link, read while it
is busy, times the round trip of the path. What is left is waiting. At
most 128 KB and at most 25 ms of the link's speed may wait, and never less than two
pieces, so that the link does not run dry. Pieces are 16 KB, not the 60 KB the
protocol allows, because two of those are 48 ms at 20 Mbit/s.

The path changes under a running connection: a phone leaves the Wi-Fi. A round trip that
falls is believed at once. One that grows may be our own queue, so it is believed only
from a message that left with nothing before it. When every round trip has been over the
known one plus what our own queue explains for 300 ms, the meter hands nothing over until
everything arrived, and asks the path with the next message. Our own queue explains 25 ms,
or the time of the two pieces that may always wait where that is longer: 52 ms at 5 Mbit/s.
With 25 ms alone a slow link took its own queue for a longer path and emptied itself every
2 s. Between the two limits it can be either, so there the meter asks every 30 s at most:
a growth that is never noticed makes the speed read too low, and a low speed explains even
more. The speed follows the same caution: when messages left no faster than they arrived,
the pace was ours and does not lower it.

Rejected for this:

- **The shortest round trip of the whole connection.** From 10 to 60 ms on 40 Mbit/s the
  data channel brought 37 of 500 pictures: too little was on its way, that little looked
  like a slow link, and the slow link allowed even less.
- **The shortest of the last seconds.** While a queue stands every recent round trip has
  it inside, and the queue grows by its own measure.

## Consequences

- A carrier that cannot confirm cannot be used: the session would stop at the first
  128 KB and cut the peer after 10 s.
- The confirmation must be fine: a web socket needs a ping about every 16 KB, and one
  after the last message, or an idle connection looks like a peer that takes nothing.
- The delay is proved on models. A real browser, a real system buffer and real Wi-Fi
  are still to be measured, and so is the cost of the pings.
- On a distant link that loses packets the 50 ms do not hold on a data channel. Its
  window shrinks below the video, and the small stream waits for what the channel can
  carry. At 50 ms and 50 Mbit/s, over 60 openings, the model gives with 1 packet in 500
  lost 11 ms more in the median, 52 ms or more in one of ten and 87 ms in the worst; with
  1 in 1000 lost, 17, 195 and 332 ms. At 6 ms a loss of 1 in 500 costs up to 30 ms.
- To ask the path, the connection stands still until its queue has left and the answer is
  back: the queue plus the round trip. In the model that was up to 65 ms after a growth
  from 10 to 60 ms, and up to 280 ms after one from 6 to 150 ms. Two questions are at least
  2 s and at least 20 known round trips apart. The queue comes on top of the round trip, so
  the pauses may be more than a twentieth of the time.
- A slow link that stays as it is, up to about 10 Mbit/s, may be asked once every 30 s. In
  the model that is one gap of 62 to 88 ms at 5 Mbit/s and 60 ms, and no picture is lost. A
  faster one is not asked.
- After a growth from 10 to 60 ms, or from 6 to 150 ms, a stream of 16 Mbit/s loses no
  picture at 20 and at 40 Mbit/s.
- On a slow link a growth shorter than the time of two pieces may go unnoticed for up to
  30 s, and then the stream is whole again. Until then it costs something only on a data
  channel that is almost full: from 10 to 60 ms at 5 Mbit/s, with one stream of 4 Mbit/s and
  one of 0.3, 463 of 750 pictures of the big stream arrive in those 30 s; from 60 to 160 ms
  at 3 Mbit/s, with 1.9 and 0.3, 585 of 750. A web socket lost at most two pictures there.
- A round trip that jumps between 10 and 60 ms every few hundred ms is followed only
  where the link has room to spare. Of a stream of 16 Mbit/s at least 98 pictures of 100
  arrive at 40 Mbit/s. At 20 Mbit/s most are lost: 23 of 100 arrive on a web socket and 32
  on a data channel.

## What the carriers and the page still owe

The session has no network. Whoever connects it to one (planning#1368, S4) provides:

- **An abort signal for the opener.** The session stops waiting for an opener after its
  limit; the signal lets the opener stop too.
- **Confirmations.** A web socket sends a ping every 16 KB and one after the last byte.
- **`carrierLost` on every close and every error of a socket**, whoever closed it.
- **Sound that is still described.** A sound config given up together with its frame is sent
  again before the next frame, or the page has sound it cannot decode.
- **`hello` first.** A page says it before any `open`.
- **A limit for silence.** The carrier closes a connection that does not say `hello` in time.
- **`close(null)`.** A carrier accepts it: the link is gone and there is no reason to send.
- **A bound on its own buffer.** The carrier has one, and ends the connection when it is full.
- **Connect again after `ids-used-up`, by its older names too.** A page with older types
  reads that `bye` as `other`, and the close code 4007 as `null`. It connects again on both.
- **A test in a real browser at 5 Mbit/s**, over the real carriers: the numbers here come
  from models.

## Enforcement

`first-picture-delay.spec.ts` (at most 50 ms later than alone, both carriers),
`link-meter.spec.ts` (a full link with a short queue, near and far, and a link that
becomes slower, and one that stays as it is and is never emptied),
`round-trip-changes.spec.ts` (a round trip that grows, falls and jumps, and two streams on
a slow link, both carriers), `scheduler.spec.ts` (the limit, the order, the turns).
