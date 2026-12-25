---
id: D1234
title: A calendar reminder is a row planned on the hub, per person, and a read that failed never cancels it
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/capabilities/calendar-reminder-settings.ts
  - packages/types/src/capabilities/calendar-source.cap.ts
  - packages/system/src/builtins/calendars/calendar-reminder-engine.ts
  - packages/system/src/builtins/calendars/calendar-reminder-plan.ts
  - packages/system/src/builtins/calendars/calendar-reminder-ledger.ts
  - packages/system/src/builtins/calendars/calendar-reminder-exceptions.ts
  - packages/system/src/builtins/calendars/calendar-notify-store.ts
  - packages/system/src/builtins/calendars/calendars-checked-read.ts
  - packages/system/src/builtins/calendars/calendars-edit-reminders.ts
  - packages/system/src/builtins/calendars/calendar-rule-source.ts
  - packages/addon-provider-homeassistant/src/ha-calendar-source.ts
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

**Every person has their own rule**: reminders on or off, the calendars they follow
with the default reminders for each, their all-day time, a mute, and where it is sent. A
person with no rule follows nothing. It is the calendars' `reminders` kind of notification
rule (one per person), read and saved through `app-rules`, which decides who may see and
change it (D1244). The capability it first had of its own is gone.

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
  could not read. Every calendar is read on its own, four of a source at a time, each with
  its own timeout: a slow calendar is unread alone. A row whose calendar was not read
  completely is left alone. A row whose event is missing from a complete read is cancelled
  on the SECOND such read, or on the first when the event was just written through the
  hub. A read of the rules that fails ends the pass; a stored row that is not a rule
  leaves that person's plan as it is.
- **A source that is not connected says so.** It still lists its calendars, each with
  `readBlocked`, and reports them unread; it never answers an empty list for a connection
  it does not have. The sources are asked what they list only when a calendar came back
  unread, and only the ones that own it: unread and still listed is unknown, unread and
  no longer listed by a source that answered is a calendar that was removed, and its rows
  go after two reads.
- A pass acts on a row as it is NOW: planning reads a row again before it cancels or
  rewrites it, handing over before it raises it. A reminder handed over while a plan pass
  was reading the calendars is called back at the send door, not struck out in the ledger
  alone. The other way round too: a row cancelled while the send door was answering stays
  cancelled, and the notification just handed over is called back. When the send door
  confirms the call-back, nothing was sent and the row keeps the reason it was cancelled
  for, so a person who switches reminders back on gets it planned again; any other answer
  (already sent, being sent, none) spends the key, and it is never planned again.
- Handing over reads only planned rows that are due and raises them through
  `notification-send` under the row's key, from the frozen copy, no earlier than a minute
  before they are due. A raise that was not stored or was rate limited leaves the row
  planned; the same key is raised again. A row more than 15 minutes late is dropped, and
  the drop is logged. Turning reminders off or unfollowing cancels at the next plan; a
  mute is judged for the instant the reminder is due, not for the earlier moment it is
  handed over.
- The chosen destinations are checked again at hand-over against the targets as they are:
  one that was deleted or disabled, or that belongs to another person while this person is
  not an administrator, is left out and logged. With none chosen nothing is
  sent, not even to the person's own phones, and the row ends `skipped` with `no-destination`;
  with none left, or every one refused as gone by the send door, it ends `skipped` with
  `destinations-gone`. Both are logged, and the calendar app warns while reminders are on and
  none is chosen, or every chosen one is known to be switched off or gone. It reads that from the
  rule's `knownTargets` (D1244), which also names a destination of nobody an administrator gave;
  while they are not known it claims nothing. Neither does it warn when a chosen destination belongs
  to another person and is refused here: the rule cannot say so (D1244). Amended 2026-12-25 (planning#1574): an empty
  choice and one with none left used to fall back to the person's own devices. A rule that cannot be read at hand-over is not an empty choice: nothing
  is sent and the row stays planned for the next pass, until it is 15 minutes late. A target
  read that failed or was not complete drops nothing, and an addon that is installed and not
  running makes it incomplete. A destination that could not be looked at, or that the send door
  could not store, stays owed until the reminder is 15 minutes late: the others get theirs at once,
  the row stays `planned` and names them in `handedTo`, and only the rest are asked again. What is
  given up is logged with each destination and its own reason. A destination that was not looked at
  is not handed to the send door, which does not know who may use a target: its addon could have
  started in between, and a former administrator would still send to somebody else's device. Whether
  the person is an administrator is read when the destinations are checked, not once per pass. A digest does the same per destination,
  until a newer digest is due or it is 36 hours old; a mute is about reminders and stops no digest.
  The owner of a destination is checked when it is ADDED too, by `app-rules`, so nobody can choose
  one that is not theirs to use; one that was theirs to use stays until they take it out. One that is switched off can be chosen, and is marked.
- A row that was handed over is never planned again: its key is spent, also when the
  person later moves their all-day time (the all-day key carries no time).

Log lines name the row key and the person's id, never a title, a place or a calendar. The
write path (create, update, delete, move, and their refusals) names the source and a
short hash of the calendar, or of calendar and event; a calendar id inside a refusal
sentence or in a source's error, the source's own id inside it included (it can be an
e-mail address), is replaced by that hash before the sentence is logged.

## Consequences

- A source without `listEventsChecked` has all its calendars reported unread: its
  reminders are planned only once it implements the checked read.
- A followed calendar whose source is not running keeps its planned rows and fires them
  from the frozen copy, even if the event was meanwhile changed at the source.
- An event deleted at the source can still remind once if it was due between the two
  reads that confirm it gone (planning runs every 2 minutes for the next 3 hours).
- A kept choice carries the end of its event only when a write returned ONE event that is
  not a series and not part of one. It is removed only when all of this holds: its
  calendar was read completely in this far pass, the event is not in what was read, and
  that end is more than a week ago. A calendar no pass reads (nobody follows it, reminders
  are off, its source did not answer) keeps its choices, whatever their age. Each row is
  read again right before it is rewritten or removed: one a person saved meanwhile is left
  to the next pass.
- The kept end follows the event. Every write through the hub lands it again, a
  date-only update included; a write that does not return the event clears it, and the
  choice is then never removed by age. A far pass that reads the event brings the end up
  to date, and clears it when the event is now a series. A read never gives an end to a
  choice that has none: one occurrence of a series inside the window looks like a single
  event. The choice of a series, and of an event the hub cannot tell from one, stays for
  good: a few bytes each.
- Not covered: an event whose end is more than a week past, moved at its source straight
  beyond the 29 days a pass reads. The pass does not see it and its choice goes.
- The write path asks a source for its calendars at most once every five minutes to learn
  whether it stores reminders; the writer's own check that the calendar takes the write
  still asks every time. Only a list the source really answered is remembered: one in
  which a calendar is marked as not readable right now, or a failed one, is not.
- Resetting a stored event's reminders to the calendar default on a source that also
  holds e-mail reminders drops that event's e-mail overrides; editing the popup list
  keeps them.
- The engine depends on `notification-send` (D1231 and the outbox before it): its limits
  (per day, per ten minutes, the wait queue) bound how many reminders reach a person.

## Open points

- The start state of the contract (the operator follows the calendars of the two digests
  that are live today) is not set by this code: a person with no rule follows nothing
  until somebody saves one.

## Enforcement

`packages/system/src/builtins/calendars/__tests__/calendar-reminder-engine.spec.ts`
(each guard above has a case that fails without it), `calendars-checked-read.spec.ts`,
`calendars-edit-reminders.spec.ts`, `calendar-rule-source.spec.ts`, and the
checked-read specs of each source. No guard script: review only for a new source that
answers "empty" for a failed read.
