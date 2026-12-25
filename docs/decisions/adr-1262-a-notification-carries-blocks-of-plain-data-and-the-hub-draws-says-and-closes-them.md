---
id: D1262
title: "A notification carries blocks of plain data, and the hub draws, says and closes them"
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/types/src/schemas/notification-block.ts
  - packages/types/src/schemas/notification-block-list.ts
  - packages/types/src/schemas/notification-blocks.ts
  - packages/system/src/builtins/personal-devices/push/closed-notification.ts
  - packages/addon-post-analysis/src/notification-center/body-over-content.ts
---

## Context

An agenda, the open doors and the updated addons all reached the phone as one long text, which it
cuts after about four lines. The alarm drew its lists (D1246), with a list of its own; every other
producer would have needed another, and a script outside the hub could draw nothing, because the
content (D1231) is a layout to write by hand.

Letting outside senders post a content was not chosen: they would have to learn the layout and its
limits. A `list` field on the message was not chosen either: the next kind (a chart, a progress)
would have been a second field with a second set of rules. Refusing a list that is too long was
tried in the plan and dropped: the sender does not know how many rows a phone holds.

## Decision

A notification may carry `blocks`: an ordered array of plain data, discriminated on `kind`, the same
at both doors. The hub alone turns them into the content the released apps draw, into text for a
destination that draws nothing, and into the few lines of the closed notification. A kind is one
schema and one entry in `BLOCK_KINDS` with those three things; no code outside it names a kind.
Length refuses nothing: what does not fit is cut block by block at a whole row, and the last line
says the true number of rows left out. Text a sender wrote is never replaced.

An opened notification never shows the same rows as text and as a drawing. When the body only repeats
the drawing the push says so (`rep`), in the one place that also puts the closed lines in, and the
app leaves the body out for as long as the drawing is on the screen. A drawing takes the place of the
text only when the phone shows all of it: with a row left out or a word cut, on any text size of the
ordinary slider, the whole text stays, closed and opened (`whole`).

## Consequences

A producer that wants a new look adds a kind, not a tree. The closed text is made on the hub, so a
change of its rule needs no app update, but the hub has to know which apps draw everything: that is
one table of first versions, in `closed-notification.ts`, and an app that starts drawing content has to
be added to it. An older or unknown app gets the whole text. Rows past the drawn ones cannot be read
on the phone. Drawings of group posts are kept under a bound of their own, so outside senders cannot
push out an alarm's. An operator who edits a message so that the list stands among other words loses
its drawing: the text is theirs, and the rows would be there twice. It keeps it when the drawing says
more than the text, as why the alarm skips a device.

## Enforcement

`BLOCK_KINDS` is typed over every kind of the schema: a kind without the three functions does not
compile. `scripts/__tests__/notification-api-docs.spec.ts` compares the reference in
`docs/architecture/notifications.md` with the schemas and constants, and its examples are run by
specs. `scripts/__tests__/notification-body-not-repeated.spec.ts` sends every message of the hub that
draws something, and is red when a source that makes a drawing is not in its list.
