---
id: D1222
title: A person has a durable notification inbox, one row per person and notification, written when a row is really sent
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/inbox/**
  - packages/addon-post-analysis/src/notification-center/nc-durable-record-kinds.ts
  - packages/types/src/capabilities/notification-own-history.cap.ts
---

## Context

`notification-own-history.getOwnHistory` (planning#1344) answered by scanning the outbox for the
person's targets. The outbox is the record of DELIVERY: one row per (rule, dedup reference, target),
kept 7 days, owned by the delivery pipeline. Asked to carry a person's own state it could not: a read
or deleted flag per person, an unread count, search over the words, periods past 7 days, and one row
per notification (two phones of one person were two rows, a group delivery and a direct one were two
rows). Bolting those onto outbox rows would have given the delivery record a second owner, and a
count taken by scanning is exactly the aggregate D447 forbids on a schedule.

## Decision

The outbox stays the only truth for delivery. What a person SAW lives in its own durable record kind,
`inbox`, one row per (person, notification), keyed `<userId>|<id>`, with `id` a keyed digest of
`<ruleId>:<dedupRef>` (the outbox id without its target). Rules:

- **Written when a row is really SENT** (`isReallySent`: `sent`, not `groupedInto`, not `replacedBy`;
  rendered words are not required, a row without them reads as the History always read it: the system
  event, the label, the class), for each person its target reaches: the owner of an app target, or
  every owner of a member of a notifier group. The live hook (`NcOutbox.onSent`) and the reconcile
  use the same predicate. A row reaching a person both ways keeps the group; media and sources are
  unioned; read state, words and fire time are never reset by a later delivery.
- **A partial target catalog loses nothing (D49).** `listTargets()` can be partial when a holder cannot
  be read (`unreadableTargetHolders`). The reconcile reads the catalog ONCE per pass; when a holder is
  unreadable, or the catalog is empty next to rows to credit, it credits what resolves but does NOT move
  its watermark and logs a warning, so a row whose target was missing is read again once the holder
  answers. A sent row that reached no person is logged with its `deviceId` (a warning when the catalog
  was partial, a debug line when whole: an unowned webhook is normal). The group-post pull follows the
  same rule for its own watermark.
- **The live write is retried without a restart.** The reconcile repeats every 10 minutes (never
  overlapping itself); the id key behind the row ids is a constructor dependency, so the boot backfill
  does not wait for the capability to be registered.
- **A delivery reference outlives the delivery index.** `inbox-refs` maps `<userId>|<dlv_ref>` to the
  inbox row, written when the row is recorded (every device of one person has its own reference, all
  resolving to the one merged row) and removed with the row: a delete, the horizon, the cap, a removed
  person or device. `getOwnEntry({ ref })` answers from it for the row's whole life and falls back to the
  delivery index; the key carries the person, so another person's reference is nothing.
- **A group post's push carries a reference per receiving person, and the post is saved before the push.**
  The group's delivery (`core-notifier`, `deliver(..., { openInApp: true, beforePush })`, asked only by an
  external post) mints one `dlv_` reference per app member that has an owner, hands the set to `beforePush`,
  which saves the post with every member `pending` and its reference, and only then pushes each member with the
  `open` that names it (`notifications`, `delivery:<ref>`); the outcomes update the same record. If the save
  fails the push goes out without `open` and a warning is logged; if the delivery throws the provisional post is
  removed. The inbox pull credits the owner of every member that may have received the push (`sent`, or
  carrying a reference while `pending` or `failed` after the hand-off) with that member's reference in the same
  write; a member refused or skipped before the hand-off has none and gets no row. So a reference resolves
  through `inbox-refs` for the row's whole life, also after a restart between the save and the final update. An
  authored link wins and mints nothing; a member that is not an app has no reference. No second registry:
  `inbox-refs` is the only place a reference resolves.
- **The timeline's notification text is a pointer, not a scan.** `getOwnTrackTexts({ deviceId, trackIds })`
  (1..200) answers the caller's newest row per track of one camera: `inbox-refs` also holds
  `<userId>|track:<deviceId>:<trackId>` -> the newest row's id (the inbox kind is at its eight indexes, and a
  keyed read needs none), written with the row, healed by a later write, removed with the row only when it names
  that row. Two keyed reads however many tracks (proved by `EXPLAIN`); another person's track, a deleted row and a
  track without a row are absent; a failed read throws.
  Pointers exist only for rows written by this version; this ships in the same publish as the inbox itself, so
  no hub holds older inbox rows and no migration is needed (the first-start backfill goes through the same write
  and creates them). Deleting the newest row of a track leaves the track without a text: an older row is not
  promoted. The method returns only the caller's own notifications, also for a camera they can no longer open.
- **A delete is a tombstone** (`inbox-tombstones`, same transaction family): the reconcile and the
  first-start backfill never bring a deleted row back. The first start's time is persisted once
  (`inbox-first-start`, before the first pass); rows and posts created at or before it arrive READ,
  whoever pulls them and however long the catalog stays partial, and nothing newer ever does.
- **External group posts** are pulled over the `notificationGroups.history` RPC at boot, every
  reconcile and on a read, with a watermark, idempotent by post id, for the owners of the members that
  took them (as they are in the catalog now: a person is credited for a post only through a target they
  own that took it, so one who joined a group in the last minutes receives nothing from before their
  device was a member, and the 30-minute overlap re-reads the recent posts for them). The pull pages
  newest first until the window is covered. A read's pull is coalesced (one in flight, at most every
  15 s, waited for at most 3 s): a slow or failed pull is logged and the list answers without the posts.
  The unread count makes the same pull, so the badge and the list agree.
- **A person's calls act on their own copy.** The caller is stamped, never an input. An id that is not
  the caller's is "not found", never "forbidden". Device credentials hold the cap read-side only.
- **Every read goes through a declared index.** Eight indexes, each starting with `userId` and ending
  with `createdAt`; the planner takes the largest declared set of the requested equality filters and
  judges the rest (and the text search) on each row read. The cursor is a position in the total order
  (`createdAt`, `id`) tied to the filters and the order it was issued for; a cursor of THIS format issued
  for other filters or another order is refused by name, while one of another FORMAT (an older release's,
  or no cursor at all) lists from the top rather than failing a person who held a page across an update.
  A scan that reaches its bound with nothing matched answers an empty page WITH a cursor from the last
  row scanned, so a search never ends early.
  A page completes the millisecond it ends in before it cuts, so a tie is never a hole or a repeat.
- **A read that fails throws.** Unread that could not be counted is an error, never 0 (D393).
- **Retention:** 35 days and the newest 5000 per person, pruned on a schedule; a removed person's rows
  go, only when TWO separate reads of the user list agree the person is absent (never on an empty or
  failed list, D49); a removed camera's rows go through the device-removal hook (envelope `deviceId`, D865).

There is no subtitle: a notification carries a title and a body, and the inbox keeps exactly those.

## Consequences

A second write path exists next to the outbox, so a send can finish before its inbox write: the reconcile
is what makes it durable, and it must stay idempotent. A partially failed group send credits every
owner of a member (the catalog, not the per-member outcome, decides who a group reaches). `actions`
are not on an entry: the delivery index keeps action codes for 24 h only. The media of a row
come from the delivery's own attachment record (`payload.attachments`: kind, crop, artefact id), so a late
reconcile has them after the delivery index forgot the delivery; a row sent before that record existed falls
back to the index, and without it has none. A file recorded with no artefact id was never stored: it is
left out and logged once per row. The reference opens for the readers the hub store named at the send (the
owners of the target); while the index holds the delivery a person it was not registered for gets none, and
past its 24 h the target's owners now are taken as those readers. A reference opens only while the artefact
lives in the store. A sent row that is only reconciled after the
reconcile's 30-minute overlap, with a fire time older than that, is not seen again. The outbox backs
off from 5 s, doubling to a 300 s cap over 8 attempts, so it waits 5+10+20+40+80+160+300 = 615 s
before counting the attempts' own duration and the initial hold; 30 minutes bounds that with room.
A reference is written only when its record is missing, so a pass over unchanged rows writes nothing.

## Enforcement

Specs: `person-inbox.spec.ts` (paging over every filter and both orders with equal milliseconds, tombstone,
read survives a re-delivery, prune), `inbox-center.spec.ts` (two devices one row, group plus direct,
dead/folded/replaced not listed, reconcile and backfill, group posts, another person's id), and
`person-inbox.sqlite.spec.ts` (`EXPLAIN` of the prepared statements on real SQLite, the track texts included). Also covered: a
partial catalog, the periodic reconcile, the two-read user sweep, group-post paging and coalescing, search
by case and accent, references by id and ref across people, and an old cursor. The records guards
(`check-records-no-unindexed-where`, `check-records-index-served`) read the kind's literal `indexes`.
