---
id: D1254
title: A playback link is served as the person it was minted for, and judged again on every request
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/addon-media-library/src/playback-link*.ts
  - packages/addon-media-library/src/plane-access.ts
  - packages/types/src/interfaces/data-plane-caller.ts
  - packages/types/src/utils/address-without-secrets.ts
  - packages/addon-provider-chromecast/src/devices/status-mapping.ts
---

## Context

An administrator can hide a title from a person. The lists and `getItem` respected that; the `file`,
`subtitle`, `trickplay` and `img` planes did not. They knew only "somebody is signed in", so a person
who had kept the address of a hidden title could still fetch its bytes and its pictures.

The planes now ask who is calling (`dataPlaneCallerOf`) and serve that person. A playback link
([D1147](adr-1147-a-cross-origin-video-plays-from-an-addon-signed-expiring-item-scoped-link-never-with-a-bearer.md))
does not fit: a TV or a cross-origin `<video>` sends no credential, so the hub names nobody. D1147
checked the block only when the link was made, and accepted that it then played for up to 12 hours.

## Decision

A playback link carries the id of the person it was minted for (`u`), inside the signature. The `link`
plane serves each request as THAT person, through the same handlers and the same visibility rule as the
signed-in planes, and never reads who the request says it is from. A link for a hidden title cannot be
made (`getPlaybackLinks` and a cast answer as for an unknown title), and one made earlier answers 404
from the next request on. A link without a person, or with another one, is refused with 403.

Whoever holds the whole address is let in as that person, so nobody else is shown it. A TV reports what it
plays, and everybody who sees the TV reads that in its state and in the live event stream. The driver
publishes the address without its query (`addressWithoutSecrets`): it names the file and opens nothing. A
cast session recognises its own file by that address. As a second line, `sig` is one of the parameters
`maskUrlCredentials` masks, in logs, command records and the device state a non-administrator reads.

When what is hidden from a person cannot be read, every media plane answers 503 with `Retry-After` for
every id, and logs it. It is asked before the item is looked up, so the answer says nothing about a title.

## Consequences

- Hiding a title stops a film that is playing, on a TV too: a new Range request is refused, and a response
  still being sent is ended within about ten seconds, because one request can carry a whole film. That
  costs one item read every ten seconds for each open stream. A single answer that cannot be read does not
  end it; three in a row do. What the player already buffered still plays.
- What an administrator chose is held in memory for at most 30 seconds even when no write was seen: a write
  that timed out here can land in the store later, and nothing would announce it.
- A per-person rule added later (an age limit) reaches links with no further work, because it belongs in
  the store's one visibility rule.
- Links minted before this change are refused. The app mints a new one; a cast in progress across the
  update must be started again.
- The TV's state names the file and not the person it was cast for. Which session holds a TV is the hub's
  own record; after a restart of the addon, casting the file the TV already plays is not refused as busy.
- The person's internal id is readable in the URL a TV is given. It is not a name and not a credential.
- A link whose person was deleted, disabled, or lost the Media right is refused with 403. Accounts and
  rights are read from the hub and held for 5 seconds, so a player's many requests cost one read; when they cannot be read the
  link answers 503, except that an administrator needs only the accounts. A response already being sent to that link goes on to its end.

Rejected: **a link that carries nobody** (D1147 as it was), because a title hidden during a film stays
reachable for hours by whoever holds the address. Rejected: **a table of live links** revoked when a
block is written, because it is state to keep, to restore and to expire, where the signature already
carries the one fact the check needs. Rejected: **a very short link the player renews**, because a TV
receiver is given one address and cannot renew it.

## Enforcement

`packages/addon-media-library/src/__tests__/plane-visibility.spec.ts` drives the four planes and the link
through the hub's proxy and a real listener. The handlers take the person as a required argument
(`PersonPlaneHandler`), so a media plane served without `forPerson` does not compile.

> **Amended by [D1261](./adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md), 2026-12-25:** a converted film is judged again at most ten seconds late, because the judge is another process.
