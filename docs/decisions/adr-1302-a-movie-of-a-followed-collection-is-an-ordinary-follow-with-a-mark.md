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
by the collection (`auto`), by a person (`own`), or in the library when it was seen
(`held`). Only a movie that has no such row yet is followed by itself, so one that
somebody stopped stays stopped. Unfollowing the collection removes the `auto` ones that
no other followed collection has, and nothing else. A list that could not be read, or
that came back empty, changes nothing. A movie that left the list, or a collection that
is gone, is acted on only after two answers that agree, at least fifty minutes apart.

## Consequences

Every reader of follows works on these movies without knowing about collections. A
large collection writes many follows at once. The mark and the follow are two rows, so
they are written together and a follow that is missing is read as "stopped". What a
person may see is judged for each movie, and a count is made from the movies that person
may see, never from the stored list.

## Enforcement

`collections.spec.ts`, one case for each rule above.
