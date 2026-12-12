---
id: D1171
title: A deleted rule cancels its pending deliveries, and a retry reuses its live grant
status: proposed
date: 2026-12-12
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/outbox.ts
  - packages/addon-post-analysis/src/notification-center/dispatcher.ts
---

## Context

A push relay answered 500 to every app push on a production hub, and the outbox retried
each row eight times (planning#1169). Three things were wrong at once: every retry minted a
new live-view grant (5 to 8 grants valid for 30 minutes per notification), the retry branch
wrote `lastError` and `nextAttemptAt` and logged nothing, and rows kept retrying after the
operator had deleted their rule, because deleting a rule touched only the rule store.

The alternative for the third point was to leave the rows alone and let them run out their
eight attempts. That keeps sending notifications the operator removed on purpose, to a
target that may be the very thing that is failing.

## Decision

Deleting a rule CANCELS its pending rows: they become `dead` with `lastError`
`rule-deleted`, counted and logged once per rule (`nc rule deleted - its pending deliveries
cancelled`). No new status: `dead` already means "finished, not sent", and the reason names
why. The outbox also checks at the start of every attempt whether a rule-backed row (a
detection, track, device, package or audio rule kind) still has its rule, and cancels it
with a per-row line carrying `tags: { deviceId }` if not; an unloaded rule list never
cancels (D49). Producer and system rows are never judged by it.

A retry reuses the live grant its row already carries while that grant has at least a minute
left; otherwise it revokes the old grant and mints a new one, so a row leaves at most one
live grant behind. Each retry is logged at warn, first retry then at most once per five
minutes per row.

## Consequences

A delivery already in flight when its rule is deleted may still land once; its late result
is ignored by the existing settled-elsewhere check. Action buttons still mint per send and
are not covered here.

## Enforcement

`outbox-retry-and-cancel.spec.ts` and `dispatcher-live-grant-retry.spec.ts`.
