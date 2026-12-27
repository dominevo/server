---
title: Services
last-verified: 2026-12-27
applies-to:
  - packages/types/src/service/**
  - packages/types/src/capabilities/service-source.cap.ts
  - packages/types/src/capabilities/services.cap.ts
covers:
  - packages/system/src/builtins/services/**
---

# Services

A service is something the hub knows that is not a device: a forecast, an agenda. An addon declares
it as data; every reader asks one door
([D1286](../decisions/adr-1286-a-service-is-declared-as-data-by-its-addon-and-read-only-through-one-door.md)).
A device stays right for what a physical thing measures, and for a single house-wide reading that
must sit in a room or be exported.

| Service | Items | Answers |
| --- | --- | --- |
| `weather` ([page](weather-forecast.md)) | the home, the places of the house, a person's own places | now, a day, the rain of a span; lists of hours and days |
| `calendars` | each calendar, or all of them together; the house's only | an event now, the next one, how many on a day; the list of events |

| Piece | Owner |
| --- | --- |
| what is offered, the items, the values, the cache | the addon (`service-source`) |
| who may read what, bounds, naming an addon that does not answer | the hub (`services`) |

## In the addon

1. Declare `service-source` in the manifest's `capabilities`.
2. Write the declaration with `defineService({ … })`. It throws, naming every problem, when it does
   not hold together. A number says its `quantity`; the unit of the answer is that quantity's base
   unit. A bare count is `none`. A value that is only expected says `nature: 'forecast'`.
3. Return `{ capability: serviceSourceCapability, provider: serviceSource(declaration, handlers) }`
   from `onInitialize`. The first argument may be a function of the language. Each handler answers
   about one thing; the helper does the batch, repeats the question beside the answer, and turns an
   answer older than `staleAfterMs` into `null` with `expired`.
4. `items` answers the house's items and those of `forUserId`, with an opaque stable `id`, and lists
   the ids that were removed: that is how a widget can say "place removed".
5. When the data of an item changes, emit `EventCategory.ServiceChanged` with
   `{ service, item }` and no value (`serviceChangeAnnouncer` does it for a builtin). `item: null`
   means every item of the service, and stands for an item of one person too: its id is not
   announced.
6. Say who may run an action: `feature`, or `adminOnly: true`. With neither, a person runs it on an
   item of their own, and only an administrator on an item of the house.

`describe` and `items` are asked before every read: answer them from memory. A read has 5 seconds
for everything it asks, `describe` 2 of them. An addon that takes longer to `describe` is left
alone for 30 seconds and counts as silent; slow items or values cost only the reader who asked.

A number that is not there is `null` with `no-value`, and a source that was not read is
`read-failed`: neither is ever `0`, `false` or an empty list. The calendars service answers
`read-failed` for all calendars together while one of them is not read, except that one event seen
running is enough for `event.now`. It keeps no events: each read asks the sources, so a change made
outside the hub is seen after 5 minutes at most.

## Reading

`services.describe`, `listItems`, `read` (at most 32 values), `readList`, `run`, and `usage` for
administrators. A ref is `{ service, item?, value, args? }`, ids and plain scalars only.

Who is asking is stated by the hub's API, from the session. An addon reads through
`ctx.api.services` and gets the house's items alone; so does an administrator's token. An addon's
own call runs nothing, and one that states a caller is refused by the process that started the
addon, for this capability and for every other (`child-call-refusal.ts`). A call of another node arrives without the caller it states.

`service-source` is asked by this door alone, through the registry, after it decided who may see
what. A call to it from an addon or from another node is refused before a provider is looked for
(`DOOR_ONLY_CAPABILITIES`).

What an addon keeps for one person, like a notification rule of theirs, it reads with
`services.readForOwner({ userId, refs })`: the values as that person reads them now (D1301). The
notification centre alone may call it, known by the addon id the hub stamps on the call. A session,
another addon, a block of hand-written code and a call that states a caller are refused.

`usage({ service, item? })` names the automations, schedulers, actions and notification rules that
read a house item, for a dialog that is about to remove it. The names live with the addons that
store them, so the door asks each one (`coreBlocks.listServiceMentions`,
`notificationRules.listServiceMentions`). `unread` lists the kinds that were not read whole: an addon
that did not answer, a row that does not parse, and `automation` as soon as one block holds code that
somebody wrote or edited by hand, because such code may read anything. Show it, because `uses: []`
means "nothing" only when `unread` is empty. `uses: null` is not known at all, with a `reason`. An
item somebody added for themselves is `not-visible`, and a call without `item` leaves out what reads
such an item. The two `listServiceMentions` answer the services door alone, so `usage` is the one way
to ask. An automation template and a dashboard are not looked into, and `unread` does not say so.

`describe` says `complete: false` while an addon is silent, and names it (`unavailable`) to
administrators only.

An answer is `{ value, quantity, display, reason?, asOfMs, staleSinceMs?, freshUntilMs }`; a list
has `rows` in place of the first three. Ask again at `freshUntilMs` or when `service.changed`
arrives, never on a fixed tick.

| `reason` | Means |
| --- | --- |
| `not-visible` | no such service or item, or not this caller's: one answer for both. While an addon is silent, a service in either case is `read-failed` |
| `no-binding` | no such value, wrong arguments, or no item where one is needed |
| `no-value` | the service has nothing to say now |
| `read-failed` | the addon did not answer, or answered something else than what was asked |
| `item-removed` | the item was there and was removed |
| `expired` | the last answer is too old to be believed |

A refused `run` has the reasons `not-visible`, `item-removed` and `no-binding` too, and
`not-allowed` (not theirs to run), `invalid-args`, `refused` (the service said no) and `failed`
(it did not answer: it may have done it). Every run is in the hub's log with the person, the
service, the action and the outcome, never with the input.

A list holds at most the rows it declares, never more than 100, and 64 KiB; `truncated` says that
rows are missing because of their size. A text is cut at 500 characters.
