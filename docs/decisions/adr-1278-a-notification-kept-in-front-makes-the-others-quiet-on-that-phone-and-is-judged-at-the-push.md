---
id: D1278
title: A notification kept in front makes the others quiet on that phone, and only the push judges it
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/push/keep-in-front-hold.ts
  - packages/types/src/notification/keep-in-front.ts
  - packages/types/src/notification/safety-event.ts
---

## Context

A doorbell notification is covered on the phone and on the watch by whatever comes next. No push
field says "stay on top". A louder level only for the doorbell does not help: the next notification
still lights the screen. Delaying the others would keep the doorbell visible, but a late
notification about a door is a wrong one, and a queue can lose what it holds.

## Decision

A rule may say `keepInFrontMin` (0, 1, 2 or 5). For that time after its notification every OTHER
push to the same phone goes out at once but at the `passive` level: listed, with no sound, banner or
wrist tap. The choice belongs to the core, beside a rule's name: no addon declares it. An absent
value means the default of the kind, `defaultDelivery` (2 for a rule about doorbells only, else 0),
and no read writes it back. One place applies it, `KeepInFrontHolds` inside the personal push
`send`. **In doubt a push passes**: urgent ones (priority 4 and 5), the `alarm` category, `safety`,
another one that asks to be kept in front, an update of the held one, and one that says neither what
it is nor which rule sent it.

## Consequences

The hold is in memory: a restart loses it and the next notification sounds as usual. That is
accepted, a stored hold would cost a write per notification to protect two minutes. The notification
centre judges its own rows (`isSafetyRow`) and marks a danger with `safety`, because its rule may
have an everyday priority. Which kinds are a danger is said once, on each kind of the event taxonomy
(`EventTaxonomyEntry.danger`). **An addon that raises a danger must send it at priority 4 (or 5)**:
`notification-send` offers neither `safety` nor the `alarm` category (that one bypasses snooze), and
under 4 the notification can arrive without a sound during a hold. A stored value this version does
not know reads as never chosen, so the rule keeps firing; what a person sends is judged strictly.
The default of 2 minutes is only for a rule whose kinds are ALL doorbell: a rule that also listens to
something else starts at off. An event, summary or timelapse rule has no way back to "never chosen"
once a value was saved: its person picks one of the four. Only the phones of the app do this: other notifiers ignore the field.
A hub of an earlier version drops the choice, so a form shows the row only where
`RuleKind.defaultDelivery` is answered.

## Enforcement

`push-keep-in-front.spec.ts` (each exception), `app-rules-delivery.spec.ts`,
`keep-in-front-centre.spec.ts` and `keep-in-front.spec.ts`; from the row to the next push, direct
and in a group, and what an addon raises at priority 3 and 4,
`scripts/__tests__/notification-undrawn-picture.spec.ts`. A new event kind does not compile until it
says whether it is a danger, and `event-taxonomy.spec.ts` holds the whole list. Nothing finds an
addon that raises a danger under priority 4: review only.
