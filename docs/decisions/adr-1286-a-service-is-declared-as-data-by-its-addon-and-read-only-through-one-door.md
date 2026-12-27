---
id: D1286
title: A service is declared as data by its addon, and everything it knows is read through one door that decides access and keeps nothing
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/types/src/service/**
  - packages/types/src/capabilities/service-source.cap.ts
  - packages/types/src/capabilities/services.cap.ts
  - packages/system/src/builtins/services/**
---

## Context

The hub knows things that are not devices: a forecast, an agenda, what came out today. Every place
that wanted one had a closed list of its own: the widget sources are a union of seven kinds, an
automation can only name a device, a notification gate knows three questions. Each new thing meant
code in all of them, and a second access check in each. The usual way out, a device made up to hold
the value, gives it a room, a page and exporters it should not have, and cannot hold a list or
something that is one person's.

## Decision

**A service is one data object, `defineService({ … })`, that its addon answers at runtime through
the internal capability `service-source`.** It names values, lists, events and actions in the
shapes the device vocabulary uses. `defineService` refuses a number with no quantity, an icon
outside the catalog, an id declared twice, and a phrase whose placeholder stands for nothing.

**Everything reads a service through `services`,** a hub singleton that for every question asks the
addons what they offer, checks the feature, then the item, and only then asks the service.

- The caller is the session. A person reads the house's items and their own. Another person's item,
  one that never was, and a removed one of somebody else are all `not-visible`, for an administrator
  too. An item the caller could see and that was removed is `item-removed`.
- An administrator's token has the rights and is not the person: it gets the house's items alone.
- An addon's own call carries no person, so it reads the house's items alone: the four reads say
  `systemCaller`. That is what a generated automation is, so it cannot name one person's place,
  and a run cannot show it. `run` and `usage` do not say it, and such a call is refused.
- A phone or watch credential, a share link and any other token are refused, and the two
  credentials hold no grant on `services`. What a widget shows of a service reaches a phone through
  the hub's own widget read.
- An answer must repeat its question. One about another item, value or argument is thrown away, and
  so are a value of another type and a column that was not declared.
- **An action has its own authority, beside the one to read.** It names a feature, or says
  `adminOnly`; not both. With neither, a person runs it on an item of their own, and only an
  administrator on an item of the house (or on a service that has none). An administrator runs
  every action on every item they see. What a reader is told of a service leaves out the actions
  they could never run.
- **Every run is in the log, the refused ones too:** the person, the service, the action and how it
  ended. Never the input: not the arguments, not the item, not a name the hub does not know, not
  the words of a failure.
- **The door keeps no answer between two calls**, not even the declarations. The service has the one
  cache; every answer says when to ask again (`freshUntilMs`), and `service.changed` wakes readers
  without carrying a value.
- `null` always has a reason, and every reason is "not known" to a condition (D1287). While an addon
  does not answer, a service nobody offers is `read-failed`, not absent. So is one the caller may
  not use: the two are never told apart. `describe` says that something is missing (`complete`),
  and names the addons to administrators only.
- **A read has one bound of 5 seconds for everything it asks.** What every addon offers and the list
  of installed addons are asked together, in at most 2 of them, so a hung addon leaves the others
  the time to answer. Only what depends on an earlier answer waits for it: the items of a service,
  then its values. An addon that hangs on `describe`, which every reader waits for, is not asked
  again for 30 seconds, and counts as silent meanwhile. Slow items or values cost only the reader
  who asked: the next read asks again, as after a failure.

**A new kind of thing the hub knows is a new service, not a new source kind, leaf or gate.** A
hand-made one stays only for a view no generic tree can draw, like the calendar widget.

**Rejected: a `service` block on the capability, generated like a device's (D1050).** Every service
would need a release of `@dominevo/types`, and what a service offers depends on its provider (one
forecast provider has alerts, another has none). The cost of runtime data: the compiler does not
know a service's value ids, and its texts come from the addon in the language asked.

**Rejected: one typed capability per service.** Each reader would again need code per service. The
domain capabilities stay for their own app screens and read the same provider.

**Rejected: an automation that reads "as its author".** Automations have no owner; one would
outlive the person's account and show their places to every administrator in a run.

## Consequences

- `describe` and the items are asked before every read, so an addon must answer them from memory.
- An addon that hangs on `describe` costs the readers of that moment 2 seconds, and the same again
  every 30 seconds until it answers. One that is slow on a value costs each reader of that value up
  to the 5 seconds, and nobody else.
- `usage` asks the addons that store automations and rules, and says which of them it could not read
  whole: a short list is never shown as "not used".
- `service.changed` names an item that may be one person's, so it is owner-only: no public event
  route carries it.

## Enforcement

- `scripts/check-service-source-one-reader.ts`: only the door reads `service-source`.
- `services-access.spec.ts`: another person's item, a missing feature (the source is never asked),
  each refused credential, an administrator's token, who may run what, the log of a run.
  `services-link.spec.ts`: an addon's call through its real call chain. `services-slow.spec.ts`:
  the bounds and the rest of a hung source. `services-door.spec.ts`: a changed answer on the next read, an answer
  about something else, both bounds of a list, an addon that is silent.
- `services-caller.router.spec.ts`: the caller of a client is discarded, and the real phone and
  watch grants do not reach the door.
- `define-service.spec.ts`: what a declaration may not say.
