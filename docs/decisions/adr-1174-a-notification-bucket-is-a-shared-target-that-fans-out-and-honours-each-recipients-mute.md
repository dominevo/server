---
id: D1174
title: A notification bucket is a shared target that fans out, and each recipient's mute wins
status: proposed
date: 2026-12-13
supersedes:
applies-to:
  - packages/addon-provider-personal-devices/src/buckets/**
  - packages/addon-provider-personal-devices/src/notify/**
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
dedupe. The delivered ledger is lost on restart (at worst one duplicate). Posts made through
`sendMessage` are not yet in the notification History (it is derived from rule deliveries): a later
change adds an NC-side write.

## Enforcement

Specs: `bucket-service.spec.ts`, `bucket-fanout.spec.ts`, `bucket-target.spec.ts`,
`nc-bucket-target.spec.ts`, `capability-scope-person.spec.ts`; the method tier and role baselines.
