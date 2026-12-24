---
id: D1246
title: "An alarm message draws its lists in the notification's content, a list may turn pages, and a refused drawing never costs the message"
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/schemas/notification-content.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-content.ts
  - packages/addon-post-analysis/src/notification-center/content-freeze.ts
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

Keeping a content (row, trim, artifact root, bytes) is waited for at most 3 seconds, for every row
that carries one and not only the alarm's. Past that the push leaves without `content`; a write
that finishes later changes no row and no push.

"Triggered by N" includes what joined during the entry delay. It counts devices, not matches: one
row per device, at its first time. At the follower limit the count reads "N+", because more may
have joined and were not kept. A list of more than 200 rows is its heading and its count, without
rows; the other list stays.

## Consequences

The content's words are the hub's language when the row is made, while the title and text are
worded at delivery: a language changed in between shows both. A drawing is never refreshed; the
triggered message is a new row with its own.
Shortening the text needs the renderer version on the notification target first.

A person a rule targets (`targetUsers`) is checked against the event's own device only, as for the
text: the drawing, like the text, may name other devices that person may not view. Their reach is
not in memory when the row is made, and a new read there would hold the alarm.

With an unscoped rule beside a rule that names a muted camera, the drawing lists that camera as
skipped while the text says only that all devices are active. A muted camera no rule names is in
neither: only named devices are asked.

## Enforcement

`notification-content.spec.ts` (each refusal, and `notification-content-paged-vectors.json`, the
case the phone reads too), `alarm-content.spec.ts` (each message and coverage),
`dispatcher-content.spec.ts` (a store that never answers, and one that answers late) and
`alarm-notifications.heavy.spec.ts` (the rows, and a refused content that keeps its message).
