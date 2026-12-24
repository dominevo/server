---
title: Notification rules an addon offers
last-verified: 2026-12-24
applies-to:
  - packages/types/src/capabilities/notification-source.cap.ts
  - packages/types/src/capabilities/app-rules.cap.ts
covers:
  - packages/system/src/builtins/app-rules/**
---

# Notification rules an addon offers

An addon that wants people to create rules ("remind me to study at 18:00") implements ONE
capability, `notification-source`. It changes no core code, no web admin page and no app
([D1244](../decisions/adr-1244-an-addon-offers-its-notification-rules-through-one-capability-and-people-reach-them-through-one-door.md)).

| Piece | Owner |
| --- | --- |
| kinds, form, texts, stored rules, when a rule fires | the addon (`notification-source`) |
| list, access checks, target check, naming an addon that does not answer | the hub (`app-rules`) |
| delivery, retry, history, limits | the notification centre (`notification-send`, [notifications.md](notifications.md)) |

## In the addon

1. Declare `notification-source` in the manifest's `capabilities`. The hub names an addon that
   declares it and is not running, instead of showing no rules.
2. Return `{ capability: notificationSourceCapability, provider }` from `onInitialize`. One
   provider per addon, with all its kinds.
3. `listKinds`: what can be created. `level: 'personal'` belongs to one person, `admin` is a
   house rule. `feature` names the app feature a person needs. `form` is an ordinary settings
   form; use `notification-target-multiselect` for the targets. `defaults` is the config a new
   rule starts with. Texts are in the asked `locale`.
4. `listRules`: with `ownerUserId`, that person's rules only, a `one-per-person` rule they never
   saved included (`rev: 0`, the defaults). **A failed read throws.** An empty list means there
   is no rule. `targetIds` holds EVERY target the rule sends to.
5. `saveRule`: validate `config` with your own schema and answer `invalid` with the field paths.
   Keep a stored key you do not know. Grow `rev` with every stored change, and answer `conflict`
   when `ifRev` is not the stored one. Answer `not-found` when the stored rule has another owner.
6. `setRuleEnabled`, `deleteRule`, `testRule` (sends once, stores nothing), `removeUser`.
7. When a rule fires, raise with `notification-send` under an occurrence key that names the rule
   and the moment, so a restart does not send twice. Skip a rule whose owner no longer exists,
   and log it.

## At the door

`app-rules` is what screens call: `listSources`, `list`, `save`, `setEnabled`, `delete`, `test`,
each naming the `addonId`. The provider is never reached by a call the door refuses.

- `listSources({ ownerUserId? })` answers the kinds the caller may use and `targetOptions`, the
  targets the owner may use: the only place a form reads its choices from, and the set `save`
  checks. `null` = could not be read.
- `list` answers `{ rules, sources }`; a source is `ok` or `unavailable`. `mine: true` narrows an
  administrator to their own rules.
- `save` merges `config` by top-level key: an absent key keeps its value, `null` clears it.
- Reads wait at most 5 s for an addon, changes 10 s; one slow addon does not hold the others.
- A change is always answered: `saved`, `done`, `invalid`, `conflict`, `not-found`, or `refused`
  with a code from `app-rules-service.ts`.

The web admin lists and edits these rules, and the calendar digests moved to them:
[notifications.md](notifications.md), "The rules of the apps".
