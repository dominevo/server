---
id: D1217
title: Two records of one phone become one on the next registration, references first
status: accepted
date: 2026-12-22
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/personal-device-merge.ts
  - packages/system/src/builtins/personal-devices/personal-device-service.ts
  - packages/system/src/builtins/personal-devices/phone-repoint.ts
  - packages/system/src/builtins/core-notifier/group-device-hook.ts
  - packages/addon-post-analysis/src/notification-center/device-repoint.ts
---

## Context

A registration race (fixed) left some phones with two personal devices for one
(user, installation). Removing the duplicate by hand loses what points at it:
the notifier groups and notification rules name a phone by its app target
(`dominevo-app-<deviceId>`), and the target prune drops a target that no longer
exists. Only the notification rules had a re-point, and it did not move targets.

## Decision

When a phone registers and several owned, same-kind, non-watch records carry
the same (user, installation), the registration keeps one and removes the rest
through the normal device removal path. Which one stays: the record the phone
reported from last (the app's report cycle is bound to the id it learned at
setup), then the lowest id. When no record has ever reported the choice would be
a guess that can strand the app, and nothing is merged (the registration says so
in the log). The references move with the one re-point
mechanism the container fold already uses (`repointDeviceReferences`), never a
second one: groups (`core-notifier` hook), rules, timelapse, summary and alarm
announce lists (notification centre), mutes, do-not-disturb, doorbell call
entries and paired watches (personal devices hook), and every `notify` step of
an automation or an Action that names the app target (the shared device-id
walker reads `dominevo-app-<id>` as the phone; a list naming both phones keeps
one identical notification). A mute or do-not-disturb mirror, or the doorbell
lists, that have not loaded refuse the fold after one more load attempt: not
known is not none. The order is: dry run (any
refusal, unanswered required owner or `cannot-repoint` changes nothing), move
the push registration onto the survivor, move the references, a second dry run
that must find nothing left, drop the duplicate's push row without revoking the
relay device the survivor now uses, remove the device. Between the push move
and that drop both rows share one relay device: a removal in that window drops
its row without revoking a relay device another row still holds. An interruption leaves a
state the next registration completes; the phone always holds a registration.
Only reads that answered count (an unreadable owner refuses the registration,
as before); two users on one phone and a watch are never merged.

## Consequences

The duplicate's location history, accessory reading children and per-device
settings of other addons are lost with it (the dry run reports them as
`settingsLost`); the extension credential bound to its id ends and the phone
gets a fresh one at its next registration. A phone whose report cycle still
uses the removed id learns the survivor at its next registration (push) but
reports from the removed id fail until the app is set up again.

## Enforcement

Specs: `personal-device-service.spec.ts` (order, refusals, never two users, never
a watch), `push-registration-move.spec.ts`, `phone-repoint.spec.ts`,
`group-device-hook.spec.ts`, `device-repoint-phone-targets.spec.ts`,
`device-ids.spec.ts` and `device-fold-recipes.spec.ts` (notify targets).

Left out of the fold, by name: the export engine's per-job `notifyTargetIds`
(lives at most the export's life), the Home Assistant exporter's exposed
notifier targets (the exporter's own list), outbox rows in flight, snooze
digest counters and group-post history keyed by the old target.
