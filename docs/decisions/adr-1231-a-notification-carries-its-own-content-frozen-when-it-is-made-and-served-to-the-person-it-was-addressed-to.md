---
id: D1231
title: "A notification carries its own CONTENT (a tree and its values), validated and frozen when it is made, and served to the person it was addressed to from the store the review sets live in"
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/types/src/schemas/notification-content.ts
  - packages/addon-post-analysis/src/notification-center/content-set.ts
  - packages/addon-post-analysis/src/notification-center/content-freeze.ts
  - packages/addon-post-analysis/src/notification-center/content-plane.ts
---

## Context

An expanded notification could show a picture, a live view or the correction bar, each built for
one subject. A notification about something that is not a camera event (a reminder, a list, a
report) had only a title and a text. The phone's notification extension can draw a small tree of
rows, columns and texts, but it runs without a session, for a few seconds, in a few megabytes: it
cannot resolve a device, follow a link or draw a control, and it must not be handed a tree it then
has to refuse.

The widget tree (`WidgetNodeSchema`) was the first candidate. It was not reused: it names sources
(a device tile, a value, a sparkline) and controls the extension cannot serve, and tying the
content to `WIDGET_RENDERER_VERSION` would make every widget change a notification change.

## Decision

A notification's content has its OWN schema, `NotificationContentSchema`
(`packages/types/src/schemas/notification-content.ts`): `{ v: 1, minRenderer, tree, data: {
records, collections } }`. The tree is drawn from `row`, `column`, `grid`, `list` (with
`divided: true`), `spacer`, `divider`, `text`, `icon` and `swatch`; every value is a typed field
(`text`, `number`, `flag`, `ink`, `color`, `items`). `WidgetNodeSchema` and
`WIDGET_RENDERER_VERSION` do not change; the content's `minRenderer` starts at 1.

One function judges it, `judgeNotificationContent`, at the door an untrusted draft comes in by.
It bounds the draft BEFORE reading it whole: one walk with a budget of values, characters and
depth that stops at the first thing over. A string or an array is judged by its length, and a
value that is not a plain object (a typed array, a buffer, a map, a date) is refused `bad-shape`
before a key of it is walked. The cost is not constant: the keys of one plain object are listed
before the budget can stop, so the walk is linear in the width of the widest object, which only
the transport frame bounds. Then it
names why it refuses: an interactive node, a node that needs a source, a fill, outline, shape or
background on the ROOT node (the host draws the card), the reserved head `design`, a key that
names the prototype (`__proto__`, `constructor`, `prototype`: refused, never dropped), an unknown
field type, a tree past the bounds, and an answer over 64 KB.

A notification row holds only what the judge answered: `NcOutboxPayload.content` is
`JudgedNotificationContent`, a type only the judge returns, so code that writes the field has to
go through it. That mark is the compiler's. A row read back from the outbox is text no compiler
saw, so the freeze checks the byte size again and skips a row over 64 KB (`too-large`, logged);
the tree is not judged twice (a retry included). The
first design judged at send, from an `unknown` field on the row; it was dropped, because a
refused draft then sat in the store until the send, and each retry paid for the judgment again.

No producer field exists yet. It comes with the send door: `raise` gets an optional `content`
that calls the judge and answers `refused` with the reason (planning#1504, then the calendar's
reminders, planning#1452). Until then the hub can deliver such content but nothing sends one.

The dispatcher FREEZES the content when the notification is made, once per row, at the moment an
app delivery is registered: the exact bytes the phone will read are written to the store the
review sets live in (D1229), row first and not ready, then the bytes, then ready. A content that
could not be kept (no store, a failed write, no delivery index) is logged with its reason and the
push goes out with its title and text, without `content`.

The push carries one sealed field, `content: "content/<dlv>"`. `GET content/<dlv>` is a
device-credential plane at the level of `review/<dlv>`: the caller must own the delivery, and when
the delivery names a camera, still be allowed to be told about it. Unknown and expired are 404,
no access is 403, a failed read is 503. Ownership is judged before expiry, in the delivery index
every plane shares, so a stranger is told `unknown` for a reference past its day too. Expired
comes only from an expiry (the delivery's or the row's): bytes that cannot be read are a 503, and
the review plane's frame answers the same way. A delivery about no device has no camera to judge;
the hub's credential verifier already authenticates nobody for a disabled or deleted account.

## Consequences

- The content is what was true when the notification was made. A retry, another recipient and a
  group member read the same bytes; nothing rewrites them.
- Content rows live the review store's 24 h and its hourly sweep, under a cap of their OWN (500):
  a content never pushes out a review set, nor the reverse, and a row not yet ready is never the
  one trimmed. A node without the content blob store leaves a content row in place, and says so,
  so its bytes are not orphaned.
- A push keeps `content` through every shrink step but the last.
- The vocabulary is narrower than the widget's on purpose. A node kind added later raises the
  content's `minRenderer` through `NOTIFICATION_CONTENT_NODE_SINCE`, never the widget's.
- Binds are not checked against the data: a bind that names nothing draws nothing.

## Enforcement

Specs: `notification-content.spec.ts` (each refusal, the draft budget, the forbidden keys, the
unchanged widget schema), `content-set-store.spec.ts` (write order, sweep, one cap per kind),
`content-freeze.spec.ts` (a content not kept is logged), `content-plane.spec.ts` (owner, access,
expiry, 503 on unreadable bytes), `delivery-index-persistence.spec.ts` (the content id survives a
restart, a stranger is judged before expiry) and `dispatcher-content.spec.ts` (the push names the
path only for a frozen content). The row's field type (`JudgedNotificationContent`) keeps an
unjudged draft out at compile time, and the byte bound in the freeze covers a row read back. No
guard.
