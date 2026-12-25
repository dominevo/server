---
id: D1255
title: A person's age limit is part of the one visibility rule, and an unknown age does not pass it
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/addon-media-library/src/visibility.ts
  - packages/addon-media-library/src/age-limit*.ts
  - packages/addon-media-library/src/certifications.ts
  - packages/addon-media-library/src/title-age.ts
---

## Context

An administrator could hide single titles from a person. A child needs the opposite: everything above an
age out of reach, in lists and in search, and also when a direct link is opened.

A rating is a text written by the board of one country (`PG-13`, `VM14`, `A`), not an age. The same letter
means different ages: `A` is for everyone in Spain and for adults only in India. The library kept the text
and not the country.

## Decision

A limit is one of six ages (`MEDIA_AGE_STEPS`: 0, 6, 12, 14, 16, 18), stored per person, set by an
administrator only. `maySee` (`visibility.ts`) is the only place that applies it, together with the titles
hidden by hand; the store applies it to rows and the browser to the index, so lists, search, counts,
shelves, the next episode, the watchlist, casts, media files and playback links all follow.

- `certifications.ts` is the one table from a rating to an age. It reads the text in its own country, which
  is now stored with it (`certificationCountry`). For a title stored earlier the country is not known, and
  a text used by several countries has the strictest of their ages.
- A rating between two steps belongs to the next one up, so a title never passes a limit its rating is above.
- An episode follows the rating of its series unless it has its own. With its own, that one decides in
  both directions, even when the series itself is out of reach.
- A title with no rating, or with one the table does not hold, is NOT shown to a person with any limit. An
  unknown rating is logged once per text.
- A limit that cannot be read answers like hidden titles that cannot be read: an error, 503 on the media
  planes. A stored value that is not a step stops that person alone, until an administrator sets it again.
- Titles outside the library (`searchElsewhere`) are not offered to a person with a limit: the hub does not
  know their rating.

## Consequences

- Videos and albums never have a rating, so a person with a limit sees none of them.
- `listAgeLimits` tells the administrator how many titles have no known age, and how many titles each
  person can see.
- A person with a limit costs one more read of the series when episodes are listed. Nobody else does.
- An episode above its series' rating still counts in how much of the series is watched.

Rejected: **an unknown rating as "for everyone"**, because the limit would then promise something nobody
checked. Rejected: **a second filter at the edge of the API**, because the media planes and links do not
pass through it and the counts would not agree with the lists.

## Enforcement

`age-limits.spec.ts` asks for the same rows in every way the capability offers; `plane-visibility.spec.ts`
does it for the media files, a film being sent and a link; `certifications.spec.ts` holds the table to real
ratings. `media-library-age-limit.router.spec.ts` keeps the setting with administrators.
