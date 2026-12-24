---
id: D1246
title: "An alarm message draws its lists in the notification's content, a list may turn pages, and a refused drawing never costs the message"
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/schemas/notification-content.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-content.ts
---

## Context

An alarm message named every open, skipped and active device in its text. On a house with many
sensors that is a wall of names. The notification content (D1231) could draw rows, but a list
stopped at 16 with an overflow mark, so the rest could not be read.

A dedicated alarm layout in the phone app was considered and not chosen: a second renderer to keep.
Raising `minRenderer` for the paged list was not chosen either: an older build would have drawn
nothing where it can draw the first rows and "+6".

Shortening the text where the content is drawn was wanted, and cannot be done: a notification
target says it is the app, not which platform or version will receive the push.

## Decision

`list.paged` makes `limit` the rows of one page. Every row is frozen in the content, so a page
turn calls nothing. The judge refuses any paged list whose "1-4 of 9" could be false or that an
older build could not draw truthfully (horizontal, in columns, nested, a conditional item, rows
over the limit without `overflow`) and more than 200 rows.

The alarm puts a judged content on its own rows, built in one file from the facts the text is
composed from. An unknown or unlimited coverage is a sentence, never a zero. A refused or failed
drawing is a warn line with the panel's id, and the message goes out with its title and full text.
The text is not shortened anywhere.

## Consequences

The content's words are the hub's language when the row is made, while the title and text are
worded at delivery: a language changed in between shows both. A drawing is never refreshed; the
triggered message is a new row with its own. A mode naming more than 200 devices sends text only.
Shortening the text needs the renderer version on the notification target first.

## Enforcement

`notification-content.spec.ts` (each refusal, and `notification-content-paged-vectors.json`, the
case the phone reads too), `alarm-content.spec.ts` (each message and coverage) and
`alarm-notifications.heavy.spec.ts` (the rows, and a refused content that keeps its message).
