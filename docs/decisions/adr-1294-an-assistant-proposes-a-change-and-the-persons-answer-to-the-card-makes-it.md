---
id: D1294
title: An assistant proposes a change of the home, and the person's answer to a card makes it
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/types/src/capabilities/home-change.cap.ts
  - server/backend/src/core/home-change/**
  - packages/types/src/device/way-in.ts
  - server/backend/src/api/trpc/home-changes.ts
  - packages/addon-ai/src/assist/home-functions.ts
  - packages/addon-ai/src/rn-app/ChangeCard.tsx
---

## Context

D1290 gave a conversation functions that only read, and left commands to a
decision of their own. A model may misread a request, and the text it reads
(names, titles of a calendar) was written by other people. A change of the home
must not depend on what a model says.

Rejected:

- **The model calls a tool that writes, with a confirmation asked by the app.**
  The app would confirm words of the model, and the hub would trust that it asked.
- **A confirmation that carries the change.** The hub would run what the app sent
  back, not what it had checked and shown.
- **Resolve the names again at the yes.** Another lamp may have that name by then.

## Decision

A function of effect `propose` changes nothing. The hub finds what is meant as
the caller, reads how it is now, and answers a card made only of its own data and
a token: random, in memory, for two minutes, for one use, one person and exactly
those calls. The token goes to the person's app and never into the text the model
reads. `homeChange.answer` takes a yes or a no only from that person's own session,
never from the ticket a model's functions run under, and runs exactly what the card
showed, through the same methods, permissions and scopes as a tap in the app. Each
device is judged once more at the yes: one that is no longer of a kind that can be
proposed is left as it is.

There is a card for every change; no answer is remembered for the next one. What
the app protects itself is never proposed by itself: locks, alarms, sirens, valves,
water heaters, garage doors, gates and doors, nor any Action whose steps the hub
reads and that reaches one of them.

One exception is decided: a script, an automation or an Action whose steps the hub
cannot read is proposed to everybody who may run it. Its card carries the notice
"Your hub cannot see what it changes", and it runs only on the person's yes.

## Consequences

- Kinds that can be proposed: lights and plain switches, shutters, blinds and
  curtains, the target of a room thermostat or air conditioner that has one, and a
  script, automation or Action the person may run.
- A cover or a switch without a role is left out when its own name, the name of the part it became, the name of the
  device it belongs to or its room has a word for a way in (`way-in.ts`: garage, gate,
  door, entrance and their words in other languages); without such a word it is
  proposed like a shutter or a plain switch, on a card. A helper switch and a cover
  with a role the hub does not know follow the same rule; a switch or a climate device
  with such a role is left out. A thermostat without a role is one of a room.
- At most three changes in an answer and ten devices in one.
- The outcome reaches the model with the next question, as data, under the same
  consent as the rest of the home.
- The card of an Action says what its steps do: the first three commands with their
  devices and how many more, without the name of a device the person does not see.
- What is sent is what the card shows: a temperature has one decimal in both, and two
  devices with one name are shown with their rooms, on the card of an Action as well.
- The audit names the person, with `via: 'assistant'`. The usage row of a
  conversation holds the names of its functions and how each ended.
- A person's own tap on a switch in the devices card is no proposal and acts at once.
- `mcp.listTools` leaves these functions out: another client has no card to show.

## Enforcement

Codegen refuses a light tool whose effect is `write`, and a `propose` tool that is
not light (`scripts/lib/mcp-tool-problems.ts`). `home-change-provider.spec.ts` holds
the token, the kinds left out and the Actions; `home-change.router.spec.ts` the
session and its permissions; `chat-changes.spec.ts` what the model reads and the
limit; `chat-changes-screen.spec.ts` the card.
