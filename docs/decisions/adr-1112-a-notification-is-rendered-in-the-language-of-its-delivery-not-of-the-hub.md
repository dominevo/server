---
id: D1112
title: A notification is rendered in the language of its delivery, not of the hub
status: accepted
date: 2026-11-30
supersedes:
amends: D119
applies-to:
  - packages/addon-post-analysis/src/notification-center/text-catalog.ts
  - packages/addon-post-analysis/src/notification-center/text-catalog-store.ts
  - packages/addon-post-analysis/src/notification-center/text-compose.ts
  - packages/addon-post-analysis/src/notification-center/dispatcher.ts
---

## Context

D119 made every notification text a catalog key resolved at delivery, in "the
active language": one setting for the whole hub, owned by the notification
centre's text store. A household with two languages cannot be served: every
recipient of a row reads the same language, and the image caption is memoised
on that assumption. The same person also has a language in the admin UI and
another in the viewer, each stored on the device, none known to the hub.

## Decision

The language of a notification is decided per delivery, in this order: the
rule's explicit language, then the language of the target (an optional field on
a notifier target, pre-filled from the profile language of the user who owns
it), then the hub default language. Rendering happens at dispatch, once per
(row, language). The durable row keeps holding keys and parameters, never a
sentence, as D119 requires, so a retry after a language change is rendered
correctly.

The hub default language is one hub setting, read by the notification centre
and by everything else that has no person on the other end (exporter names,
generated device names). The notification centre stops owning it.

The rest of D119 holds: one catalog, the override chain, plural rules from
`Intl.PluralRules`.

## Consequences

- A row delivered to recipients in two languages is rendered twice; the
  caption memo already keys on the language.
- An operator override applies to one language, as today; a recipient in
  another language reads the shipped text.
- The profile language has to exist on the user record before a target can be
  pre-filled from it (`UserRecordSchema.language`).

## Enforcement

Not built yet. It lands with a guard that refuses a render path reading the hub
language where a delivery language is in scope, and refuses rendered text on an
outbox row. `scripts/check-nc-text-catalog.ts` keeps guarding the catalog
itself.
