---
id: D1125
title: The media library stands alone; the arr apps are one optional source, and metadata is a per-field chain
status: accepted
date: 2026-12-02
supersedes:
applies-to:
  - packages/addon-media-library/src/**
---

## Context

D1120 made `addon-media-library` read its catalogue from the arr apps (series and
movie managers) plus an ffmpeg probe. Plain folders (`folderRoots`) were added as a
second source, but only the file name feeds them: title, year and SxxEyy. With no arr
configured the library is a bare file list: no poster, no fanart, no overview, no ids,
and the image plane can only fetch from an arr. The operator requires the library to
work on its own (2026-12-02).

## Decision

The arr apps are one optional source among peers; the library never requires one.
Every item's metadata is resolved per field by a fixed chain, first answer wins:

1. **Local sidecar files** next to the media, in the common media-center convention:
   `tvshow.nfo` / `movie.nfo` / `<episode>.nfo`; `poster.jpg|png`, `folder.jpg`,
   `fanart.jpg`, `seasonNN-poster.jpg`, `<episode>-thumb.jpg`. No network.
2. **The arr app**, when the item came from one.
3. **Online metadata providers**, in an operator-ordered list, each identifying by
   kind + title + year (and pinned ids once known). No operator key is ever required:
   TVmaze (series, keyless) and TMDB (movies and series) with the **Dominevo project
   key** shipped in the addon, as media servers commonly do; TMDB's rate limit is per
   client IP, so hubs do not share a quota. An operator's own TMDB key is an optional
   override (`password` field, keychain). The app shows TMDB's required attribution.
   The project key is a public client identifier, not a secret: it grants read access
   to public data only and is replaced by an addon release if revoked.
4. **The file name.** Episode stills with no image anywhere are grabbed from the file
   by ffmpeg (#886 item A).

Remote images are fetched once and cached on disk by the image plane, whatever step
named them. An admin can **identify** an item: choose another provider match or pin
provider ids; the pin is stored per item and survives rescans. Series grouping without
an arr is the series folder (or its NFO); seasons come from `Season NN` folders or the
SxxEyy in the name.

Providers are an internal interface of `addon-media-library`, not a capability: no
other addon provides metadata today. A `media-metadata-provider` collection cap is
added when a second addon needs to.

Acquiring files stays outside the library: it reads what lands on disk, whoever put it
there.

## Consequences

- The library is useful with zero external services: folders + sidecars + file names,
  and stills from ffmpeg.
- A wrong online match is fixable per item; without the identify action it would be
  permanent, so identify ships with the provider, not later.
- The default order is local, arr, online, so a local NFO now overrides the text an arr app gave, and series titles are sent to TVmaze (only to fill a field still empty after the earlier steps).
- A durable pin store (`media-library:pins`: item, source, tvdb/tmdb/imdb ids) holds ids that come from outside the catalogue sources. Enrich asks it after local files and the arr app and before any online lookup, and a provider that can look an id up is asked for that id instead of a title guess. A rescan never clears it. The Plex import writes source `plex`; the admin identify writes `manual`, which wins over `plex`.
- The Plex import is a one-shot, re-runnable admin action (preview, then run), not a link: no Dominevo-to-Plex write, no poll. Progress goes through the same newer-wins write as the viewer, on Plex's own `lastViewedAt`, so a re-run changes nothing and a newer Dominevo position survives.
- The cap gains admin methods (`searchMatches`, `identifyItem`), a framework change
  that ships in the server closure.
- Rejected: a per-user key (TMDB does not need one, and it makes a fresh install
  bare); a Dominevo cloud proxy holding the key (a service to run for no gain while
  the key reads public data only).
- Rejected: a separate metadata addon now (a process and a cap for one consumer);
  a keyless scraper of public web pages (fragile and against the sites' terms).

## Enforcement

Specs in `packages/addon-media-library`: a library with no arr configured yields
posters, overview and grouping from sidecars; the chain order per field; a pinned
identify survives a rescan. Review only for the rest.
