---
id: D1193
title: An external sender posts to a notifier group, and the bucket it replaces goes away
status: proposed
date: 2026-12-17
supersedes:
applies-to:
  - packages/system/src/builtins/core-notifier/**
  - packages/types/src/capabilities/notification-groups.cap.ts
  - packages/types/src/notification/group-posts.ts
---

## Context

D1174 gave outside senders a bucket: a second audience concept beside the notifier group (D1071),
with its own records, its own mute and its own grants. A group already fans out to members under
each member's own policy and, since planning#1259 S2.2, carries a per-phone mute and a look. Two
audience concepts meant two places to configure the same fan-out and two histories.

## Decision

A notifier group is what an external sender posts to. The `notification-groups` cap, served by the
core notifier, carries `post` (the gate, both rate limits, the fan-out through the group's own
delivery, one `notification-group-posts` record per post), `history` and `presets` (name, glyph and
colour; artwork rides the artifact store, D1187). The two token-bucket limiters keep their numbers
from the bucket path: five in a row then one every 6 s per group, twenty then one every 3 s per
sender. Groups are administrator-owned, so `post` and `history` are administrator calls. The
bucket cap and its records are deleted once the apps and the senders have moved (S2.5b).

## Consequences

A person without administrator rights cannot post to a group the way a `manage` grantee could post
to a bucket; per-person sharing of a group is not part of this decision. The bucket path and its
limiter, post store and external-post mapper stay in the personal-devices addon until S2.5b, so
the same logic exists twice for a while. The delivery History shows a group post through the same
`bucketPost` block as a bucket post, with the group in the bucket's place and each member in a
recipient's.

## Enforcement

`core-notifier/__tests__/group-posts.spec.ts` (gate, limits, fan-out, history, presets) and
`notification-center/__tests__/get-history-group-posts.spec.ts` (the History join).
