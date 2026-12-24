---
id: D1239
title: "A button on a raised notification is a choice id judged against the row, never a grant; the first choice of a person stands and is handed over like an answer"
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/capabilities/notification-send.cap.ts
  - packages/types/src/capabilities/notification-answers.cap.ts
  - packages/addon-post-analysis/src/notification-center/raise/raise-choices.ts
  - packages/addon-post-analysis/src/notification-center/raise-choice-plane.ts
  - packages/addon-post-analysis/src/notification-center/rule-action-plane.ts
  - packages/addon-post-analysis/src/notification-center/content-answer-handover.ts
---

## Context

An addon that raises its own notification (D1230) wanted up to three buttons on it, such as
"in one hour" and "tomorrow" on a reminder, and wanted to be told which one the person tapped.

The buttons of a rule notification are grants: the hub mints one per button and per delivery,
keeps it in memory, and a tap spends it before the action runs (D47). Minting a grant kind for
a raised choice was the first shape considered, and it fails four ways.

- **Restart.** The grant registry is memory only, by its own written rule. A reminder is often
  tapped hours later; after a hub restart the button would answer `unknown`.
- **Who tapped.** A grant has a signed public link and does not say who used it. A choice must
  be the recipient's.
- **Two devices.** A grant belongs to one delivery, so a person with a phone and a tablet would
  hold two and both taps would succeed with different choices.
- **Addon restarting.** A grant is spent before it runs, so a tap while the addon is being
  updated is lost.

## Decision

`notificationSend.raise` takes `choices` (1 to 3, each `{ id, label, icon? }`, ids unique or
the raise is `bad-choices`). They are frozen on the outbox row. Nothing is minted. The push
carries each as a button whose code is `c.<choice id>`; a grant id is a UUID, so the two cannot
meet.

A tap is `POST action/<dlv>/c.<id>` with the device credential. The delivery index says whose
delivery it is, the row says which choices it offered, and the answers ledger (D1237) keeps the
first choice of that person on that occurrence, written before the phone is answered. The same
choice again, from any device of that person, is 200 `already`; another one is 409
`already-used` with the choice that stands. The choice is handed to the addon through
`notificationAnswers.deliver` with `kind: 'choice'` and no step, with the retries and the end
states of an answer.

Buttons go only on a delivery that belongs to one person's own app. Another notifier and a
group get the notification without them, and a line says so.

A 404 is given only for what the hub knows (a stranger, an unknown or expired delivery, a
delivery its recipient deleted, which leaves a tombstone, a row no addon raised, a choice the
row did not offer). An index not read since the restart, a
delivery a cap dropped before its day was over, a row that is gone while its delivery is
known, and a row or ledger that cannot be read or written are 503. A person's own delivery
that offers choices is kept out of the index cap for its 24 h and stored before its push
leaves, as one
that asks (D1237).

## Consequences

- The addon dedups by `answerId`, as for a step. The id of a choice is one per (addon,
  occurrence, person).
- A choice cannot be changed. A second, different tap is refused and the person sees it fail.
- A choice tapped while the hub restarts fails visibly on the phone; the person taps again.
- A person's taps and answers share one limit, 60 a minute.
- A group member who posts `c.<id>` by hand on the group's delivery is accepted, though no
  button was sent: the choice counts as that person's own and grants nothing.
- The ledger row gains an optional `choice`. A change of its steps must carry the choice
  along, and a change of the choice the steps (`NcContentAnswersStore.changeRow`).
- A push over its size budget drops its buttons before its content: a very long body can
  arrive without them.
- An existing rule button is untouched: a `c.` code never reaches the grant registry.

## Enforcement

Specs, each red without its gate: `notification-raise-choices.spec.ts` (the shapes),
`raise-choices.spec.ts` (frozen choices, who gets buttons, a duplicate keeps the first),
`push-choice-code.spec.ts` (the code on the wire, a rule button's code unchanged),
`raise-choice-plane.spec.ts` (restart, stranger, first choice stands, 503 before 404, the
limit, one `answerId` across retries, a choice beside answered steps),
`raise-choice-ledger.spec.ts` (the order, a key raised again, the backoff and the 24 h of a
choice, a late outcome). Nothing guards the rule
that a raised button is never a grant: review only.
