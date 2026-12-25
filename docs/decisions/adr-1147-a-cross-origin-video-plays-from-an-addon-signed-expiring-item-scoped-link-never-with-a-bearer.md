---
id: D1147
title: A cross-origin video plays from an addon-signed, expiring, item-scoped link, never with a Bearer
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/addon-media-library/src/playback-link*.ts
  - packages/addon-media-library/src/media-library.addon.ts
  - packages/addon-media-library/src/rn-app/media-urls.ts
  - packages/types/src/capabilities/media-library.cap.ts
---

## Context

A `<video>` element sends no `Authorization` header, and the hub session cookie never authenticates
across origins ([D707](adr-0707-a-browser-origin-reads-the-hub-only-from-an-allowlist-and-never-with-the-session-cookie.md)).
The media-library `file` and `subtitle` planes are `viewer` access, so a page whose origin is not the
hub's (the desktop viewer on `dominevo-viewer://app/`, the hosted PWA) was refused outright:
`videoPlaybackSupported` returned false and the player said "not supported". Snapshots had the same
wall and [D720](adr-0720-a-cross-origin-web-viewer-paints-a-snapshot-from-its-signed-link-never-with-a-bearer.md)
solved it with a signed link plane.

## Decision

A cross-origin `<video>` (and its subtitle track) plays from a link the media-library addon signs, never
with a Bearer. `mediaLibrary.getPlaybackLinks({ itemId })` (gated like every viewer method, and refused
for an item the caller may not see) returns hub-relative `video` and per-sidecar `subtitles` URLs plus
`expiresAt`. A PUBLIC plane `link` verifies `HMAC(secret, "<kind>:<userId>:<itemId>[/<sidecarId>]:<exp>")` with
the shared constant-time helper, expiry first, then hands the request to the SAME `file` / `subtitle`
handlers, so Range, the catalogue lookup and the library-roots check are not duplicated. The kind and
the item are inside the signature: a link for item A cannot fetch B, and a video link cannot fetch a
subtitle. Any failure is one `403` with no detail, and every answer carries `Referrer-Policy: no-referrer`.

The TTL is `max(duration x 1.5 + 30 min, 2 h)`, capped at 12 h, with the expiry rounded UP to 15 minutes
so the URL is stable for the client cache. A film plays for hours and Range requests continue to the end,
so a snapshot-style two minutes would cut it; the exposure of a leaked link is one item, read-only.

The signing secret is minted once per install and kept in the keychain (`secretStatePaths`), never
plaintext and never re-minted over a value the keychain could not serve.

Same-origin web and native keep the authenticated path unchanged. The client asks for links only when
the page origin differs from the hub's, uses them as a plain `src` with no headers, and mints fresh ones
when less than 10 minutes remain before a playback starts or after a playback error.

## Consequences

A leaked link is a bearer for one item until its expiry; that is the price of a header-less player and
is bounded by item scope, read-only access and the TTL. The viewer's own copy of the player mirrors the
client half. One new public plane exists, so its handler is the whole gate.

Revocation (amended 2026-12-25 by [D1254](adr-1254-a-playback-link-is-served-as-the-person-it-was-minted-for-and-judged-again-on-every-request.md)):
the link carries the person it was minted for and the block is checked again on every request, so hiding
the title stops the link. A removed item stops serving at once, because the delegated file and
subtitle handlers look the item up on every request.

Rejected: shell header injection (the Electron shell rewriting `Authorization` onto media requests) works
only inside that one shell and not for the hosted PWA; MSE or blob streaming (fetch with headers, feed a
`MediaSource`) re-implements Range, seeking and container handling in JavaScript, fails for Matroska, and
holds the file in memory.

## Enforcement

`packages/addon-media-library/src/__tests__/playback-link.spec.ts` drives a real HTTP server: a valid link
serves a 206 Range with no `Authorization`; a swapped item, kind or expiry, a missing or truncated
signature, a foreign secret and an expired link are all `403`; the secret is never re-minted over a
locked one. `rn-app/__tests__/media-urls.spec.ts` pins that only a cross-origin page uses links.
