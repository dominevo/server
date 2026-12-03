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
   kind + title + year (and pinned ids once known). TVmaze (series) is keyless and on
   by default. TMDB (movies and series) is on only when the operator pastes **their own**
   API Read Access Token (`tmdbToken`, a `password` field kept in the keychain), created
   on their own TMDB account with a short guide shown in the settings. No project key
   ships in the code. TMDB's attribution is shown by the app. A token TMDB rejects (401)
   is logged once per scan and the provider is left alone until the next scan.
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
- Amended 2026-12-03: TMDB uses the installation's own token with an in-settings guide;
  the shipped project key is reversed by operator decision (keys are created by each
  user). A fresh install has movies without online metadata until a token is set.
- Amended 2026-12-03: the online providers are TMDB, TVmaze (keyless), TheTVDB v4, OMDb,
  AniList (keyless, anime only) and Fanart.tv (pictures only, never identifies by title;
  enrich takes only a still-empty poster or fanart from it, by the ids earlier steps
  settled). Every key is the installation's own (`password` settings, keychain); a key is
  sent as a header or a login body, except OMDb which accepts it only as a query
  parameter, so no OMDb error or log line ever carries its URL. The default order is
  local, arr, tmdb, tvmaze, tvdb, omdb, anilist, fanart; a keyed step is on only when its
  key is set, AniList only with its switch, and an order saved by an earlier default
  (`local,arr,tvmaze` with or without `tmdb`) means this default. A provider identifies
  only an unambiguous title (one exact match), otherwise the field is left to the next step.
- Rejected: a Dominevo cloud proxy holding a project key (a service to run for no gain).
- Rejected: a separate metadata addon now (a process and a cap for one consumer);
  a keyless scraper of public web pages (fragile and against the sites' terms).

## Enforcement

Specs in `packages/addon-media-library`: a library with no arr configured yields
posters, overview and grouping from sidecars; the chain order per field; a pinned
identify survives a rescan. Review only for the rest.
