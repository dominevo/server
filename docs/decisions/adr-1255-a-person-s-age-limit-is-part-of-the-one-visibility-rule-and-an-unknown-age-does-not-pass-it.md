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
- A title with no rating, or with one the table does not hold, is NOT shown to a person with a limit, and
  neither are home videos and albums, which never have one. An administrator can show all of these to one
  person with a switch stored with the limit (`showUnrated`, off by default). This is the operator's
  decision of 25 December 2026. The switch says nothing about a known rating: above the limit it stays
  hidden. Without a limit the switch has no effect. An unknown rating is logged once per text.
- Limit and switch are changed together or one at a time. A change of one keeps the other, also when two
  administrators write at once.
- A limit that cannot be read answers like hidden titles that cannot be read: an error, 503 on the media
  planes. A stored value that is not a step stops that person alone, until an administrator sets it again.
- A hidden-title row that does not say from whom hides its title from everybody, administrators too; one
  that does not say which title refuses its person alone; one that says neither is logged and hides
  nothing. An administrator repairs the first by choosing again who may not see the title
  (`listItemBlocks` still lists it, `setItemBlocks` replaces every row it has), the second by saving that
  person's limit. One damaged row must never stop the library for the others.
- Titles outside the library (`searchElsewhere`) are not offered to a person with a limit, whatever the
  switch says: the switch is about what this library holds.
- The follow lists (`listFollowed`, `wanted`, `followEpisodes`, `calendar`) and the searches for a title to
  follow keep to the same rule for the administrator who asks (`titleRuleFor`). With any copy in the library
  out of their reach the title is. One the library does not hold has no known age: hidden under a limit,
  shown with the switch. An addon's own call has no person and reads everything.
- Subtitle search and fetch take an item id, so they ask the same rule. A call with no person behind it
  (the system's own) is not limited.

## Consequences

- With the switch off, a person with a limit sees no home video and no album.
- `listAgeLimits` tells the administrator how many movies and series have no known age, and how many each
  person can see with their limit and switch. It does not count home videos.
- "Now ready" events do not pass through this rule. The event streams give what an addon's event says to
  administrators only (`eventAs`); anybody else learns that it happened. The notification still goes to the
  targets of its notification rule and can name a title its reader cannot open (planning#1589).
- A person with a limit costs one more read of the series when episodes are listed. Nobody else does.
- An episode above its series' rating still counts in how much of the series is watched.

Rejected: **an unknown rating as "for everyone"**, because the limit would then promise something nobody
checked; the switch makes it a choice for one person. Rejected: **a second filter at the edge of the API**, because the media planes and links do not
pass through it and the counts would not agree with the lists.

## Enforcement

`age-limits.spec.ts` asks for the same rows in every way the capability offers; `plane-visibility.spec.ts`
does it for the media files, a film being sent and a link; `certifications.spec.ts` holds the table to real
ratings. `media-library-age-limit.router.spec.ts` keeps the setting with administrators.
