---
id: D1230
title: "An installed addon raises its own notification through ONE door (`notification-send`): the caller is the transport's stamp, the row is keyed by the addon's occurrence key, and its words are frozen and sent verbatim"
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/types/src/capabilities/notification-send.cap.ts
  - packages/addon-post-analysis/src/notification-center/raise/raise-row.ts
  - packages/addon-post-analysis/src/notification-center/raise/provider.ts
  - packages/addon-post-analysis/src/notification-center/raise/recipients.ts
  - packages/addon-post-analysis/src/notification-center/raise/limits.ts
  - packages/addon-post-analysis/src/notification-center/raise/addon-state.ts
---

## Context

An addon that owns its own subject (a calendar entry, a finished job) had two ways to reach a
person, and both were wrong for it. A notification rule needs a device or a system event behind it
and renders its text from templates, so the addon's subject had to be disguised as an event and its
words passed through a template pass that evaluates `{{placeholders}}`. Calling a notifier directly
skips the outbox: no retry, no snooze, no mute, no history, no inbox row.

Posting to a notifier group (`notification-groups`) was considered and rejected: it has no queue,
and it is `caller: 'required'`, which refuses an addon. Stamping `notification-rules` was rejected
too: it is a session capability, and the stamp would touch every admin method on it.

A first design let a `target` recipient narrow a group to some of its members. The operator ruled
that each person gets their own notification, so nothing narrows a target and the audience field
was removed before any consumer existed.

## Decision

An addon notifies people only through the system singleton `notification-send` (`raise`, `cancel`),
provided by the addon that owns the outbox.

- **Who raises is the transport's `callerAddonId`**, never an input field: the capability is in
  `CALLER_STAMPED_CAPABILITIES` and `ADDON_KEYED_CAPS`, so a grouped runner arrives with the addon
  id it acts for. A call without a stamp is `refused: caller-required` for every recipient.
- **A raise is keyed by (addon, occurrence key, target).** Raising the same key again answers
  `duplicate` and the first words stand. `cancel` takes the caller's own keys only; another
  addon's key is `not-found`.
- **The words are the addon's, frozen on the row and sent verbatim.** The addon localises; the
  centre keeps the `translations` entry in the hub's language, else `title` / `body`. A
  placeholder in them is text.
- **A recipient is a target or a person.** A person is their PERSONAL DEVICES: the enabled
  targets they own of the app's kind (`DOMINEVO_APP_TARGET_KIND`), one row each; a person with
  none is `refused: no-target`. Amended 2026-12-24 (planning#1574): it was every enabled target
  they own, and an administrator owns the speakers, the messaging targets, the e-mail and the
  groups, so one reminder left 22 times. Those are reached only when named by id.
- **A question the hub could not answer is `failed`, never a refusal and never a send**: a partly
  read target catalogue, an unreadable media row, unreadable stored rows behind the limits. The
  caller raises the same key again. A person whose known targets could be read is queued on
  those and still answered `failed` once, because a holder that did not answer may own more.
- **A raise carries a window.** `notBefore` holds it (at most 24 h: the outbox reloads only recent
  rows); `notAfter` (default: due time + 24 h) is checked before every attempt and when a retry is
  scheduled. Past it the row ends `dead` with `too-late`, or `sent` with the unreached members
  named when a group was already partly reached.
- **Snooze and a disabled target apply as they do to any row**, and a raised row they stop is
  marked `suppressed` so the inbox skips it and history says why. The per-rule opt-out does not
  apply: no rule stands behind a raised row.
- **An addon has an allowance**: 30 rows per 10 minutes, 10 per 10 minutes and 60 per day for one
  target, 200 waiting. Only a newly queued row counts, and its place is taken before the write so
  two raises at once cannot share the last one. Over it: `refused: rate-limited` with
  `retryAfterMs`, one warning and one administrator alert per window. The numbers are a first
  proposal, not a measurement.
- **The day of a target is the day that ENDS when a row is due** (now, or the `notBefore`), not
  the day it was queued in: a row due at D is refused when 60 rows of the addon are already due
  at that target in the 24 hours up to and including D. Rows due after D do not count against
  it. Counting by queue time was the first design: 60 reminders scheduled for tomorrow then
  refused today's immediate notifications for a day. Counting every 24 hours around D was the
  second: 60 reminders held for 23 hours then made an immediate raise wait 47 hours. The price
  of the one-sided day is accepted: rows raised later but due earlier can fill the day before a
  full one, so a span of 24 hours can hold up to 120. `retryAfterMs` is the first moment a row
  due then would be accepted, rows that come due meanwhile included. After a restart the
  counters are seeded from the stored rows by the same moment, read two days back, once per
  addon.
- **The two 10-minute windows count what leaves at once, not what is scheduled.** A row held by a
  `notBefore` ahead of the raise is outside them, so an addon that schedules a day of reminders
  in one pass is not refused the eleventh. It still counts in the day it is due in at its target and in
  the 200 waiting. Counting such a row in the window it will LEAVE in was rejected for now: it
  needs the limits to know every due time, and the day and waiting caps already bound the burst.
- **A row whose addon was removed is not sent** (`source-unavailable`), but only on a definite
  answer: the roster listed the addon when it raised, a fresh read answered without it, and a
  read at least 60 seconds later still does. Two reads taken together were the first design and
  confirmed nothing. A restart, an update, a crash or an unreadable roster still sends.

## Consequences

- A raised row is a new outbox record kind (`addon-raise`) with `deviceId` 0: every place that
  switches on the kind (category, content metadata, snooze subject, history) names it.
- Media is named by artifact id and checked at raise: stored, committed, owned by the caller and
  readable by each recipient. The artifact store is not caller-stamped, so the owner is a claim:
  this stops mistakes, not a hostile addon. A file gone at send time is left out and logged.
- `category` is `home`, `media` or `system`; `alarm` is not offered because it bypasses snooze.
- The hub has no "addon switched off" state today, only removal; an addon that is merely stopped
  keeps its waiting rows.
- The removal is looked for ahead of a row's due time: while a raised row waits, the centre's
  drain tick reads the roster for its addon, at most once per 65 seconds, and notes the first
  absence and its confirmation. A row due more than about two minutes after a removal is not
  sent; one due inside those two minutes may still be. A read that fails changes nothing, and no
  waiting raised row means no read. Looking only when a row is attempted was the first design:
  the first row due after a removal was then always sent, even days later.
- A held row is outside the burst windows whatever its hold, so `notBefore` one second ahead
  takes an addon past them: what then bounds it is 60 due in the day ending at each row at one
  target (up to 120 in one span of 24 hours) and 200 waiting.
- A raise and a cancel of one key of one addon never run inside each other: the provider takes
  them one at a time per key, so a cancel that arrives while a raise is planning or writing the
  rows of its targets waits for all of them and never answers `cancelled` for a row that is sent afterwards,
  and a raise that arrives while a cancel is writing waits for it and is then new. Work on a key
  waits only for work that began before it, and a raise that throws frees its key. A store write
  that never answers holds its key for good; no timeout was built.
- A raise is a duplicate for as long as its row is stored, whatever its age. A key whose row has
  been deleted is new again.
- The capability ships in the server closure; a consumer addon works only against a hub that
  already has it.
- Buttons on a raised notification are not part of this decision. The row freezes the addon and
  the occurrence key, which is what a later tap would be routed back by.

## Enforcement

- `raise-rows-outbox.spec.ts`, `raise-rows-dispatcher.spec.ts`, `raise-provider.spec.ts`,
  `raise-limits.spec.ts` and `raise-addon-state.spec.ts`, each with the gate whose removal fails it
  named in its header.
- `caller-stamp.spec.ts` and `caller-stamp-spoof.router.spec.ts` pin the stamp for the capability.
- Nothing stops an addon from calling a notifier directly: review only.
