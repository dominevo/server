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

One function judges it, `validateNotificationContent`, and it names why it refuses: an
interactive node, a node that needs a source, a fill, outline, shape or background on the ROOT
node (the host draws the card), the reserved head `design`, an unknown field type, a tree past the
bounds, and an answer over 64 KB.

A producer hands the content in on the outbox row (`NcOutboxPayload.content`). The dispatcher
judges and freezes it when the notification is made, once per row, at the moment an app delivery
is registered: the exact bytes the phone will read are written to the store the review sets live
in (D1229), row first and not ready, then the bytes, then ready. A refusal is logged with its
reason and the push goes out with its title and text, without `content`.

The push carries one sealed field, `content: "content/<dlv>"`. `GET content/<dlv>` is a
device-credential plane at the level of `review/<dlv>`: the caller must own the delivery, and when
the delivery names a camera, still be allowed to be told about it. Unknown and expired are 404,
no access is 403, a failed read is 503.

## Consequences

- The content is what was true when the notification was made. A retry, another recipient and a
  group member read the same bytes; nothing rewrites them.
- Content rows count against the review store's cap (500) and live its 24 h; the hourly sweep
  removes row and bytes.
- A push keeps `content` through every shrink step but the last.
- The vocabulary is narrower than the widget's on purpose. A node kind added later raises the
  content's `minRenderer` through `NOTIFICATION_CONTENT_NODE_SINCE`, never the widget's.
- Binds are not checked against the data: a bind that names nothing draws nothing.

## Enforcement

Specs: `notification-content.spec.ts` (each refusal, the bounds, the unchanged widget schema),
`content-set-store.spec.ts` (write order, sweep), `content-freeze.spec.ts` (a refusal is logged
and keeps nothing), `content-plane.spec.ts` (owner, access, expiry) and
`dispatcher-content.spec.ts` (the push names the path only for a frozen content). No guard.
