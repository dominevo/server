---
id: D1123
title: Media requests are authenticated by the session header on the player source, with a short-lived path-scoped token as fallback
status: accepted
date: 2026-12-02
supersedes:
applies-to:
  - packages/types/src/interfaces/addon-data-plane.ts
  - packages/types/src/auth/user-access.ts
---

## Context

Media is served over HTTP through the hub port, behind the hub's data-plane auth. A
native player sends the session header on the player source. HLS then requests a
playlist and many child segments, and each of those requests must carry the same
authorization. Whether iOS AVPlayer propagates a source's headers to HLS child requests
is not verified yet. If it does not, a player that works on the first request fails on
the segments.

## Decision

The session header on the player source is the authentication for media requests. This
is the first choice, because it keeps long-lived credentials out of URLs. If the iOS
verification shows the header does not reach HLS child requests, media URLs carry a
short-lived token scoped to the media path of one session (for example the playlist
path). The token is minted by the hub for that session and expires with it. It is
never the session credential, and it is never placed in env or argv.

**Open verification.** On a real iPhone, play an HLS session through the native player
and confirm the header reaches the segment requests. Until that check is recorded, the
fallback is designed but not built. The P2 acceptance run is where it is decided.

## Consequences

- If the header works, no token appears in any URL and nothing changes in the hub.
- If the fallback is needed, the hub mints and checks the scoped token, and logs of
  media requests must not record the token.
- The media stream plane stays behind the hub's auth either way, so a direct URL to a
  node never serves a file.

- The hub forwards who the caller is, and a plane reads it with `dataPlaneCallerOf`: a person, a share
  link, or not known. The media-library planes serve that person and answer 404 for a title hidden from
  them ([D1254](adr-1254-a-playback-link-is-served-as-the-person-it-was-minted-for-and-judged-again-on-every-request.md)).
- **Known gap:** the planes do not check the `media` feature. A signed-in person without the Media app who
  knows an item id can still fetch what is not hidden from them.

## Enforcement

Open verification, and then review. The P2 acceptance check (a remote HEVC or MKV episode
on iPhone, with a mid-file seek) is the test that decides between the two designs.

> **Amended by [D1261](./adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md), 2026-12-25:** the token in the playlist's path is the authority on every player; the header is not relied on.
