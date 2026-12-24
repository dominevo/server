---
id: D1244
title: An addon offers its notification rules through one capability, and people reach them through one door that decides access
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/capabilities/notification-source.cap.ts
  - packages/types/src/capabilities/app-rules.cap.ts
  - packages/system/src/builtins/app-rules/**
---

## Context

An addon can raise its own notification (D1230), but the RULE behind it had no common place.
The calendar reminders brought a capability of their own (`calendar-notifications`), with its
own access checks and its own screen. The next addon would have written a second one, and each
copy is a chance to forget that one person must not read or change another person's rule.

## Decision

**An addon that offers notification rules registers `notification-source`, and nothing else.**
It owns the kinds, their form, their texts, the stored rules and when one fires; it sends
through `notification-send`. The capability is internal and has no route.

**People reach those rules only through `app-rules`,** a hub singleton that decides access
before an addon is called, and checks the addon's answer again before it is handed on. A person
sees and changes the rules they own, of `personal` kinds whose feature they hold; somebody
else's rule is `not-found`. An administrator sees all and may create for another person. Device
credentials, share links and tokens that are no person are refused.

- Targets are judged by the door: the form's target fields, the id of any known target anywhere
  else in the config, and the `targetIds` of what was stored. A stored target whose device is
  gone does not block an edit; one that belongs to another person does.
- A save merges `config` by top-level key (`mergeRuleConfig`), so a client that cannot draw a
  field cannot erase it. What was merged onto is sent as `ifRev`: a change stored in between is
  answered `conflict`.
- A refused change is an ANSWER with a code, never a throw. A read that failed is a throw in the
  addon and `unavailable` at the door, for an addon that is installed but not running too.

## Consequences

- A new source of rules needs no change in the core, in the web admin or in an app.
- `config` is opaque: the hub cannot search or migrate it. Its schema is the addon's.
- `targetOptions` is `null` as soon as ONE holder of targets does not answer: a form then says
  that the choices cannot be read, for every target.
- A rule never changes owner. Giving it to somebody else is a new rule.
- When a person is deleted, `local-auth` asks the door to tell every addon (`removeUser`). An
  addon that is off at that moment keeps the rows; the door logs it. An addon must therefore not
  send for an owner who no longer exists.
- A change that times out is answered `unavailable`, and may have been stored: the form reads
  the list again.

## Enforcement

`packages/system/src/builtins/app-rules/__tests__/app-rules-access.spec.ts`: one block per rule
above, with a provider that checks nothing, each seen failing with its check removed.
`server/backend/src/__tests__/cap-routers/app-rules-caller.router.spec.ts`: the caller is the
session, a `caller` field from the client is discarded, a share link does not get in.
