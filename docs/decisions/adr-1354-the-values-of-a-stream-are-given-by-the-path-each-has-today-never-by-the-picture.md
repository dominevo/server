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

Sending, when a kind is served: values go through the still lane of the stream, so they never
delay a live picture or sound. One message is in flight per stream, at least 250 ms after the last,
4 KB at most, with one slot per kind in which the newest state replaces the waiting one. The hub
holds one bus subscription per kind, from the first stream that asks to the last that leaves; it
does not poll and makes no query per viewer. Frames never cross a process boundary for this.

The welcome names `values` and `auto-hold` only on a hub that serves them.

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
- `packages/addon-pipeline/src/stream-broker/media-session/__tests__/media-session.spec.ts`: the
  welcome names neither `values` nor `auto-hold` while nothing sends them, and `setAutoHold` is
  refused by name.
- The sending rule has no sender yet and so no test: review only until one exists.
