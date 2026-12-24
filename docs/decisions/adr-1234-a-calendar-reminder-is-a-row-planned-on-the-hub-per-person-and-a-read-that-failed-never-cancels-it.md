---
id: D1234
title: A calendar reminder is a row planned on the hub, per person, and a read that failed never cancels it
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/capabilities/calendar-notifications.cap.ts
  - packages/types/src/capabilities/calendar-source.cap.ts
  - packages/system/src/builtins/calendars/calendar-reminder-engine.ts
  - packages/system/src/builtins/calendars/calendar-reminder-plan.ts
  - packages/system/src/builtins/calendars/calendar-reminder-ledger.ts
  - packages/system/src/builtins/calendars/calendar-reminder-exceptions.ts
  - packages/system/src/builtins/calendars/calendar-notify-store.ts
  - packages/system/src/builtins/calendars/calendars-checked-read.ts
  - packages/system/src/builtins/calendars/calendars-edit-reminders.ts
---

## Context

The hub aggregates calendars from several sources and had no reminders. Three things
shaped the design.

A source's `listEvents` answered an empty list both for "nothing in the window" and for
"the request failed". A reminder planned from such a read would be cancelled by the first
network error.

The first contract had one household rule with recipient groups and defaults for new
people. It was replaced before it shipped: who is reminded of what is a personal choice,
and a default that subscribes a new person to someone else's calendar is a notification
nobody asked for.

Most sources cannot store a reminder on an event (a schedule, an imported table, a
calendar that only accepts new entries), so "the event's own reminders" cannot depend on
the source.

## Decision

**Every person has their own rule** (`calendar-notifications`: `getMine` / `setMine`, and
`listAll` / `setFor` for an administrator): reminders on or off, the calendars they follow
with the default reminders for each, their all-day time, a mute, and where it is sent. A
person with no rule follows nothing.

**What fires** for a person who follows the calendar: the event's own `reminders` when it
has them, else the person's default for that calendar; an empty list is nobody. An all-day
event has one reminder at the person's all-day time, whatever its `reminders`, unless the
event says `allDayReminder: false`. A source that stores popup reminders declares
`storesReminders` per calendar and receives them; for every other calendar, and for
`allDayReminder` always, the hub keeps the choice beside the event (`reminder-exceptions`)
and overlays it on what it serves.

**A reminder is a ledger row**, keyed by person, calendar, event (the series for a
recurring one), occurrence start and offset. The row carries a frozen copy of what the
notification says. Planning (`sync`) and handing over (`fire`) are separate passes:

- Planning reads the sources through `listEventsChecked`, which names every calendar it
  could not read. A row whose calendar was not read completely is left alone. A row whose
  event is missing from a complete read is cancelled on the SECOND such read, or on the
  first when the event was just written through the hub. A rule that cannot be read ends
  the pass.
- Handing over reads only planned rows that are due and raises them through
  `notification-send` under the row's key, from the frozen copy, no earlier than a minute
  before they are due. A raise that was not stored or was rate limited leaves the row
  planned; the same key is raised again. A row more than 15 minutes late is dropped, and
  the drop is logged. Turning reminders off or unfollowing cancels at the next plan; a
  mute is judged when the reminder is due.
- A row that was handed over is never planned again: its key is spent, also when the
  person later moves their all-day time (the all-day key carries no time).

Log lines name the row key and the person's id, never a title, a place or a calendar.

## Consequences

- A source without `listEventsChecked` has all its calendars reported unread: its
  reminders are planned only once it implements the checked read.
- A followed calendar whose source is not running keeps its planned rows and fires them
  from the frozen copy, even if the event was meanwhile changed at the source.
- An event deleted at the source can still remind once if it was due between the two
  reads that confirm it gone (planning runs every 2 minutes for the next 3 hours).
- A choice kept for an event that was deleted at its source is not pruned.
- Resetting a stored event's reminders to the calendar default on a source that also
  holds e-mail reminders drops that event's e-mail overrides; editing the popup list
  keeps them.
- The engine depends on `notification-send` (D1231 and the outbox before it): its limits
  (per day, per ten minutes, the wait queue) bound how many reminders reach a person.

## Enforcement

`packages/system/src/builtins/calendars/__tests__/calendar-reminder-engine.spec.ts`
(each guard above has a case that fails without it), `calendars-checked-read.spec.ts`,
`calendars-edit-reminders.spec.ts`, `calendar-notifications-provider.spec.ts`, and the
checked-read specs of each source. No guard script: review only for a new source that
answers "empty" for a failed read.
