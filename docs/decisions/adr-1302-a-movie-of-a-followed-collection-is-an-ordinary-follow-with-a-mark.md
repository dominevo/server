---
id: D1302
title: A movie of a followed collection is an ordinary follow, with a mark that says why
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/addon-media-library/src/collection-*.ts
---

## Context

Following a movie collection has to follow every movie of it that is not in the
library, and the ones announced later. The calendar, the Catalogue, the filters, the age
limits and the six release notifications already work on followed movies.

The other shape was to store only the collection and to compute its missing movies when
somebody reads. It writes less, but each of those readers would have to join two lists,
"ready", "missing" and "coming" would have to be told again for a movie that has no row,
and a movie a person had stopped would come back at the next read unless a third list
said so. An unread collection would also make its movies disappear from all of them.

## Decision

A movie of a followed collection is an ordinary follow, written by the same path as one
a person pressed. Beside the collection one row per movie says why it is there: followed
by the collection (`auto`), by a person (`own`), in the library when it was seen
(`held`), or stopped by the household before (`stopped`). Only a movie that has no such
row yet is followed by itself. A movie that is followed because of one collection is
`auto` in the next one that has it too, and a person who follows it makes it `own` in all
of them. Unfollowing a collection removes the `auto` ones that are `auto` in no other, and
nothing else, so the order in which collections are stopped does not matter.

A movie the household stops while a followed collection has it is remembered as stopped,
apart from the collections: none of them follows it, also one that is followed later. Only
a person who follows the movie itself brings it back. A movie that was stopped while no
followed collection had it is not remembered, and neither are the movies that go with a
collection: following a collection follows all its missing movies. When the collections
cannot be read the stop is refused and the movie stays followed.

A list that could not be read, or that came back empty, changes nothing. A movie that
left the list, or a collection that is gone, is acted on only after two answers that
agree, at least fifty minutes apart; its follow stays, as `own` in every collection.

## Consequences

Every reader of follows works on these movies without knowing about collections. A
large collection writes many follows at once. The follows, the marks and the collection
are written in one transaction (`LibraryDb.transact`): all of them or none. What a person
may see is judged for each movie, and a count is made from the movies that person may
see, never from the stored list.

## Enforcement

`collections.spec.ts`, one case for each rule above.
