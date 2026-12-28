---
id: D1301
title: A notification rule says what it does when its service value is not known, and reads it as its owner
status: accepted
date: 2026-12-27
applies-to:
  - packages/types/src/notification/service-value-gate.ts
  - packages/addon-post-analysis/src/notification-center/service-value-cache.ts
  - packages/addon-post-analysis/src/notification-center/service-value-guard.ts
  - packages/addon-post-analysis/src/notification-center/service-value-merge.ts
  - packages/addon-post-analysis/src/notification-center/service-value-privacy.ts
  - packages/addon-post-analysis/src/notification-center/readable-history.ts
  - packages/addon-post-analysis/src/notification-center/withheld-logger.ts
---

## Context

A notification rule can now apply only while a service says so: "a person in the garden, only while
no rain is expected". A service is often unreachable for a while: a provider on the internet, an
account that needs a new sign-in, an addon that restarts.

D1287 lets only true act, and every other gate of a rule is silent when it cannot read. For a
service that would make a dead provider hide the person in the garden, with nothing to show for it.
But for "rain is expected, bring the cushions in" a notification on no forecast is noise. Neither
answer is right for both rules.

A rule can also belong to one person, and a service can have items of one person. An addon's own
call reads the house's items only (D1286), and the Notification Center is an addon.

## Decision

**The rule stores the choice, `whenUnknown: 'notify' | 'skip'`, and the default is `notify`.** The
value itself stays three-valued: the choice decides only what not known does, never what false does.
The hub writes the choice on every save, so a later default cannot change a stored rule. Both
testers say that the value was not known and what the choice did.

**The value is read as the rule's owner, at every read.** `services.readForOwner({ userId, refs })`
answers what that person reads now, features and own items included. It takes the notification
centre's own call, known by the addon id the hub stamps, and nothing else: a session is refused, an
administrator's too, and so is every other addon. A rule with no owner reads the house.

**What the gate of a personal rule says is its owner's to know.** Only the owner sets it. While it is
there, somebody else changes its name, its tags and whether it is on, and nothing more: every other
field is the owner's, one added later included, because a delivery follows the value. A save is
judged by what the rule does after it, not by which defaults it writes out, and what goes with a rule
(its AI text, the phones of others, its waiting deliveries, a silence for everybody) follows the same
line. Removing the gate is open to whoever may edit the rule. Whether the rule fired is told to the owner alone too: its deliveries, last runs and windows are left out of
what anybody else reads, by a mark written when it fires, and the log says that the outcome is
withheld. A test by somebody else leaves the gate and the cooldown out.

**A patch without the gate keeps it; `null` removes it.** `conditions` is replaced whole by a patch,
and an editor that does not know the gate sends the others without it.

This is an exception to point 2 of D1287, for this gate alone. Automations, actions and schedulers
have no such choice: there, not known never acts.

## Rejected

- **Not known never notifies**, like the other gates. A silent rule is not seen to be broken.
- **Not known always notifies.** Wrong for a rule whose whole subject is the value.
- **An owner in the input of `read`.** The door's reader is the session (D1286). A separate method
  keeps that true for everybody who has one.
- **Personal rules name the house's items only.** The forecast of one's own place is the first thing
  a person asks for.
- **Remove by leaving out, as for the other conditions.** An older app would drop the gate at the
  next save of anything, and the rule would notify when it should not.

## Consequences

- The gate is in the served condition catalog since the web admin draws it (planning#1662). An editor
  without a field for it keeps it on a save.
- The notification centre can read one person's values by their account id. It runs nothing that way.
- An administrator who wants to change the targets or the timing of such a rule removes the gate first.
- Its log lines are missing for whoever looks into why it did not notify: the owner asks the tester.
- The hub's own readers that name no person (a track's notifications, the occupancy audit,
  the last trigger of a rule in the external-home export) do not count its deliveries.
- An Action keeps a trace of its own runs, and it may carry what the rule passes to it.
- A draft in the dry run or in the summary preview is read as the house, whatever owner it names: its
  author is not known there.
- A scheduled summary reads the value once, when it is sent, and is not sent at all when the gate does
  not pass.

## Enforcement

- `packages/addon-post-analysis/src/notification-center/__tests__/state-summary-service-value.spec.ts`:
  the scheduled summary, its preview and its test.
- `packages/addon-post-analysis/src/notification-center/__tests__/service-value-gate.spec.ts`: both
  choices, two owners, the partial patch, the refusals, both testers, the dwell notice.
- `packages/addon-post-analysis/src/notification-center/__tests__/service-value-privacy.spec.ts`: what
  testers, status, logs and records say of a personal rule, and who may change it.
- `packages/addon-post-analysis/src/notification-center/__tests__/service-value-withheld.spec.ts`: the
  history, the last runs, the windows and the log as others read them, and the check at the write.
- `packages/system/src/builtins/services/__tests__/services-access.spec.ts`: whose items
  `readForOwner` reaches, and that the notification centre alone calls it.
