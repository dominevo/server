---
id: D1265
title: A notifier kind says what a person may do with it, and the rest is an administrator's
status: accepted
date: 2026-12-26
supersedes:
covers:
  - packages/types/src/notification/person-notifier-policy.ts
  - packages/system/src/builtins/core-notifier/own-notifiers.ts
---

## Context

A person who is not an administrator adds and changes their own notifiers (planning#1600). A notifier
makes the hub send a request, and several kinds take the address from the form: a webhook, a
self-hosted server, a mail server. With them any person of the house could make the hub call any
machine it reaches and read from a failed test whether something answered.

The first version accepted every field of the form. A review then showed a second way: an administrator
makes a Telegram notifier with their own bot token and gives it to a person, who changes only the chat.
The hub keeps the token, so the person writes to any chat as that bot.

Filtering addresses (refuse private ranges, follow redirects, resolve names twice) was rejected: a
house has its legitimate servers in exactly those ranges, and such a filter is only as good as its last
exception. A list of kind names in the app was rejected too: a new kind would be open by omission.

## Decision

A kind declares on its descriptor (`person`) whether a person may add one, which form keys are the
account a person fills, and which are preferences. What is not declared is an administrator's, and so
is a kind that declares nothing. A person may add only a kind whose messages go to a fixed vendor host;
an optional custom server stays an administrator's. A notifier that holds a value a person could not
have set leaves the person its name, its switch and its preferences. The account of a notifier changes
only when every stored password of it is typed again in the same change.

## Consequences

- One function set (`person-notifier-policy.ts`) decides, in the hub and in the app. A method that takes
  an address and is opened to a person asks it; `discoverTargets` and `probeTargetConfig` stay an
  administrator's.
- A person who changes the chat of their own bot types the token again: the hub cannot tell whose token
  it is.
- A person sees no address, no reference to a stored secret and no text of the remote side.
- An administrator's write goes through another door and is not in the queue of a person's change. The
  row is read again right before the write, which narrows that window and does not close it.

## Enforcement

`packages/addon-notifiers/src/__tests__/person-policy.spec.ts` fails for a kind nobody decided about and
for an address among a person's keys; `own-notifiers.router.spec.ts` in the backend drives the rule
through the real router and door.
