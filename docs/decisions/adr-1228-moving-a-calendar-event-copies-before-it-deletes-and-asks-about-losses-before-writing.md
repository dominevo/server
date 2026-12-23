---
id: D1228
title: Moving a calendar event copies before it deletes, and asks about losses before writing
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/system/src/builtins/calendars/calendars-move.ts
  - packages/system/src/builtins/calendars/calendars-write-access.ts
  - packages/addon-google-services/src/google-calendar-source.ts
---

## Context

A person asked to move an event to another calendar. Calendars are provided by different sources
(an imported table, Home Assistant, several Google accounts) and only some sources can move an event
themselves: Google's `events.move` works inside one account, changes the organizer and keeps guests,
reminders, attachments and the video link; between two accounts, or onto a table, there is no such call.
The first idea was "delete, then create", which loses the event when the second step fails. A copy that
silently drops guests or a video link is a quiet data loss too, and a recurring series cannot be copied
at all without flattening it. Google documents that only `default` events move
(birthday, focus time, out of office, working location and from-Gmail events do not).

## Decision

The aggregator moves an event in this order, refusing before anything is written:

1. Resolve the source calendar for a delete and the target for a create; read the event
   (`calendar-source.getEvent`), which also names the extras it carries and its series.
2. One occurrence of a series never moves alone: `recurring` unless `scope: 'series'` is given, and a series
   moves only through the source's own move (`series-not-movable` otherwise). Field changes do not travel
   with a series.
3. Two calendars of one source with its own `moveEvent`: that call first (it is the one that can be refused
   and must leave nothing changed), then the field changes.
4. Otherwise a COPY: the extras the copy would lose (guests, reminders, attachments, a video link, and a
   private or confidential visibility, a "free" availability or an own colour when the event is not at the
   default) are asked first (`would-lose`, with `losses`; the
   caller repeats with `accept`), the event is created in the target, and only after a clean answer
   deleted in the source. A failed delete is `leftInSource` (the event is in both), never a rollback.
5. A write that was sent and timed out or threw has an unknown outcome: the answer says
   `outcomeUnknown`, and the aggregator never follows it with a call that could duplicate or delete.
   A source that answers a definite refusal is a known outcome and is answered typed; a 408 is a timeout,
   not a refusal. The method needs the `delete` access level, because it removes the event from the source
   (one access value per method; the create in the target is gated by the same `calendars.edit` feature).

## Consequences

A move can leave an event in two calendars; it can never lose it. A source that adds an extra the target
cannot keep must report it in `carries`, or the copy will drop it quietly. A source with no `getEvent`
cannot be moved from. An event type the source cannot move is refused up front, not flattened by a copy.

## Enforcement

`calendars-move.spec.ts` (every refusal writes nothing; the source is never deleted from after a failed,
thrown or timed-out create; an own move that timed out never falls to the copy) and
`google-calendar-move.spec.ts` (request shape, error mapping, extras detection).
