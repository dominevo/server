---
id: D1300
title: A notification that is on by default is given once, as a saved choice
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/addon-media-library/src/notifications/releases/release-seed.ts
---

## Context

The six release kinds of Media were off for everybody, and no administrator knew they
were there. They had to be on by default for administrators, on their own phones.

The short way is a default at read time: a rule nobody saved counts as on, and its
empty list of phones means "all of mine". Both halves fail. An empty list already
means that nothing is sent, for every rule of the hub, so the same stored value would
mean two things. And the default never ends: a deleted rule is a rule nobody saved, so
it is on again, and a new phone starts to receive what its owner had left behind with
the old one.

## Decision

A default is WRITTEN, once per person and kind, as the choice the person would have
saved: on, with their phones named by id. From then on it is an ordinary rule. A mark
apart from the rule says that it was given, or that the person had already chosen, and
outlives the rule. Nothing is written while the people, the phones or the stored rules
cannot be read, and a list of phones is believed only when two looks agree. At the send
there is no default: a rule without a phone sends nothing.

## Consequences

A rule deleted before the marks existed left no trace, so it is given once more. One
small row per administrator and kind stays until the person is removed. Who changes
phone chooses the new one by hand. A kind that is added later is given to everybody who
is owed it only if it is added to the list of the seeder, and touches no other kind. The
first message must not tell what is old: a kind that remembers what was told starts from
the moment it is given.

## Enforcement

`release-seed.spec.ts`. That another addon does not add a default at read time is review
only.
