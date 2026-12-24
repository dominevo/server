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
  - packages/addon-post-analysis/src/notification-center/delivery-index.ts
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
ledger: a call that throws, or does not come back in 30 s, is tried again after 5 s, 30 s,
2 min, then every 10 min, until 24 h after the hub SAVED the answer; `accepted` and `ignored`
are final; after those 24 h the answer is `dead`
with one error line that names the addon, the occurrence and the step. The bound runs from the
save, not from the tap, and never ends an answer that was not tried once: a phone may post an
answer a day after the tap, and it was told `saved`. Each addon has its own queue (one call at
a time per addon, four addons at once, the addon with the oldest waiting answer first), and the
rows of an addon whose queue runs are left out of the ledger read, so one addon that hangs
neither holds the others nor fills the read. A call that timed out is not cancelled: the addon
may still run it beside a later one, and order is not promised. An addon that is missing from
the hub is no special case: two absent roster reads do not prove it was never listed in
between, so its answers wait out the same bound. The
addon applies an `answerId` once: it is the same on every attempt.

Every 404 of the route carries `reason: "unknown"` or `"expired"`, and the hub answers one only
when it knows. A store that is not loaded, a failed read or write, a delivery index that has
not been read since the restart (one with no store, or whose read threw, has read nothing), a
content row that does not parse or is not ready, and a delivery or a content the hub dropped
before its 24 h were over are 503 `unavailable`.

A delivery that carries an `ask`, and its content row, are exempt from the size caps of the
delivery index (2000) and of the content rows (500) for their 24 h: the raise limits already
bound how many exist. The push of such a delivery leaves only after its index row was handed to
the store, or after 5 s when that write does not end (one warning names the delivery, and no
later push waits on the same write); every other delivery is written behind its send as before.

The answers belong to one raise of the key. The ledger row records when its notification was
raised; a raise of the same key at least 7 days later (the outbox cannot take one sooner: it
keeps the first row that long) starts with no answers and gets new answer ids. The take-over
logs the steps of the earlier raise that were never handed over, and an outcome of the earlier
raise that arrives afterwards is refused.

The raised row is read through `NcOutbox.readEntry`: a missing row and a tombstone (the
recipient deleted the delivery) are 404 `unknown`, a stored row that does not parse is 503. A
delivery to a group is one row for all its members, and a member cannot delete it: the delete
action is taken only from the owner of the row's target, and a group target has none.

The rate limit is taken as soon as the caller is known, before any read and before the body:
60 posts and 120 reads a minute per person, each its own budget, 429 with `retry-after`. A
reference the hub does not know counts too.

Only the notification centre hands over. The routing path does not enforce it: the caller stamp
is written in five places of the transport and read by each provider, and the generated
collection router falls back to the first provider when a call names no `addonId`. So every
provider starts `deliver` with `isNotificationAnswersCaller(input)` (`@dominevo/types`) and
refuses when it is false.

Every text of `ask` is written by the addon. The hub adds none, and refuses a blank one when
the notification is raised (`content-refused`).

## Consequences

- The addon must dedup by `answerId`: delivery is at least once.
- An answer is never changed. A wrong tap stays; the addon decides what it means.
- The correct choice travels to the phone, so a question whose answer must stay secret cannot
  use this block.
- The wait for the index write cannot see a write that failed: the store logs it and goes on,
  and the next registration of the delivery writes it again.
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
one pass at a time), `content-answers-bounds.spec.ts` (the bound from the save, never given up
untried, the caps, 503 for a trimmed delivery), `content-answers-hardening.spec.ts` (a content
row the hub cannot use, an index with no store, the wait for the index write, one queue per
addon, the rate limit before the body and on `GET`, a key raised again),
`content-answers.sqlite.spec.ts` (the ledger on the SQLite records engine),
`notification-answers-caller.spec.ts` and `content-answers-centre-wiring.spec.ts`. The phone's side of the
contract reads `packages/types/src/schemas/notification-ask-contract-vectors.json`. No guard
script: review only for a new 404.
