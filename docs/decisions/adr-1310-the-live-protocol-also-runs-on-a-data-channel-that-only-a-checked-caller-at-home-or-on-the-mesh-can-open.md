---
id: D1310
title: The live protocol also runs on a data channel, that only a checked caller at home or on the mesh can open
status: accepted
date: 2026-12-28
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-channel/**
  - packages/system/src/http/offer-upstream-connection.ts
  - server/backend/src/api/data-plane/media-channel-door.ts
---

## Context

The media socket (D1292) opens on the TLS listener only. At home and on the mesh most apps use an
`http://` address, where a browser has no secure socket and no secure context. WebRTC is the one
encrypted transport such a page has. The session of the protocol was written for two carriers
(D1283), so what was missing is a data channel and a way in.

A browser gives a page no address of its own: it writes a `.local` name that only its own network
could resolve, or nothing. And it says nothing when a data channel closes: there is no close code.

The door is made for one narrow use, and says itself what it accepts instead of leaving it to the
defaults of a WebRTC stack made for calls: with no server named the stack finds a public one for our
address, and an offer that ends its list of addresses without one makes it give up.

Alternatives that were rejected:

- **One call that gives a ticket and opens.** There would be no ticket, and a second way of judging.
- **The offer through the plane's HTTP address.** It would need the credential rules of the upgrade
  a second time. The app has a signed-in call.
- **Resolve the `.local` name.** The hub would send to an address that somebody wrote.
- **Count `bufferedAmount`.** It falls when a message goes to the wire, not when it arrives (D1283).

## Decision

The media plane has one data channel per connection as a second carrier: ordered, reliable, labelled
with the name of the protocol, with no media track, no STUN and no TURN. It takes its place in the
same table as a socket and speaks to the same session. Neither has a switch
([D1340](adr-1340-the-live-protocol-is-always-offered-and-the-hub-says-which-one-to-take-when-none-is-chosen.md)).

1. **The way in** is `auth.openMediaChannel`, with a ticket of `auth.mintSocketTicket` for the plane.
   It opens only to a caller who dialled the hub directly from a home or a mesh address, by the hub's
   network policy; whoever came through a proxy is not known to be there. That is asked before
   the ticket is read. The ticket must be the caller's own, person and credential. Then the hub does
   what it does for an upgrade: access, reach, stamp, a place, the review every 30 s.
2. **The hub writes the offer again.** Six values are taken out of the client's text and checked; the
   stack gets a description made from them. No address of the client is read or called.
3. **The answer has the hub's own addresses at home and on the mesh**, at most 8, all of them in the
   answer. An answer with any other address does not leave.
4. **Who is heard** on those sockets is who signed a question with the password of the answer, from a
   home or a mesh address, and nobody else. The other end must have the certificate of the offer and
   have signed the handshake with its key. Every WebRTC connection of a client has these checks on
   the other end, the live view included, from one place (`webrtc/peer-identity`); only the home and
   mesh rule belongs to this door.
5. **The call to the addon stays open as long as the connection.** Either side that closes it ends the
   connection, so the hub follows a channel as it follows a socket.
6. **What arrived** is what the client's own software acknowledged. The bound on what waits here (1 MB)
   is on what is not acknowledged; the scheduler keeps 128 KB.
7. **Bounds:** an offer of 8192 characters, 60 offers a minute for one person, 2 set-ups of one
   person and 16 in total, 10 s from the offer to the open channel, 256 KB and 512 parts of messages.
   The places of open connections are the socket's.

`bye` is the only word about why a connection ends. It is sent, acknowledged, and then the channel is
closed; after 3 s it is cut.

## Consequences

- The channel is tied to the call that carried the offer, and is as trustworthy as that call.
- A hub in a container with a network of its own offers an address that no client reaches. The set-up
  ends after 10 s, and the app tries again and says so.
- A client that goes away without a word is noticed after 15 to 30 s; one that is being sent pictures
  after 10 s.
- The checks read the insides of the WebRTC stack. They are looked for when a channel is made: a
  version without them opens none. The version is pinned.

## Enforcement

`media-socket/__tests__/media-socket.spec.ts` runs the same specs on both carriers. The real stack is
in `media-channel/__tests__/channel-door.spec.ts`, with `.local` names only and with no address, and
the way in is in `media-channel-door.spec.ts`. `check-viewer-planes-device-gated` fails when the door
no longer asks who the caller is, no longer admits or no longer follows.

## Amended 2027-01-01: on werift 0.29.5

The door is the same; where three of its parts live changed with the library.

- **The certificate and the key** of point 4 are checked by the library inside the handshake, in either
  role. `webrtc/peer-identity` still filters the connectivity checks, and is told when the library ended
  a handshake: the door then closes with `not the client of the offer`, as before.
- **The bounds on what a client leaves here in parts** are read from the receiver of the one SCTP
  association the connection has. The library can start an association again; the bounds and the
  numbers of the packets belong to the first one, so that ends the connection
  (`the association started again`).
- **Nobody on the internet is asked for the hub's address** by an option of the peer connection
  (`iceUseDefaultStunServer: false`), where it was a field set on the stack before.

The library now refuses to SEND a message over the size the other side named. The bound on what a client
sends is still the door's own: a client is not held to that size by anything but the hub.

## Amended 2027-01-01: the sender does not wait a second for a lost packet

A packet that is lost, and lost again when it is sent again, comes back only when the sender's timer
runs out. Both ends deliver in order, so until then nothing behind it arrives: no picture and no sound,
whatever the order in the hub's own queue. The library waits one second at least, and three before it
measured a round trip: the numbers of the SCTP standard, meant for paths across the internet.

Measured on a shaped line (4 ms round trip, a stream of 12 Mbit/s with sound, 30 s runs, the real stack
at both ends): at 1 % loss 2 to 5 timeouts in a run, at 2 % 10 to 12, every one of exactly 1000 ms with
the connection standing for 1.0 s, and for each of them sound given up as `waited-too-long` and a hole
at the page. A web socket on the same line does not do this: the TCP of a Linux host waits 200 ms.

**The floor is 400 ms, and a wait that runs out twice in a row is doubled, up to 2 s**
(`CHANNEL_TIMEOUT_MIN_MS`, `CHANNEL_TIMEOUT_DOUBLED_MAX_MS`, `media-channel/retransmission-timeout.ts`),
set on the association when a channel is answered. The floor is over the 200 ms a client may hold an
acknowledgement back, so one that comes late by the rules is not taken for a loss.

The floor is what the wait never goes under, not what it is. A channel is also made on the mesh,
where the path may be long, and the library has two habits that a short floor alone would turn
against such a path: it measures a round trip only on a packet it sent once, and it does not lengthen
the wait when it runs out. So:

- Before the first round trip is measured the wait is three seconds and stays that, however often it
  runs out. That is the library's value and the one of RFC 4960; RFC 9260 says one second. How long
  the path is, is not known yet, and a wait that runs out under a round trip closes the sender's
  window.
- A measure sets the wait anew: the library's own sum of the round trip and four times its
  variation, plus those 200 ms (`CHANNEL_ANSWER_HELD_MS`), never under the floor. The margin is
  there at any length up to the library's ceiling of 60 s (`CHANNEL_TIMEOUT_MAX_MS`), so it ends
  where that sum reaches 59.8 s. The library's floor of a second is not kept: on an even line the
  sum alone is the round trip itself.
- The first wait that runs out is not doubled: at home it is a packet lost twice. From the second
  in a row, with no round trip measured between them, the wait is doubled before the library's own
  handler, up to 2 s and not further: 0.4, 0.4, 0.8, 1.6, 2, 2 s. Once it is over the round trip a
  packet is acknowledged before it is sent again, and that measure sets the wait anew.
- Doubling ends at 2 s because waits that run out one after the other are mostly a line that is
  cut, and a packet is tried once every wait: the channel moves again at most 2 s after the line is
  back (3 s before the first measure). Doubled up to 60 s, as it was first written, a channel came
  back 6.4 s after a cut of 3.3 to 6.3 s began, and 12.8 s after a longer one, past the 10 s of
  `peer-stalled`; the untouched library tries every second. A wait that a measure made longer than
  2 s is neither doubled nor shortened when it runs out.

What this leaves: a round trip that goes over 2 s at once is not followed, because the doubling
stops under it; and one that goes over the wait at once, below that, still costs waits that run out
(see the numbers below).

The library gives an association up after so many tries only while it is being set up, shut down or
a stream is reset; for data it does not, and neither does this. `peer-stalled` after 10 s is still the
session's. Those three timers read the same wait, and only the one for data is doubled by us:

- Set-up runs before any measure: three seconds, as in the library alone.
- A shutdown that gets no answer is given up after 11 waits: 4.4 s at the floor, where the library
  alone takes 11 s.
- A stream reset is asked again after one wait: 400 ms at the floor instead of a second. Each time
  that runs out the library makes the wait one and a half times as long, rounded up to whole seconds
  (0.4, 1, 2, 3, 5 s …), and a reset that is done puts it at three seconds. Both are the library's
  and also change the wait for data, until the next round trip is measured.

Measured on the same shaped line, runs of 30 s. At 1 % and at 2 % loss no sound was given up and
the page had no hole in 6 of 6 runs when the doubling still went to 60 s (before the floor: every
run), and in 2 of 2 runs at 2 % as it is now: 15 and 20 waits ran out, each of 400 ms, and the
connection never stood longer than 0.6 s. With a round trip of 600 ms and no loss, a stream of
1.4 Mbit/s with sound: no wait ran out, and about 400 of 750 pictures and 440 of 470 frames of sound
arrived in 30 s (394 and 436 as it is now, the wait at 0.8 s), the rest being the slow start of a
path that long; with the floor alone, as it was first written, 51 waits of 500 ms ran out and 9
pictures arrived.

Two ends of the library joined by a delayed line, a stream of 120 KB/s: over a round trip of 600
and of 1200 ms from the start no wait runs out and it carries what the library alone does. A line
cut for 3.5 s is back 1.7 s after its return and one cut for 7 s 0.2 s after. A round trip that goes
from 4 to 600 or 700 ms at once costs between no wait and three, from one run to the next. One that
goes from 4 to 1200 ms at once costs
three (0.4, 0.4, 0.8 s), then the wait is over the round trip; without the doubling it runs out for
as long as the path is that long (15 times in 8 s). Each one closes the sender's window to one
packet, and on a path that long it opens slowly: 15 messages arrived in the 8 s after, where the
library alone, whose wait of a second did not run out, carried 190. That cost is not removed by
this. A path that gets there in steps costs none.

Rejected: sound on a channel of its own on the same connection (one association, one window and one
timer: it stands with the pictures), a reserved share of the hub's queue for sound (sound is first in
that queue already; what stands is under it), and a second connection for sound (the way in takes no
such word, so it needs a change of the API and of the apps; it stays possible).

A burst of heavy loss is not cured by this: with 3 s of 25 % loss under a 12 Mbit/s stream the picture
stood 1.6 to 3.3 s and about 2.2 s of sound were given up, with either floor. What a connection that
stood still suffered from is said on its last line (`media session ended`, `line`): the count of
timeouts and the sender's window for a line that lost packets, the room the client named for a client
that took nothing.

The estimator, its two measures (the round trip and its variation) and the handler of the timer are
more of the library's insides that are looked for when a channel is made: a version without them
opens none, and the version is pinned. One that has them and keeps no round trip in them ends the
channel at the first measure (`the stack keeps no round trip`), instead of running on its own wait
unseen.
`media-channel/__tests__/retransmission-timeout.spec.ts` holds the numbers on the real estimator, on
two ends of the real stack joined by a delayed line, and on a channel the door opened;
`packages/addon-pipeline/scripts/weak-link-rig.sh` with `CARRIER=channel` measures a shaped line and
counts the timeouts.
