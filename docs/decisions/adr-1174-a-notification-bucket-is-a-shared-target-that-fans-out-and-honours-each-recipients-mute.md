---
id: D1174
title: A notification bucket is a shared target that fans out, and each recipient's mute wins
status: proposed
date: 2026-12-13
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/buckets/**
  - packages/system/src/builtins/personal-devices/notify/**
  - packages/types/src/notification/buckets.ts
  - packages/types/src/capabilities/notification-buckets.cap.ts
---

## Context

A rule could address one phone (`dominevo-app`, D1162) or a notifier group (D1071), but a person had no
way to say "everyone who looks after the garage" or to let an outside system post to a named audience.
The first design put a per-recipient snooze on the bucket; the operator dropped it from phase 1, and a
snooze stored on the target would also have silenced the bucket for everyone, because a target with an
owner key is the owner's personal one.

## Decision

A bucket is a stored record (`notification-buckets`), reached by rules as the derived target kind
`dominevo-bucket` (`dominevo-bucket-<id>`) owned by the addon that holds the push credential. A send
fans out to the recipients the bucket reaches (Admin: admins; Alarm and Regular: every user; a user
bucket: owner plus grantees, `*` meaning everyone), narrowed to the people who may see the
notification's camera. The recipient's own mute skips them, whatever the priority, and the skip is
logged with the phone's `deviceId` and reported as `recipient-muted` on the member outcome. A bucket
instance carries NO `TARGET_OWNER_KEY`. The sealed push carries `bid`, `bn` (the recipient's own name
for it wins), `bi` and `bc`, and the thread id is `bid`; the audio shrink keeps `bid` last. An outbox
retry re-sends only the phones that failed (in-memory delivered ledger, as for a group). A person
addresses a bucket from a rule only if `notification-buckets.usableBy` lists it for them.
`notification-buckets` is mintable into a person's token, because every method keys on
`caller.userId`; the external post is `sendMessage`, rate-limited per bucket.

## Consequences

A rule that targets both a person's phone and a bucket they belong to pushes twice: accepted, no
dedupe. The delivered ledger is lost on restart (at worst one duplicate). Delivery to
a recipient that is disabled, cannot see the camera or has no phone is skipped and logged, never
silent.

## Rules of the hand-off (operator, 2026-12-13)

- A grant to `*` (everyone) is set by an administrator only (`everyone-admin-only`); a manage grantee
  may post and rename or recolour, never change the grants (`grants-owner-only`: owner or admin).
- Grant user ids must exist (`unknown-user`); a user bucket may not take a system bucket's name
  (`name-reserved`); a non-admin owns at most 50 buckets (`too-many-buckets`).
- `list` returns a bucket's grants only to who manages it, otherwise the caller's own grant; an
  administrator's list is restricted to owned, granted, reached and system buckets. The picker lists
  the buckets `usableBy` names, on an instance that still carries no owner key.
- `clickUrl` is https only. Any poster uses priority 1..5. Posts are rate-limited per sender (burst
  20, one token per 3 s) on top of the per-bucket limit.
- A rule saved against a bucket is re-judged at dispatch: if its owner can no longer use the bucket,
  the row dead-letters with a logged reason; an unreadable answer holds it for a retry (fail closed).

## The History of external posts

Every `sendMessage` writes one record (kind `notification-bucket-posts`, class audit, 30 days): bucket
id and name, sender, title, body, priority, time and each recipient's outcome (`sent`, `failed`,
`muted`, `skipped` with a reason). `notificationBuckets.history` serves it: a person reads the posts
they sent or received with their own outcome, an administrator reads every post with every
recipient. `nc.listHistory` merges it, newest first, into the delivery History as a `system-event`
row (`ruleId` `bucket-post`, `deviceId` 0, `bucketPost` block), through `ctx.api` only; a failed read
serves the page without posts and logs it.

## Consequences (open)

Not yet shown: the admin cap read `notificationRules.getHistory` and the viewer's own-notifiers editor
(`mine: true`) do not carry bucket posts or buckets.

## Enforcement

Specs: `bucket-service.spec.ts`, `bucket-fanout.spec.ts`, `bucket-target.spec.ts`,
`nc-bucket-target.spec.ts`, `capability-scope-person.spec.ts`; the method tier and role baselines.
