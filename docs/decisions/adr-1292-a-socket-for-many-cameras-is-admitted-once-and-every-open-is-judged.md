---
id: D1292
title: A socket for many cameras is admitted once, and every open on it is judged
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-socket/**
  - packages/types/src/interfaces/media-reach.ts
  - server/backend/src/auth/open-media-connections.ts
  - server/backend/src/api/data-plane/upgrade-credential.ts
---

## Context

The live and playback protocol (planning#1368) has one connection per person and hub, with
many cameras on it. Every other plane names its camera in the address, so the hub judges it at
the upgrade (`deviceGate`, D1274). This one is open before a camera is chosen, and stays open
while grants change. The addon cannot judge alone: it does not know the grants.

Alternatives that were rejected:

- **One socket per camera, with a ticket bound to it.** The gate that exists would do. But a page
  with nine cameras pays nine handshakes, nine tickets and nine queues that do not know of each
  other, so no order between the streams could hold (D1283), and every camera change starts a
  connection.
- **Ask the hub at every `open`.** Always the answer of now, but a round trip before every
  picture, and a hub that is busy would refuse cameras.
- **One list of cameras.** Watching live, recordings and clips are three questions of the API, and
  one credential can have three different answers.
- **Fall back to the plain address, or to a cookie from another origin.** A second way in is the
  one that is not reviewed.

## Decision

A plane that serves many cameras declares `mediaReach`. For such a plane the hub

1. admits the upgrade only on the TLS listener. The plain one answers 426 `insecure-address`
   before a ticket or a credential is read, so the ticket is still good on the right address;
2. takes the credential by origin: a ticket from any allowed origin, and nothing but a ticket from
   another origin or from origin `null`; a header or a cookie from the hub's own pages; a ticket or
   a header from a client that states no origin. A ticket that is present is the credential, good or
   bad. An account link has no way in: no review judges it;
3. writes on the request what this person may watch now, as three lists, and an id of the
   connection. A client's copy of these headers is dropped. When the answer cannot be read, nobody
   is admitted. It follows at most 64 connections of one person and 512 in total, answers the next
   one 429, and destroys the socket of an upgrade that the plane refused;
4. judges every open connection again every 30 s, by the same function. One that lost a camera
   ends with `access-changed`, and the page connects again with the reach of now. One that gained
   cameras ends the same way once two reviews in a row found the same new ones, so cameras added
   together cost one new connection. A review
   acts only on a complete read, and ten in a row without one (five minutes) end the connection,
   also with `access-changed`. A session that ends takes its connections with it at once.

The plane asks its judge for every `open`, whatever the stream starts in, before anything else is
done with the camera, and again for every command that takes a stream to another source. A command is
judged by what the stream shows when it comes, not by what it started in. A camera
outside the lists and one that does not exist get the same `not-found`. It has the limits: per
person, per hub, per connection and per camera, all settings of the hub, and a fixed one for one
person on one camera: a quarter of the camera's places, once on each connection that a person has by
default, so that one person never takes a camera from the others. At a limit the newest is
refused and nothing older is ended. A stream that is closed while its camera is being opened keeps
its place until the opener has answered.

## Consequences

- A reach is up to 30 s old, plus the time of the read. A grant that is added is seen on the next
  connection.
- `mediaReach` cannot be combined with `public`, `share`, `deviceGate` or `deviceExtension`: the
  facility and the registry refuse the plane.
- A hub behind a proxy that ends TLS and speaks to the plain listener refuses this plane. Its
  clients use WebRTC.
- The lists travel in a header of at most 8 KB. Consecutive ids are one range; a person whose list
  is longer is refused with 403.
- What a client confirms is the client's word, so the carrier has its own bound of 1 MB.

## Enforcement

`check-viewer-planes-device-gated` fails when a link of the chain is missing, or when its answer is
not used: an upgrade that goes on without being admitted or followed, a command that is judged and
not refused, a review that is not on the interval (`scripts/lib/many-camera-planes.ts`). It reads
text, so it does not say that a line is reached or that a judgement is right. The specs do:
`addon-ws-media-reach.spec.ts` runs the real upgrade handler on a TLS and a plain listener,
`open-media-connections.spec.ts` the reach and the review, `stream-gate.spec.ts` the judgement of
every `open`, `media-socket.spec.ts` the limits over real sockets.
