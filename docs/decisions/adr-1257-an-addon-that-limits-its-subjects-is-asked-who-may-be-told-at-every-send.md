---
id: D1257
title: "An addon that limits its subjects is asked who may be told at every send, and no answer is nobody"
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/types/src/capabilities/notification-audience.cap.ts
  - packages/addon-post-analysis/src/notification-center/audience/**
  - packages/addon-media-library/src/audience-provider.ts
---

## Context

A library can hide a title from a person, by hand or by an age limit. Every screen of it was cut by
one rule, and a notification was not: a rule on "ready to watch" sent the title to every target it
named, and an addon that raises its own notification (D1230) had no way to say whom it concerns.

Checking in the raising addon does not close it. The addon judges when it raises, the hub sends
later (a hold, a retry, a grouped summary), and only the hub knows who stands behind a target: the
members of a group, a target that changed hands, a speaker nobody owns.

## Decision

The addon that owns a subject judges it, and the notification centre asks at every send. A raise
carries `subject: { ids }`; an addon event carries the same beside its payload, never in it. An addon
whose manifest names `notification-audience` answers `whoMaySee({ ids, userIds })` with the people
who may see ALL the ids. The asked addon is the one the hub recorded itself (the caller stamp of the
raise, the stamped source of the event), and it answers only a call stamped by the centre.

- **No answer is nobody.** An error, an unread roster or list of people, or an answer later than 5 s
  sends nothing and is asked again with the outbox's backoff, on a sent-once group too. When the
  attempts run out the row is erased. An unknown id, or no subject from an addon that names the
  capability, is final at once.
- **A person, not a target.** A target is judged by its owner, a group member by member. A target
  nobody owns reaches whoever is near it, so it gets only what EVERY person of the hub may see.
- **A refused row is erased**, not marked: its tombstone keeps the dedup and no words. The
  people allowed are frozen on the row, and the inbox and the history show it to them only. The
  administrators' history names no reader, so it shows such a row without its words.
- **No exception for administrators**: the library has none.
- **A grouped summary is about everything in it**: a person barred from one title does not get it.

## Consequences

- An addon that names the capability must send a subject with every raise and event, or it is silent.
- A summary dropped whole also drops the titles the person may see. Judging before the grouping
  would split one summary per person; not done.
- A person reads a shared target's notification only when nobody is limited: one limit in the house
  silences the hall speaker for every such title above it.
- The rows of a hub that updated only one side fail closed: ids with nobody to answer are not sent.
- Not covered: a target with an owner that others can read too (a chat channel a person linked) is
  judged by its owner; the readers a raising addon wrote on its own artifact stay on it.

## Enforcement

`audience-centre.spec.ts` (each gate named with the spec that fails without it), `age-limits.spec.ts`
(the library's rule), `caller-stamp-spoof.router.spec.ts` and `caller-stamp.spec.ts` (the stamp).
