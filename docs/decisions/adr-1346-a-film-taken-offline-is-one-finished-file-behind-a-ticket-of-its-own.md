---
id: D1346
title: A film taken offline is one finished set of files, each behind a ticket of its own
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/addon-media-library/src/offline/**
  - packages/addon-media-library/src/converter/offline/**
  - packages/types/src/capabilities/media-offline.ts
---

## Context

A phone takes a film offline with the system's own download service: outside the app, for hours, resumed after the app
was closed. A live conversion cannot serve that: it has no length, its address lasts as long as a lease, and it makes
only what the player is about to read. A session's credential cannot be handed to the download service either.

## Decision

- The hub never gives the phone a live stream to keep. It makes ONE finished copy first; a file is offered only when its
  length is exact and it answers ranges, a strong `ETag` and `If-Range`.
- The converter makes the files, one at a time per node, and the library decides who may have them. The queue, the
  progress and the made files are the converter's, on its own disk with its own limit; who holds a copy is the
  library's.
- The address of a file carries a ticket for that one file, person and device, good for 24 hours, kept only as its
  hash. The right to Media, the hidden titles and the age limit are judged again on every request and while a body is
  sent.
- A copy is identified by title, choice, tracks and the bytes of the source, so the same ask is the same copy. Its
  files go when every phone that asked has dropped it, or after 3 days; the record of who held it stays, so a phone
  can still ask whether to keep what it has.

Not chosen: a signed address with the expiry inside it, as playback links have. It cannot be withdrawn for one copy or
one device. Not chosen: making the file in the library's process. The limits on conversions and the guard of the
cameras are the converter's.

## Consequences

A hub restart keeps tickets and the queue; a file half made starts again. A request already sent ends within the
recheck interval when the title is taken away. A ticket is bound to the person and device it was issued to: the request
that uses it carries no identity, so the ticket itself is what is checked. Smaller, encoded copies fit the same shapes
(`choice`) and are not offered yet.

## Enforcement

`offline-copies.spec.ts` (addresses, tags, ranges, access on every request, no ticket in a log line),
`offline-queue.spec.ts` (one at a time, restart, waiting, nothing half made is ready).
