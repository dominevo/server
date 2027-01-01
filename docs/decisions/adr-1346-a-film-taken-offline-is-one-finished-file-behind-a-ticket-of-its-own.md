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
- The address of a file is a bearer credential: whoever holds it can fetch that one file until it expires, for up to
  24 hours. The request that uses it carries no identity. The person and device it was issued to are a record of it:
  the hub keeps the ticket's hash with them, withdraws it when they drop the copy, and judges that person's right to
  Media, hidden titles and age limit on every request and while a body is sent.
- A copy is identified by title, choice, tracks and the bytes of the source. People who ask for the same one share one
  made file, which is made while at least one of its holders may have the title. Each holds it through their own
  addresses.
- A person holds at most 25 copies and 25 GiB of made files, one copy always being allowed, on at most 10 devices.
- The files of a copy go when every device that asked has dropped it, after 3 days, or when the source changed. The
  record of who held it stays, so a phone can still ask whether to keep what it has. That one question is answered to
  a signed-in person without the Media right too.

Not chosen: a signed address with the expiry inside it, as playback links have. It cannot be withdrawn for one copy or
one device. Not chosen: making the file in the library's process. The limits on conversions and the guard of the
cameras are the converter's.

## Consequences

A hub restart keeps tickets and the queue; a file half made starts again. A request already sent ends within the
recheck interval when the title is taken away or its ticket expires. Smaller, encoded copies fit the same shapes
(`choice`) and are not offered.

## Enforcement

`offline-copies.spec.ts` and `offline-limits.spec.ts` (addresses, ranges, access on every request and during a body,
what is stored, limits), `offline-queue.spec.ts` (one at a time, restart, waiting, shared holders, removal),
`media-transcode.addon.spec.ts` (films are unaffected by the offline half), `offline-argv.spec.ts` (the made file).
