---
id: D1320
title: A person links an AI account of their own, and only their conversations use it
status: accepted
date: 2026-12-29
applies-to:
  - packages/types/src/capabilities/ai-own-accounts.ts
  - packages/addon-ai/src/own/**
  - packages/addon-admin-ui/src/pages/system/OwnAccountsCard.tsx
  - packages/system/src/builtins/local-auth/person-removals.ts
  - packages/system/src/builtins/local-auth/person-removal-record-kinds.ts
  - server/backend/src/api/trpc/keychain-tables.ts
  - scripts/check-personal-kinds-named.ts
---

## Context

The models online of the hub are the administrator's: their key, their bill. A person who already
pays a service could not use it in Chat unless the administrator typed that person's key into a
provider of the house, where everybody's runs would spend it and an administrator could reveal it.

The removal of a person was tried once per step and its failures were only logged. An addon that was
down at that moment kept what it had of the person, and nothing asked it again. The models a person
chose (`assist-choices`) were not removed at all.

## Decision

A person links accounts of their own through `ai-assist`: one per service, from a closed list, each
service at one address the hub holds. The account answers that person's conversations and nothing
else.

- **The key.** It is a keychain secret of a `personal-` kind. No method returns it, whole or in part.
  A service's error text is read inside `serviceFetch` and replaced there; a refused input is not
  quoted in its error; a log line has the service, one word and the account's id.
- **Whose it is.** The person is the caller of the session, never a field of an input, and only
  somebody who signed in themselves. The hub states that on every data-plane request
  (`x-dominevo-user-session`, a header only the hub writes): it is not read off anything that is
  there for another purpose, such as the ticket a request carries. The store's query has the owner in
  it, so an id of another person is answered as one that never existed.
- **Asked at use.** A list is no permission. Before every call the switch, the owner, the ticked model
  and the key are read again (`OwnCalls.admit`). Turning the switch off, removing an account or
  removing its person also stops the runs in progress on it. A removal stops them twice, before the
  key goes and after it, so a run that began in between ends too.
- **Always theirs to take back.** Seeing which accounts they have and removing one asks only that the
  person signed in themselves: not the `ai.assist` feature, and not that accounts are allowed.
- **The true reason is told.** `mayUse` says whether the assistant is there for the person, apart from
  the administrator's switch. A typed key whose account has no credit left is answered `quota-over`,
  not `not-reached`. A quota with no end named is over for `RETRY_QUOTA_AFTER_MS`: hub and app read
  the same rule from `quota-end.ts`.
- **No caller, no account.** The paths of the house (`llm.generate`, the policy's lists, benchmarks,
  automations, `generate` and `translate` of `ai-assist`) refuse a profile made for an account.
- **Bounds.** Trying a key: 5 in 10 minutes and 30 a day for a person, one at a time, 40 in 10 minutes
  and 200 a day for the hub. The runs of a minute apply to conversations on an own account; the
  tokens of a day do not, and nothing is written to the administrator's usage table.
- **What an administrator has.** A switch for everybody, and who linked which service. The generic
  doors to rows and secrets (`storage-admin.readRecords`, `keychain-admin`) leave `personal-` kinds
  out, and a reveal that is refused is written to the audit with who asked. The API's store methods
  (`settings-store`, `data-store-provider`) serve no table of the keychain, whoever calls.
- **How far the promise goes.** It covers the product's screens and methods. Whoever administers the
  machine the hub runs on is trusted, as for every other secret of the hub.
- **Removing a person.** `local-auth` writes down what has to go before it deletes the person, strikes
  each step off as it ends and repeats what is left, also after a restart, until nothing is. Notes
  that could not be read at the start are read again on the timer. When deleting the person fails, the
  note goes only if the person is known to be still there.
  `ai-assist.removeUser` is a step: keys, rows and choices.

## Consequences

- A new kind that holds what is one person's is named `personal-…`, and is then outside the generic
  doors of the administrator without more code. A secret of it cannot be recovered for the person:
  after a keychain reset they enter it again.
- A step of a person's removal may run twice, and has to be harmless when it does. An addon that is
  gone for good is asked once an hour.
- A service that gives an account no key of its own, or needs an address of its own, cannot be linked.
- A model the service adds later is listed and not ticked. An own model sees pictures only when its
  person picked it, never for a model of the house.
- The encrypted system backup carries the keys like every other secret of the keychain.
- Known limit: the accounts are bound to the person's user, so an administrator's password reset
  leaves them linked and does not suspend them.
- The counts of the tries are in memory: a restart begins them again.

## Alternatives rejected

- **A provider of the house marked as somebody's.** Every reader of the providers would have had to
  honour the mark, and the first that forgot would have spent a person's money.
- **An address the person can type.** It is a way to make the hub send requests where it should not,
  and a key to a server nobody checked.
- **Finding removed people by comparing ids with the list of users.** A list that could not be read
  would have deleted everybody's keys.

## Enforcement

- `packages/addon-ai/src/__tests__/`: `own-accounts`, `own-chat`, `own-calls`, `own-service-answer`,
  `own-key-tries` and `own-models` specs, over a service that only pretends.
- `server/backend/src/__tests__/cap-routers/ai-assist.router.spec.ts`: closed inputs, the caller, and
  a refused key that is not repeated.
- `packages/system/src/builtins/local-auth/__tests__/person-removals.spec.ts`, the keychain and
  records specs named SECURITY, and `check-secret-fields-declared` for the key field.
- `server/backend/src/__tests__/cap-routers/keychain-tables.router.spec.ts`: every store method of the
  API, for every table of the keychain.
- `scripts/check-personal-kinds-named.ts`: a kind that says which person and keeps a secret is named
  `personal-…`, or is on a list with the reason why its secret is not that person's alone.
