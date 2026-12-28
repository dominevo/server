---
id: D1307
title: Models are chosen by ability, Automatic is an ordered list, and consent is asked for a group
status: accepted
date: 2026-12-28
supersedes:
applies-to:
  - packages/types/src/capabilities/account-quota.ts
  - packages/types/src/capabilities/ai-assist.cap.ts
  - packages/types/src/capabilities/llm.cap.ts
  - packages/addon-ai/src/abilities/**
  - packages/addon-ai/src/assist/automatic.ts
  - packages/addon-ai/src/assist/cloud-consent.ts
  - packages/addon-ai/src/assist/home-consents.ts
  - packages/addon-ai/src/provider-accounts.ts
  - packages/addon-ai/src/quota/**
---

## Context

[D1233](./adr-1233-a-person-asks-the-hubs-model-through-ai-assist-one-chosen-profile-a-stated-reach-and-no-text-kept.md)
gave people one model, chosen by the administrator. One model cannot be the best
at writing, at pictures and at questions about the home, and when it was off
nobody was served although another one was there. The profile also said what it
could do with one hand-set switch, which nothing checked, so a model that could
not see pictures answered about a picture with confidence.

With more than one model a person's yes needs a new unit. Asking again at every
change of model teaches people to press yes; one yes for "online" covers a
service the person was never shown.

## Decision

**A model has abilities, and each says where it comes from.** A profile carries
`chat` and `pictures`, each `declared` (somebody said so), `table` (the
built-in list), `server` (the provider's own answer) or `tested`, with the last
test. A declaration alone switches nothing on for a model no table knows: a passed test
does. A wrong answer switches the ability off; a test that got no answer (unreachable,
too slow, refused, cut short) says nothing and leaves it as it was. A test asks a fixed question about
a fixture: nothing of the home is in it and no function is offered. A test of an
online model runs only after the administrator confirmed that test.

**Automatic is an ordered list per ability** (`chat` and `pictures`), written by
the administrator and walked in order; what a model may do in the home, answer
about it or propose a change, is allowed per model. The walk goes on
to the next model when the account of this one takes no more requests, or when a
model at home does not answer. It never goes on after the first word reached the
person, nor after a change of the home was proposed. A model is never in a list
because it exists: online ones are added one by one, each allowed for the
destination that was shown.

**Consent is a list of pairs.** The app sends, for every online destination it
offered, the pair of the destination and whether that service may use what it is
sent (`usesYourData`, which the administrator declares on the provider account).
One question shows the whole group and one yes covers it. A destination that
joins the group, one whose address changes and one whose mark changes are not in
what was accepted, so the person is asked again, with the new ones marked. The
photo and the home are separate questions. Taking back the yes about the home takes back all of
it, also for a service that is switched off at that moment. The hub keeps only the yes about the
home, per person; the others belong to the app and are sent with each request.

**A quota belongs to the provider account**, that is a provider and its key, and
every profile that uses the account spends the same one. The windows are
declared by the administrator or read from the headers of the provider's own
answers, by header name. What was used and until when the account rests survive a
restart. An account used for its free quota only stops at the declared limit,
and serves nothing while none is declared. The code holds no table of any
provider's free quota.

## Consequences

- An answer left without the home for want of that yes says why (`homeLeftOut`): the
  person said no, or nobody could be asked.
- One policy shape and one request shape. The old fields are read by the
  migration only, and the migration gives the model people had every use it
  already had.
- The daily limit of tokens per person counts online models only, because it
  protects a bill; an unset limit is none. A number an administrator stored
  stays, and from now on it counts less.
- Quotas know nothing of language models: another kind of account can use them.
- A quota is an estimate between two answers of the provider. The provider's
  answer always wins over the count, in both directions.
- The mark is a statement of the administrator. The hub cannot verify it, so an
  account marked nowhere reads as "may use" when it is for the free quota only.
- `generate` and `translate` accept a request with no `accepted` list, so apps
  built before the list keep working. That yes named nobody, so it covers one
  online destination, the first of the list that knows the languages, and never
  a marked one. When it rests the run goes on to a model at home or ends at the
  limit, never to another online one. The answer names the model. The chat
  always asks.
- An answer about a picture that already read the home stays with its model. When
  that one takes no more requests the run goes on only to a model that has a yes of
  its own for the photo, for the text and for the home, and ends at the limit
  otherwise: nobody is asked for one half way.
- Of two answers about the home of one person the one that arrived later holds,
  whichever is checked first.
- A model a person chose stays their choice when it is not offered any more, and is
  marked. The hub puts no other in its place, because that is what they chose
  against.
- A server at home that only forwards a model has an account online: it takes the
  mark and a quota as soon as a profile uses such a model. While no profile does,
  they stay stored without effect, and are there again with the next such model.
- The picture switch of before, when it was off, is migrated as off for every type
  of provider: a later save never switches it on by itself.

## Enforcement

Specs, each seen failing without its gate: `automatic`, `assist-one-online`,
`chat-models`, `chat-photo-home`, `assist-choices`,
`home-consents`, `chat-home`, `abilities-migration`, `ability-tests`,
`provider-account`, `account-calls`, `free-quota-served`, `quota-book` and `quota-windows` in
`packages/addon-ai/src/__tests__/`; `old-policy-fields` keeps the old fields out
of everything but the migration.
