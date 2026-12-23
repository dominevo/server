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

- **Written when a row is really SENT** (`isReallySent`: `sent`, the dispatcher rendered words, not
  `groupedInto`, not `replacedBy`), for each person its target reaches: the owner of an app target, or
  every owner of a member of a notifier group. The live hook (`NcOutbox.onSent`) and the boot reconcile
  use the same predicate. A row reaching a person both ways keeps the group; media and sources are
  unioned; read state, words and fire time are never reset by a later delivery.
- **A delete is a tombstone** (`inbox-tombstones`, same transaction family): the reconcile and the
  first-start backfill never bring a deleted row back. The first start backfills the outbox's kept rows
  as READ.
- **External group posts** are pulled over the `notificationGroups.history` RPC on read and at boot,
  with a watermark, idempotent by post id, for the owners of the members that took them. A failed pull
  serves the inbox without them and logs a warning.
- **A person's calls act on their own copy.** The caller is stamped, never an input. An id that is not
  the caller's is "not found", never "forbidden". Device credentials hold the cap read-side only.
- **Every read goes through a declared index.** Eight indexes, each starting with `userId` and ending
  with `createdAt`; the planner takes the largest declared set of the requested equality filters and
  judges the rest (and the text search) on each row read. The cursor is a position in the total order
  (`createdAt`, `id`) tied to the filters and the order it was issued for; any other is refused by name.
  A page completes the millisecond it ends in before it cuts, so a tie is never a hole or a repeat.
- **A read that fails throws.** Unread that could not be counted is an error, never 0 (D393).
- **Retention:** 35 days and the newest 5000 per person, pruned on a schedule; a removed person's rows
  go; a removed camera's rows go through the device-removal hook (envelope `deviceId`, D865).

There is no subtitle: a notification carries a title and a body, and the inbox keeps exactly those.

## Consequences

A second write path exists next to the outbox, so a send can finish before its inbox write: the reconcile
is what makes it durable, and it must stay idempotent. A partially failed group send credits every
owner of a member (the catalog, not the per-member outcome, decides who a group reaches). `actions`
are not on an entry: the delivery index keeps action codes for 24 h only.

## Enforcement

Specs: `person-inbox.spec.ts` (paging over every filter and both orders with equal milliseconds, tombstone,
read survives a re-delivery, prune), `inbox-center.spec.ts` (two devices one row, group plus direct,
dead/folded/replaced not listed, reconcile and backfill, group posts, another person's id), and
`person-inbox.sqlite.spec.ts` (`EXPLAIN` of the prepared statements on real SQLite). The records guards
(`check-records-no-unindexed-where`, `check-records-index-served`) read the kind's literal `indexes`.
