---
id: D1237
title: "An answer to a notification is kept on the hub first, the first answer of a step stands, and it is handed to the addon that asked by a call that is retried; the hub says `unknown` or `expired` only when it knows"
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/schemas/notification-ask.ts
  - packages/types/src/capabilities/notification-answers.cap.ts
  - packages/addon-post-analysis/src/notification-center/content-answers.ts
  - packages/addon-post-analysis/src/notification-center/content-answers-store.ts
  - packages/addon-post-analysis/src/notification-center/content-answers-plane.ts
  - packages/addon-post-analysis/src/notification-center/content-answer-handover.ts
---

## Context

An addon that raises its own notification (D1230) with its own content (D1231) wanted the
notification to ASK something: a few steps, each with two to four choices, answered from the
expanded notification without opening the app. The answer belongs to the addon, but the phone
can only reach the hub, with a device credential, inside a notification extension that is
killed when the notification is dismissed.

Three shapes were considered and dropped.

- **One question at a time, judged by the hub.** Every tap would wait for phone, hub, addon and
  back; a tap made offline would show nothing; the frozen content would have to become
  rewritable.
- **An event to the addon.** Events are telemetry and may be dropped (D8, D11, D1117). A lost
  answer is a lost review.
- **A callback address passed in `raise`.** A second transport, with no types and no caller
  stamp.

One hazard was found while building it. The phone keeps the answers it could not send and
deletes them when the hub answers 404 `unknown` or `expired`. The delivery index swallows a
failed read of its store, so right after a restart it can be empty while the store still holds
the delivery: answering `unknown` then would make the phone throw away answers the hub could
have saved a few seconds later.

## Decision

The whole question travels once, in the content's top-level `ask` block (renderer 2), with the
correct choice included: the phone marks right or wrong itself and posts each answer to
`content/<dlv>/answers`.

The hub writes the answer to a durable ledger row, one per (addon, occurrence key, person),
BEFORE it answers `saved`. The first answer of a step stands: a repeat, from the same or from
another device of that person, is `already` with the choice that stands, status 200. The
answer is then handed to the addon that raised the notification through the collection
capability `notification-answers` (`deliver`, routed by `addonId`, caller-stamped), from the
ledger: a call that throws is tried again after 5 s, 30 s, 2 min, then every 10 min, until
24 h after the answer; `accepted` and `ignored` are final; after 24 h, or once the addon's
removal is confirmed, the answer is `dead` with one error line that names the addon, the
occurrence and the step. The addon applies an `answerId` once: it is the same on every attempt.

Every 404 of the route carries `reason: "unknown"` or `"expired"`, and the hub answers one only
when it knows. A store that is not loaded, a failed read or write, and a delivery index that
has not been read since the restart are 503 `unavailable`.

Every text of `ask` is written by the addon. The hub adds none, and refuses a blank one when
the notification is raised (`content-refused`).

## Consequences

- The addon must dedup by `answerId`: delivery is at least once.
- An answer is never changed. A wrong tap stays; the addon decides what it means.
- The correct choice travels to the phone, so a question whose answer must stay secret cannot
  use this block.
- The ledger row is kept 7 days after its last write. The route itself ends with the delivery
  (24 h): after that the phone is told `expired` and the person answers in the app.
- No log line of the route or of the hand-over carries a choice or a word.
- Anything new that answers 404 on this route must be a fact the hub holds, never a read that
  failed.
- The plain `GET content/<dlv>` still answers `unknown` on an index that was not read; it is
  not changed here, because the phone keeps nothing for it.

## Enforcement

Specs, each red without its gate: `notification-ask.spec.ts` (the block and the blank rule),
`content-answers.spec.ts` (first answer stands, the 404 reasons, 503 for a store that is not
loaded, a failed read and an index not read after a restart, two requests at once),
`content-answer-handover.spec.ts` (retry, restart, `ignored`, the 24 h bound, a removed addon,
one pass at a time) and `content-answers-centre-wiring.spec.ts`. The phone's side of the
contract reads `packages/types/src/schemas/notification-ask-contract-vectors.json`. No guard
script: review only for a new 404.
