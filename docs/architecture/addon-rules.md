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
   provider per addon, with all its kinds. Import it from `@dominevo/types/notification-source`,
   with the schemas and `ruleDevicesOf`: it is not on `@dominevo/types/addon`, which every runner
   loads ([D28](../decisions/adr-0028.md)).
3. `listKinds`: what can be created. `level: 'personal'` belongs to one person, `admin` is a
   house rule. `feature` names the app feature a person needs. `form` is an ordinary settings
   form; use `notification-target-multiselect` for the targets. `defaults` is the config a new
   rule starts with. Texts are in the asked `locale`. With `ownerUserId`, every choice in the
   form is one THAT person may see.
   - `description`: a few words, shown under the label in a list. `help`: the full explanation, for the
     form, which then leaves `description` out.
   - `audience: 'admin'`: only administrators may have rules of this kind; absent = everyone. It is only
     for a screen to show, and it is not `level`. The addon itself refuses, at a save and at a send.
   - `deviceFields`: the top-level `config` keys that hold a device id or a list of them. The hub
     then saves a rule only when its owner sees every one of these devices.
   - `targetFields`: the top-level `config` keys that hold notification targets. The hub checks them
     on save and takes them out of what a reader of a house rule gets, the form included.
   - `houseRules: 'readable'` shows a house rule, read-only, to a person who holds the feature and
     sees every device it names. Absent = administrators only. That person is not told where the
     rule sends, but reads its `name`, its `summary`, the rest of `config` and the texts of the form
     (labels, titles, descriptions, placeholders). The hub finds a target by its id, never by its
     name: write no target, and no name of somebody's phone, in any of these.
4. `listRules` answers `{ rules, unreadable? }`: with `ownerUserId`, that person's rules only, a `one-per-person` rule they never
   saved included (`rev: 0`, the defaults). **A failed read throws.** An empty list means there
   is no rule. One stored row you cannot read goes into `unreadable` with its id; the others are
   answered. `targets` says where the rule sends: `{ kind: 'ids', ids }` with EVERY target. **An
   empty list means nothing is sent**, and the web admin warns about a rule that is on and has one.
   `{ kind: 'own-devices' }` (all of its owner's, later ones included) is only for a person who chose
   exactly that; never answer it because the list is empty.
   `lastSentAt` is when it last sent something. `{ kind: 'not-shown' }` is the hub's word, not
   yours: a rule you answer with it is unreadable.
5. `saveRule`: validate `config` with your own schema and answer `invalid` with the field paths.
   Keep a stored key you do not know. Grow `rev` with every stored change, and answer `conflict`
   when `ifRev` is not the stored one. Answer `not-found` when the stored rule has another owner.
   `delivery` is the hub's own part of a rule, beside `name`: store it as it is, answer it in
   `SourceRule.delivery`, and leave it as stored when a save does not name it. When the rule fires,
   spread `keepInFrontField(keepInFrontMinOf(kindId, rule.delivery?.keepInFrontMin))` into the raise
   (from `@dominevo/types`; [D1278](../decisions/adr-1278-a-notification-kept-in-front-makes-the-others-quiet-on-that-phone-and-is-judged-at-the-push.md)). Never draw it in your form.
6. `setRuleEnabled`, `deleteRule`, `testRule` (sends once, stores nothing), `removeUser`. Every
   change takes an optional `locale`: answer issues, refusals and `summary` in that language.
7. When a rule fires, raise with `notification-send` under an occurrence key that names the rule
   and the moment, so a restart does not send twice. If not everybody may see what it is about, name
   `notification-audience` in the manifest, answer it, and send `subject: { ids }` with every raise, through `raiseAboutSubject`
   ([notifications.md](notifications.md)).
   **A notification that tells of a danger (smoke, water, gas, an intrusion) must be raised at
   `priority: 4` or 5.** Under that, the default 3 included, it can arrive without a sound, banner
   or wrist tap on a phone where another notification is kept in front
   ([D1278](../decisions/adr-1278-a-notification-kept-in-front-makes-the-others-quiet-on-that-phone-and-is-judged-at-the-push.md)).
   There is no other way to say it: the `alarm` category is refused.
8. **Judge the owner again when you send.** A rule outlives its owner's access. The owner must
   exist, be enabled and be an administrator or hold the kind's feature, and must still see the
   devices the rule names. If not: do not send, say it once in the log, keep the rule. If that
   cannot be read, the send stays owed. Model: `calendarAccessOf` in
   `packages/types/src/auth/calendar-people.ts`.

## At the door

`app-rules` is what screens call: `listSources`, `list`, `save`, `setEnabled`, `delete`, `test`,
each naming the `addonId`. The provider is never reached by a call the door refuses.

- `listSources({ ownerUserId? })` answers the kinds the caller may use and `targetOptions`, the
  targets the owner may use: the only place a form reads its choices from, and the set `save`
  checks an ADDED target against (a stored one stays, whoever it belongs to). It holds what could be
  read, so it may be INCOMPLETE: the targets of an addon that is not running, or does not answer,
  are missing and the others are offered. An id that is missing from it is therefore never called
  gone; only a present `knownTargets` says that. An added target that is not found while some could
  not be read is refused as `targets-unreadable` ("cannot be checked right now"), not as
  `target-not-allowed`. `null` = there is nothing to offer because targets could not be read; an
  empty list = every target was read and none is for this owner. Each option says whether it is
  `enabled`; an option without it makes no claim (not known, not "on").
- The reader of a house rule gets its kind without the target fields. While an addon that RUNS does
  not say its targets, the whole form and the defaults are left out, because a target the kind did
  not declare could not be told from any other word. An addon that is not running does not do that.
- `list` answers `{ rules, sources }`. A source is `ok`, `partial` (`skipped` = how many kinds or
  rules were left out; an administrator also gets `skippedIds`) or `unavailable`. Neither of the
  last two is ever "no rules". A person is named only the addons `listSources` shows them.
  `mine: true` narrows an administrator to their own rules.
- A rule whose `targets` are `ids` carries `knownTargets`, `{ id, label, enabled }` for each id. An
  id that is missing from it is gone: the target does not exist any more, and it never means
  anything else. When the caller may not see one of the targets, or one could not be read, the WHOLE
  field is absent and a screen claims nothing about any of them. A target that belongs to nobody
  and that an administrator chose for a person is in it, though not in that person's
  `targetOptions`. A reader of a house rule (`not-shown`) never gets it. Every change that answers a
  rule (`saved`, `conflict`) answers the same `knownTargets` as `list`.
- "Nothing is sent" may be said in two cases only: `targets.ids` is empty, or `knownTargets` is
  present and every id is switched off or gone. A stored target that the addon will refuse, because
  it is another person's, cannot be told: `knownTargets` is absent then. For a choice not saved yet, use `enabled` of the options.
- `save` refuses a device its owner does not see (`device-not-visible`, with `deviceIds`), and
  refuses too when that cannot be read (`devices-unreadable`). A house rule is saved by an
  administrator only.
- A person who reads a house rule gets `targets: { kind: 'not-shown' }` ("it sends somewhere, you
  are not told where"), `config` without its target fields (the declared ones, and every target
  field of the form, declared or not) and without the ids in `targets`. The kind they get has no
  target field either, in `defaults` or in `form`, and nothing else there that names one of its
  targets, or a target the hub knows (a choice, a default, a `showWhen`, a field, tab or section
  whose `key` or `id` is one). While the hub cannot read all its targets, that person gets the kind
  with an empty `form` and empty `defaults`; `targetFields` and `deviceFields` name only what is
  left. A save or a test whose target field says `not-shown` is refused
  (`target-not-allowed`).
- `save` merges `config` by top-level key: an absent key keeps its value, `null` clears it.
- Reads wait at most 5 s for an addon, changes 10 s; one slow addon does not hold the others.
- A change is always answered: `saved`, `done`, `invalid`, `conflict`, `not-found`, or `refused`
  with a code. The door's own codes are `APP_RULE_REFUSAL_CODES`; an addon may answer others, so
  show `message`, which is in the asked language.

## Reading the answers in an app

Kinds and rules are read ONE BY ONE, by the hub and by every app. One that an app cannot read (a
field type, a `targets.kind` or a status of a later version) is left out and counted; the others
stay usable. An unknown status of a change is a refusal, never a success. One example of every
shape: `appRulesContractFixture` from `@dominevo/types/testing`
(`packages/types/src/capabilities/__tests__/fixtures/app-rules-contract.ts`), which the hub's specs use too.

The web admin lists and edits these rules; the calendar digests and the device reports are among them:
[notifications.md](notifications.md), "The rules of the apps".

An app may draw the rules of one person as its own page, with the viewer kit's `useAppRules`
(`scope: 'mine'`) and `RuleForm`: the Notifications tab of the Media settings is one
(`packages/addon-media-library/src/rn-app/use-media-notify.ts`). It names no kind. It draws the
personal, one-per-person kinds in the declared order, and asks the hour and the phones once for all
of them, though each rule keeps its own: rules that differ are shown as different until the person
picks. An administrator's `targetOptions` hold everybody's phones and do not say whose they are, so
"all my phones" comes from `personalDeviceApp.listMine`.

A rule that sends at a set time (a digest, a weekly list) does not need its own scheduler:
[timed-summaries.md](timed-summaries.md).
