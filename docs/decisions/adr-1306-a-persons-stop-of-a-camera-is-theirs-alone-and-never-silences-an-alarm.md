---
id: D1306
title: A person's stop of a camera is theirs alone, and never silences an alarm or a danger
status: accepted
date: 2026-12-28
applies-to:
  - packages/addon-post-analysis/src/notification-center/my-device-stop-store.ts
  - packages/addon-post-analysis/src/notification-center/my-device-stop-verdict.ts
  - packages/addon-post-analysis/src/notification-center/my-device-stop-at-send.ts
  - packages/addon-post-analysis/src/notification-center/snooze-exempt.ts
  - packages/types/src/notification/notifier-group.ts
---

## Context

Two things silence a camera. The mute is the household's: it silences the camera for everybody, and
the alarm and the camera switches read it. The snooze is a person's, but it has an end and can owe a
digest. "Not on my phone, this camera, until I say so" is neither, and either one used for it does
harm: a mute takes the camera from everybody, a snooze comes back by itself.

The camera a notification is filed under does not say what it is about. A sensor linked to several
cameras is filed under the first of them, a digest speaks for many, and a notifier group reaches the
phones of several people. A stop judged on that one camera, or on the owner of the group, silences a
water leak or somebody else's phone.

## Decision

A person can stop the notifications of one camera on their own phones, with no end time, next to the
mute (everybody) and the snooze (a time).

- **It never silences an alarm or a danger:** an alarm rule (the test the snooze uses,
  `isSnoozeExempt`), a row that announces an intrusion, a safety row (smoke, gas, water).
- **It is judged on what the row is about.** A row for several cameras is stopped when all of them
  are. A linked sensor is judged on the sensor, or on every camera that took its row.
- **A notifier group is judged member by member**, on the owner of each phone. Only the phones of the
  people who stopped the camera are left out. A phone nobody owns is never silenced.
- **`stopped` counts as settled**: nothing is owed to that member, no retry, and the row still covers
  a rule it replaces. It is never a delivery for a fallback: a fallback is judged on the primaries
  who did not stop the camera, and stays silent when all of them did.
- **What cannot be read changes nothing**: the message is delivered, and the line says so.
- **Only a signed-in person sets a stop**, for themselves, on a device that exists and that they may
  see. A device credential, a share link and a token are refused.

## Alternatives rejected

- **A snooze with no end.** It would carry a digest that never comes due, end up in the list of
  windows, and judge a group on its owner.
- **A mute with a person on it.** The alarm and the camera switches read the mute; one person's
  choice would reach them.
- **Leaving notifier groups alone.** Many rules reach a personal phone through a group, so the switch
  would look broken there.
- **Judging a group on its owner**, as the snooze does: the owner would silence the other members.
- **Treating `stopped` as delivered for a fallback.** With two primaries, one stopped and one whose
  push failed, the fallback would stay silent and nobody would get the message.
- **Dropping the camera from the rule's recipients when the row is queued.** The history could not
  say why nothing arrived.
- **Giving the cooldown back when a row is stopped.** The cooldown belongs to the rule, not to a
  person: a second row would reach everybody else twice.

## Consequences

- With a cooldown per rule, a stopped camera can use up the one another camera of that rule would
  have had for that person.
- The history says who was left out (`stoppedByRecipient`, `stoppedTargetIds`), and their inbox does
  not list the message.
- A new kind of row that speaks for several devices lists them (`coveredDeviceIds`), or it is judged
  on the device it is filed under.
- A stop goes with its camera (`device-removal-hook`).
- The snooze judges a group on its owner. This record does not change that.

## Enforcement

`my-device-stop.spec.ts`, `my-device-stop-alarm.spec.ts` (the real centre and the real panel),
`my-device-stop-group.spec.ts`, `my-device-stop-digest-rows.spec.ts`, `snooze-exempt.spec.ts`,
`notifier-group.spec.ts` and `group-notification-output.spec.ts`. That a new kind of row lists its
devices is review only.
