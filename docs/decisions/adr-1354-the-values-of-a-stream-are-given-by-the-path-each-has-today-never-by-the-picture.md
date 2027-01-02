---
id: D1354
title: The values of a stream are given by the path each has today, never by the picture
status: accepted
date: 2027-01-02
supersedes:
applies-to:
  - packages/types/src/interfaces/media-reach.ts
  - server/backend/src/auth/media-values-reach.ts
  - server/backend/src/auth/open-media-connections.ts
---

## Context

The live protocol carries the values of a camera beside its pictures: boxes, motion, the sound
level, each at the time of the picture it belongs to. A connection of that protocol is admitted for
a person, and the hub writes on it the cameras that person may watch.

The first idea was that whoever is given the live picture is given its values. That is wrong: the
two are different questions today. A notification pass, a phone's device credential and a share
link all show a live picture, and none of them is handed the events of the camera. A stream that
sent them values would have opened a second, wider door to the same data.

## Decision

A value is given on a stream only to a caller who would be given it today by the path that kind of
value already has outside a stream.

- The hub computes, for the principal of a connection, the cameras whose values it may read, and
  writes them in a header of its own (`x-dominevo-media-values`) beside the reach. The header is
  hub-owned: a client's copy is dropped before the hub writes its own. A connection without a
  whole stamp has no values at all.
- The stamp has one list per path. `events` is the first: the cameras whose events the hub's event
  subscriptions would hand this caller, judged by the same function those subscriptions use, and
  only among the cameras the caller may watch live.
- A notification pass, a device credential and a share link get an empty stamp, whatever they watch.
- A kind of value with a path of its own (rendered text lines, the count of viewers) gets a list of
  its own, judged by that path, before it is sent. Until then it is not given.
- The stamp is judged again with the reach. A connection whose caller lost the values of a camera
  is ended with `access-changed`, as when the picture is lost; the client connects again and is
  stamped anew.
- On the stream, a kind the caller may not read is answered `not-allowed`, one the hub does not
  produce `not-available`, one it does not know `unknown-kind`.

Sending, when a kind is served: values have a lane of their own on the stream, which leaves only
when no sound and no picture of any stream waits, so they never delay a live picture or sound. One
message is in flight per stream, at least 250 ms after the last, 4 KB at most (what does not fit is
left out whole, lowest score first, and counted), with one slot per kind in which the newest state
replaces the waiting one. What a message says is decided when it is about to leave. A message has
one time, so kinds share it only when they were placed at the same one. The hub holds one bus
subscription per kind, from the first stream that is given it to the last that leaves; it does not
poll and makes no query per viewer. Frames never cross a process boundary for this.

Boxes come from the tracked frames, motion from the analysis of a picture, and the sound level from
an analysed window of sound. A level is known only after its window, so its range is moved forward:
it begins at the newest picture of the stream and lasts one window. A stream that shows no live
picture (recordings, a clip, sound alone) is answered `not-available` for what it may read, and is
answered again when live pictures begin. What it asks with `setValues` meanwhile is kept and
answered the same way; only a stream that is still opening is refused. A stream that leaves its
live pictures for the recordings and was given a kind is answered once more, with none given, and
no value leaves after that answer.

The welcome names `values` only on a hub that has the values of cameras, and `auto-hold` wherever
live streams are served.

`setAutoHold` keeps the automatic quality of a live stream where it stands, up and down, for ten
minutes at most: a page that writes the stream to a file asks for it, because a change of quality
would break the file. A step on its way is given up, the link is not asked, and nothing is decided
on what is measured meanwhile. The answer `autoHold` says for how long; asked again, the time
starts again. It ends when the page says so, when the time is over, and with the live pictures
(a stream that goes on in the recordings is told so); the quality is then judged again at once. A
stream without automatic quality refuses the command as unsupported. Pictures the link cannot
carry are skipped as before: the hold fixes the quality, not the delivery.

## Consequences

- A new kind of value cannot be added to a stream without naming the path it has today and the
  list that judges it.
- The stamp moves with the reach, so a change of grants costs one new connection, not a message
  the plane would have to trust.
- An addon older than the stamp ignores it; a hub older than the stamp writes none, and the addon
  then gives nobody a value.

## Enforcement

- `server/backend/src/auth/__tests__/open-media-connections.spec.ts`: the stamp of a session, an
  administrator, a notification pass, a device credential, a share link, a token that plays a
  camera without its events, and the end of a connection when the events of a camera are lost.
- `server/backend/src/api/data-plane/__tests__/addon-ws-media-reach.spec.ts`: a forged values
  header is replaced by the hub's.
- `packages/types/src/interfaces/__tests__/media-reach.spec.ts`: an absent or broken stamp reads as
  nobody; the header is hub-owned.
- `packages/addon-pipeline/src/stream-broker/media-session/__tests__/values-asked.spec.ts`: the
  answer to `open.values` and `setValues` is judged by the stamp alone; a camera outside it is
  `not-allowed` for every known kind, before whether the hub produces that kind is looked at.
- `packages/addon-pipeline/src/stream-broker/media-session/__tests__/media-session.spec.ts`: a
  hub without the values of cameras does not name `values` and gives no kind; a stream of one fixed
  quality refuses `setAutoHold` by name.
- `packages/addon-pipeline/src/stream-broker/media-session/__tests__/auto-hold.spec.ts`: a held
  stream neither climbs nor steps down, gives up a step on its way, does not ask the link, says
  for how long and again when asked again, ends by itself after its time, with the stream and
  with its live pictures, and is judged again when it is let go.
- `packages/addon-pipeline/src/stream-broker/media-session/__tests__/values-sent.spec.ts`: the
  sending rule. A message 250 ms after the last at the earliest; the newest state replaces the
  waiting one; 4 KB with `more`; kinds of one time share a message; a kind that is not given and
  an event of another camera are never sent; the subscription of a kind is given back by the last
  stream that leaves, by `setValues []` and by a move to the recordings; a stream that starts in
  the recordings is answered `not-available` and again after `goLive`; what is asked while
  recordings are shown is kept for the live pictures; a stream that leaves its live pictures is
  answered once more and sent nothing after it; a value that cannot be read is one line for its
  stream and kind.
- `packages/addon-pipeline/src/stream-broker/media-session/__tests__/scheduler.spec.ts`: a value
  that waits leaves after the sound and the pictures of every stream.
- `packages/addon-pipeline/src/stream-broker/media-session/__tests__/value-feed.spec.ts`: one
  subscription per kind, and an event of a camera nobody watches is counted and left.
