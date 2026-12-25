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
The calendar reminders brought a capability of their own, since removed, with its own access
checks and its own screen. The next addon would have written a second one, and each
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
  else in the config, and the `targets` of what was stored. A save judges only the targets it
  ADDS. A stored one stays or is taken out, whoever it belongs to: its device may be gone, or its
  owner may be an administrator no more, and neither may stop them from muting the rule or
  switching it off. Whether it still receives is judged by the addon when it sends.
- Targets are a value with a kind, "all of the owner's devices" or a list, so an empty list can
  only mean "none": nothing is sent. No code answers "all of the owner's devices" for an empty
  list; it stays in the schema for a person who chooses exactly that.
- Devices a kind declares (`deviceFields`) are judged against the OWNER's live access at every
  save. An answer that cannot be read refuses. The addon judges again when it sends, because a
  rule outlives its owner's access.
- A house rule is for administrators, unless its kind is `houseRules: 'readable'`: then a person
  who holds the feature and sees every device it names reads it, without its targets: `targets` is
  `{ kind: 'not-shown' }`, which only the door says, and the target fields leave `config` and the
  kind's `defaults` and `form`. The target ids are other people's phones. The door strips by the declared
  `targetFields`, by the form's target fields and by the ids in `targets`; it cannot judge free
  text, so the addon names no target in `name` or `summary`.
- Kinds and rules are parsed one by one. One bad item is left out, counted and named (`partial`);
  it never takes the list of its addon with it.
- A save merges `config` by top-level key (`mergeRuleConfig`), so a client that cannot draw a
  field cannot erase it. What was merged onto is sent as `ifRev`: a change stored in between is
  answered `conflict`.
- A refused change is an ANSWER with a code, never a throw. A read that failed is a throw in the
  addon and `unavailable` at the door, for an addon that is installed but not running too.

## Consequences

- A new source of rules needs no change in the core, in the web admin or in an app.
- `config` is opaque: the hub cannot search or migrate it. Its schema is the addon's.
- `targetOptions` is what could be read, and it may be incomplete: one addon that is broken or
  switched off must not stop everybody from choosing the targets of the others. It is `null` only
  when there is nothing to offer because targets could not be read. "Gone" is concluded from a
  present `knownTargets` and never from an id that is missing in the options. An added target that
  is not found on an incomplete read is answered `targets-unreadable`, not `target-not-allowed`.
- An addon that is installed, offers targets and is not running counts as not read
  (`listAllNotificationTargets` asks the addon roster), so `knownTargets` is absent for a rule that
  names one of its targets. It does not take the form from the reader of a house rule; an addon that
  runs and does not answer does. A target of a stopped addon that a kind names without declaring it
  may then be in that form.
- A listed rule, and the rule in the answer of every change, says which of its targets are on, off
  or gone (`knownTargets`). It is about all of them or it is absent: an entry left out can only mean
  "gone", so a screen may say that nothing is sent without guessing (planning#1574).
- What the contract cannot say: that a stored target will be REFUSED when the rule sends, because it
  belongs to another person and the owner is an administrator no more. The owner may not be told of
  that target, so `knownTargets` is absent and the screen warns of nothing, although nothing is sent.
- A rule never changes owner. Giving it to somebody else is a new rule.
- When a person is deleted, `local-auth` asks the door to tell every addon (`removeUser`). An
  addon that is off at that moment keeps the rows; the door logs it. An addon must therefore not
  send for an owner who no longer exists, is disabled or lost the kind's feature.
- The schema is frozen: an app in a store cannot be updated with the hub. Later changes only add
  (`ifRev` on enable and delete, a rule id on `test`, tags).
- A change that times out is answered `unavailable`, and may have been stored: the form reads
  the list again.

## Enforcement

`packages/system/src/builtins/app-rules/__tests__/app-rules-access.spec.ts`: one block per rule
above, with a provider that checks nothing, each seen failing with its check removed.
`app-rules-devices.spec.ts`, `app-rules-reader.spec.ts` and `app-rules-partial.spec.ts` beside it:
devices, house rules, what their reader is not told, and the item-by-item reading. `packages/types/src/capabilities/__tests__/app-rules-contract.spec.ts`
parses the fixture the apps test against (`appRulesContractFixture`, `@dominevo/types/testing`).
`server/backend/src/__tests__/cap-routers/app-rules-caller.router.spec.ts`: the caller is the
session, a `caller` field from the client is discarded, a share link does not get in.
