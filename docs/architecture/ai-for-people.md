---
title: AI for people — a person asks the hub's model
last-verified: 2026-12-29
applies-to:
  - packages/types/src/capabilities/ai-assist.cap.ts
  - packages/types/src/capabilities/ai-assist-schema.ts
  - packages/addon-ai/src/assist/run.ts
  - packages/addon-ai/src/assist/reach.ts
  - packages/addon-ai/src/assist/served.ts
  - packages/addon-ai/src/assist/cloud-consent.ts
  - packages/addon-ai/src/assist/chat-contract.ts
  - packages/addon-ai/src/assist/chat-plane.ts
  - packages/addon-ai/src/assist/chat-offer.ts
  - packages/addon-ai/src/assist/chat-run.ts
  - packages/addon-ai/src/assist/chat-loop.ts
  - packages/addon-ai/src/assist/home-functions.ts
  - packages/addon-ai/src/assist/home-consents.ts
  - packages/addon-ai/src/assist/home-free-answers.ts
  - packages/addon-ai/src/assist/chat-looks.ts
  - packages/types/src/capabilities/home-read.cap.ts
  - packages/types/src/capabilities/home-change.cap.ts
  - packages/addon-admin-ui/src/pages/system/ai-models/policy-write.ts
  - packages/addon-admin-ui/src/pages/system/ai-models/use-ai-policy.ts
  - packages/addon-admin-ui/src/pages/system/ai-models/AutomaticDialog.tsx
  - packages/addon-admin-ui/src/pages/system/ai-models/OnlineModelsCard.tsx
  - packages/addon-admin-ui/src/pages/system/ai-models/use-ability-tests.ts
  - packages/addon-admin-ui/src/pages/system/ai-provider-terms.helpers.ts
  - packages/addon-ai/src/own/own-calls.ts
  - packages/addon-ai/src/own/own-accounts.ts
  - packages/addon-ai/src/own/own-models-served.ts
  - packages/addon-ai/src/own/service-answer.ts
covers:
  - packages/addon-ai/src/abilities/derive.ts
  - packages/addon-ai/src/abilities/migrate.ts
  - packages/addon-ai/src/abilities/ability-tests.ts
  - packages/addon-ai/src/abilities/run-ability-test.ts
  - packages/addon-ai/src/assist/automatic.ts
  - packages/addon-ai/src/assist/run-gates.ts
  - packages/addon-ai/src/assist/chat-members.ts
  - packages/addon-ai/src/assist/choices-store.ts
  - packages/addon-ai/src/assist/model-ids.ts
  - packages/addon-ai/src/provider-accounts.ts
  - packages/addon-ai/src/client/metered-model.ts
  - packages/addon-ai/src/quota/windows.ts
  - packages/addon-ai/src/quota/answer-headers.ts
  - packages/addon-ai/src/quota/quota-book.ts
  - packages/types/src/capabilities/ai-abilities.ts
  - packages/types/src/capabilities/account-quota.ts
  - packages/addon-ai/src/assist/chat-body.ts
  - packages/addon-ai/src/assist/line-writer.ts
  - packages/addon-ai/src/stream/model-stream.ts
  - packages/addon-ai/src/assist/assist-provider.ts
  - packages/addon-ai/src/assist/bounds.ts
  - packages/addon-ai/src/assist/languages.ts
  - packages/addon-ai/src/assist/policy-store.ts
  - packages/addon-ai/src/assist/prompts.ts
  - packages/addon-ai/src/rn-app/past
---

# AI for people

An app a person runs (a viewer app, a plugin screen) can ask the hub's model to
write, rewrite, translate or fill a small structure. The surface is the
`ai-assist` capability; the decision record is
[D1233](../decisions/adr-1233-a-person-asks-the-hubs-model-through-ai-assist-one-chosen-profile-a-stated-reach-and-no-text-kept.md).
Models by ability, Automatic, consent for a group and quotas are
[D1307](../decisions/adr-1307-models-are-chosen-by-ability-automatic-is-an-ordered-list-and-consent-is-asked-for-a-group.md).
It is not `llm.generate`: that one is the administrator's and the hub's own.

## The capability

`ai-assist` is a hub-only singleton provided by the AI addon. Inputs are closed
(an unknown key is refused), and every method receives the caller the server
stamped; nothing a client sends says who it is.

| Method | Who | What |
| --- | --- | --- |
| `getAvailability` | any signed-in person | whether a run would be served, the reach, the limits, the languages |
| `generate` | `ai.assist` feature | text, or a value that fits a schema the app sends |
| `translate` | `ai.assist` feature | a batch of strings into one language |
| `cancel` | `ai.assist` feature | stops the caller's own run |
| `getChoices` / `setChoice` / `setOwnFirst` | `ai.assist` feature | the caller's own choice of a model per ability |
| `getPolicy` / `setPolicy` | administrator | the ordered lists, what each model may do in the home, the bounds |
| `getPeopleUsage` | administrator | calls and tokens per day, person and app |

`getAvailability` is deliberately outside the feature gate: a person without the
feature gets `hub-not-permitted` as an answer, before typing anything. A device
credential or a token is not a person and gets the same answer, from the read
AND from a run: the router admits a token scoped to the capability, its category
or its addon, so the provider checks the caller itself on `generate`,
`translate` and `cancel` (`may-use.ts`).

## What decides whether a run is served

In this order, and nothing reaches the model before the last one passes:

1. The policy and its models are read. A read that fails is `error` on a run
   and `unknown` on availability, never "not configured".
2. No model of the list can serve (none listed, all switched off, online ones
   without a permission in force, or on an account used for its free quota with
   none declared): `hub-not-configured`.
3. A model declares its languages and the one asked for is not among them: it
   is passed over. When that leaves none: `language-not-supported`.
4. The model whose turn it is goes somewhere the person did not accept:
   `consent-needed`, with the whole group (below).
5. What the caller sends, the batch or the requested output is over the policy:
   `too-long`. The count is everything of the caller's that reaches the model:
   the text, the instructions or context, the language tags and the schema as
   JSON. A translation whose strings together exceed the output cap is
   `too-long` as well, after the call.
6. The person's bounds: `limit-reached` (with the time to wait) or `busy`. The
   day of tokens is looked at only for a model online; when it cannot be read:
   `error`.

`hub-not-configured` and `language-not-supported` travel as the `reason` of
an `unavailable` answer; the others are statuses of their own. Every one is a
value, never a throw.

A model that runs at home may still be on its way to its node. The use starts the
download and the answer is `unavailable` with `reason: 'model-preparing'` and
`progress` (0 to 1; `null`: not known yet). It is a "not yet", not a fault. An
automatic choice goes on to the next model, and says `model-preparing` only when
none answered ([D1319](../decisions/adr-1319-the-engines-of-the-house-have-a-capability-of-their-own-and-a-model-is-fetched-when-a-profile-needs-it.md)).

A model of the list is used as it is: no default chain, no retry, no redirect
followed, and the hub's own instruction frame.
The engine's generate path has no tool calling, for anyone.

### Automatic, an ordered list

`policy.automatic` holds one ordered list per ability, `chat` and `pictures`.
A model stands there by its reference (`<addon>:<profile>`). `policy.features`
says, per model, whether it may answer questions about the home and whether it
may propose changes there. The words are open where they are stored: one this
build does not know is kept and ignored.

The list is walked in order (`run-gates.ts`). A run goes on to the next model
when the account of this one takes no more requests, or, for a model at home,
when it does not answer. It never goes on:

- after the first word reached the person, nor after a change of the home was
  proposed: a second model would write a second answer or a second card;
- because a service online is down or refuses: that is told;
- to a destination the person did not accept: it stops there and asks;
- to a second destination online, when the request named none (below).

An answer about a picture that already used the home stays with the model it
began on, although its account rests since. When that model takes no more, the
run goes on only to a model that already has a yes for the photo, for the text
and for the home; otherwise it ends `limit-reached`, and nobody is asked half
way.

Each model called has its own usage row. When every model that could answer
waits for its account the run ends `limit-reached` with
`reason: 'quotas-resting'` and `retryAt`, the first one back (`null`: nobody
said). A model at home that is merely busy wins over that: the answer is `busy`.

A person may name a model of their offer in a chat, by an opaque id
(`model-ids.ts`), and then nobody else answers. `getChoices` and `setChoice`
keep their choice for them; the hub never applies it by itself, the app sends
the model it means. A chosen model that is not offered now is given back as it
was chosen, with its ability in `notAvailable`: the app says so and the person
chooses again. A run that names it is refused (`model-not-available`). When a chat carries pictures and the model cannot see
them, the run goes to the pictures list.

### Abilities

A profile carries `chat` and `pictures`, each with its `origin`: `server` and
`table` come from the provider's answer and from the built-in list, `declared`
is somebody's word, `tested` is a passed test. A new model that neither its
server nor the table knows starts with a `declared` chat, off until its test
passes. A declaration alone is never on:
`declareAbility` refuses with `test-needed`, and so it does for pictures that are
off on a model the table calls text-only, unless its server says otherwise. `llm.runAbilityTest` asks the model
one fixed question, with a drawn digit for pictures, keeps an outcome and a
code, and switches the ability on or off by it: off only for a wrong answer. Nothing of the home is sent, no
function is offered and no redirect is followed. An online model is asked only
with `confirmOnline`; its calls are on the usage page as `ability-test`. A
missing secret, a model changed meanwhile and every test without an answer to
judge (an account that takes no more requests, a server that is unreachable or
too slow, a question turned away, an answer cut short) are refusals and leave
the ability as it was. What a model on the
operating system's own runtime sees is its node's word, never a test.

### Where the administrator chooses it

A save replaces the policy whole, so it names the read it was made on
(`revision`, a digest of the stored row). One made on an older read is refused
with `policy-changed` and writes nothing: a permission somebody took away
meanwhile never comes back with another save. The page reads again, keeps the
edits of a field and starts an order over from the list of now.

System → AI → Profiles is one list of models (`ai-models/ModelsSection.tsx`), and
under it what decides who answers:

- **Automatic** edits the order of the chat list. Every online model is drawn
  with the address it sends the text to, and saving the dialog is the yes to
  those addresses. A model that is off, resting or without Chat may stay in the
  list and is passed over; one the hub would refuse (key not readable, free quota
  not declared, no address), or has no verdict on yet, cannot be added. Photos has no order of its own: the
  page only says which model of the chat list looks at them.
- **Online models** holds the daily limit per person (off = `null`) and, per
  online model, whether what is in the home may go to it.
- **A model's dialog** switches its abilities (`llm.declareAbility`) and, for a
  model at home, its home permissions. An ability that was never proved, or whose
  last test failed, has a button to its test and no switch. Below them: the node or
  address it runs on, what its set-up lacks, Restart for a model at home, and a
  connection check that shows the answer of its service
  (`integrationInstances.testInstance`).
- **Add model** asks the server for its list (`llm.listModels`) and declares only
  what the server does not say. An ability nobody vouches for, Chat included, is
  stored as `declared` and goes on when its test passes. The record is created
  first: when a later step fails the page says the model was saved in part. Home is
  given only after the hub's verdict on the new record says it runs at home.

System → AI → Test runs the fixed tests one after the other
(`llm.runAbilityTest`) and never shows the model's words. A test without an answer
leaves the ability as it was. The hub cannot stop a test it started, so Stop only
keeps the next one from starting. The terms of an online account (uses what it is
sent, free quota only, limits) and how it stands are in its provider's dialog.

The page never decides itself whether a model is online: only the verdict's reach
says it. A provider's `online` means that ANY model of it is forwarded, so it says
nothing of one of them. Without a verdict, or with one given before the model or
its provider changed (`ai-models/verdict-age.ts`), a model is drawn neither at home
nor paid. The verdict has an entry for every profile of the hub, in a list or not,
so where a model sends text is shown before it enters a list.

- `setPolicy` replaces the whole policy, so each part of the page writes its own
  piece over the read in hand (`policyWrite`); models that are gone are left out.
  `onlineDestinations` carries only the destinations DRAWN as it saves: naming one
  is the yes to it. The hub refuses and writes nothing when a named one goes
  elsewhere by now (`destination-changed`), a listed model is gone
  (`profile-missing`), or a model ENTERS a list while online without its
  destination (`online-not-shown`), without the ability of the list
  (`ability-off`) or on a free-quota-only account with none declared
  (`quota-not-declared`). The refusal names the models, and so does the page.
- A model that is in a list already and is not named stays as it was: allowed, or
  not. So a change of the limit or of the home never gives or renews a yes, and
  taking a permission away works whatever the state of the model.
- The hub checks what the client names; it cannot know what was on the screen. That
  only drawn addresses are named is the page's duty.
- After any save the page reads the policy again. The fingerprint is echoed,
  never drawn.
- The verdict is computed per read and announces nothing, so the page reads the
  policy again whenever the profile or provider list it shows changes.
- A pending read is a placeholder and a failed one an error with nothing to edit
  or save: an empty list would read as "no model" and the next save would write it.
- A provider save sends only the terms changed in the dialog. The hub keeps what
  is left out, so a form that did not show them cannot erase them.

### The permission is for one destination

Where a profile sends text is a property of its provider's address, which can be
edited after the administrator allowed it. So the policy row stores, per online
model, the destination the permission was given for (`assist/cloud-consent.ts`):
the provider type, the address the client dials (scheme, host, port and path; no
credentials, no query, no key) and a **fingerprint**. The fingerprint is what is
compared, and it is computed in one function (`fingerprintOf`): an HMAC-SHA-256
over the profile id, the provider type, the base URL exactly as it is dialed and
the profile's extra headers, names and values in any order, because a gateway
may choose its upstream by a header, by a query parameter or by the user in the
URL. Its key is a random salt the hub mints once and keeps in the policy row;
the salt is never sent, so someone shown a fingerprint cannot test a guess of a
header value against it. No header value is stored in the policy row, shown or
logged, and neither the dialed URL, the shown address nor the fingerprint is in
a log line.

- **One writer at a time.** The policy row is written only through the store's
  `update`, which runs one change at a time and hands each the row as it stands
  at its turn. A change that throws, or does not settle within 30 s, fails for
  its caller, writes nothing and gives the turn to the next one.
- On every read and every run a permission counts only if the profile's
  destination NOW is the stored one. Otherwise the model is not served
  (`cloud-not-allowed`), and the others of the list still are.
- **Gone, not dormant.** The read that finds a profile going elsewhere removes
  the permission and takes the profile out of the lists, whoever reads. Going
  back to the old address asks again. A permission is work an administrator did,
  so one reading never destroys it: a read that fails changes nothing, a profile
  that reads as absent changes nothing, a secret that cannot be read leaves the
  destination unknown, and one that reads as going elsewhere must read so twice.
- Another model at the same address needs no new permission.
- A run that asks the model a second time (the repair of a structured answer)
  reads what is served again before sending: when the permission was withdrawn
  or the profile changed since the gates it ends `unavailable`, and when the
  destination is no longer one the person accepted it ends `consent-needed`. The
  first call stays accounted, and the log says `ai-assist repair call not sent`.

### The person's yes is for a group

The offer names every destination a run may use: its opaque `destinationId`, the
provider, the `reach`, `usesYourData` and whether its account rests. The app asks
once for all of the online ones and sends them back in `accepted`, pairs of
`destinationId` and `usesYourData`. A pair the hub does not find is a new one:
another address, provider type or header, or a mark that changed. The run then
ends `consent-needed` with the whole group, each entry with `isNew`, and `for`,
what the yes is about:

| `for` | Given with | Kept by the hub |
| --- | --- | --- |
| `text` | `accepted` of the request | no |
| `images` | `acceptedImages` of the request | no |
| `home` | `answerHomeConsent` | in memory, per person, until a restart |

A model at home needs no yes, and a group of such models never asks. `generate`
and `translate` without `accepted` accept ONE online destination under
`hub-cloud`: the first of the list that knows the languages, and not when it is
marked `usesYourData`. While its account rests the run goes to a model at home
of the list, or ends `limit-reached`; it never goes on to another online one,
nor follows the model there when its address changes under the run. A model at
home that moves online under the run, and is asked once more there, is that one
destination. Their answer names the `model` that gave it. A chat without `accepted` accepts none.

`answerHomeConsent` with `ask-again` takes back every yes about the home of that
person, whatever is offered at that moment and also when the offer cannot be
read; it needs no destination. `allow` and `not-this-time` name theirs. A no also
withdraws the yes for a destination that is not offered now. Of two answers of one
person the one that arrived later holds, in the order they arrive and not in the
order their checks end.

**The mark** is on the provider account, set by the administrator in
`saveProvider`. It cannot be set for a provider at home, unless one of its
profiles uses a model that is only forwarded online: such a provider has an
account like any other, with the mark, the quota and `freeOnly`. While none of its
profiles uses such a model they are hidden and without effect, but stay stored,
and hold again with the next one. They go when the address moves from a service
online into the house or out of it: that is another account, and only what the same
save says is of it. The hub does not verify
the mark. An account for its free quota only counts as marked until the administrator
says otherwise.

### Quotas of an account

An account is a provider and its key, and every profile of that provider spends
the same quota. The windows (requests or tokens; a rolling period, or a day that
resets at a fixed hour of a named time zone) are declared by the administrator,
or read from the headers of the provider's own answers by header name
(`quota/answer-headers.ts`). The code holds no figure of any provider.
`quota/` knows nothing of language models, so another kind of account can use it.

A call is reserved before it is sent and settled after. An answer "too many
requests", or a header that says nothing is left, makes the account rest until
the time it names; without a time, until the declared window ends, and with none
the account is tried again after 5 minutes. The count and the rest are in the
`account-quotas` record and survive a restart; a count that cannot be read is an
error, never "nothing used". Another key, address or header is another account
and starts at zero.

`freeOnly` stops every call of the account, those of the hub included, at the
declared limit, while it rests, and when no limit is declared. Any other account
goes on past a declared limit, and the provider decides.

## A person's own accounts

A person may link an AI account of their own ([D1320](../decisions/adr-1320-a-person-links-an-ai-account-of-their-own-and-only-their-conversations-use-it.md)):
one per service of a closed list (`own/services.ts`), with a key that is kept in the keychain. It
answers their conversations and nothing else: `generate` and `translate` never see it.

- **In the list.** `served.ts` puts the ticked models of the person's accounts before the list of the
  house, for the verb `chat` only. Automatic goes through them first, each account in the order it was
  added; with `ownFirst` off they are used only when picked. They need the same yes as any service
  online, and the yes is for the account, whichever of its models answers.
- **At the call.** `OwnCalls` is the only way out. It is asked with the caller, and reads the switch,
  the owner, the ticked model and the key again before every call.
- **When it does not answer.** The service's answer is read for one word: the key was refused, the
  account is used up, or neither. The first two are written on the account. A refused one leaves the
  offer until the person tries it again; a used-up one rests until the time the service gave, or for
  an hour. In Automatic the next model answers, and the chat says which account did not
  (`ownPassedOver`).
- **Bounds.** The runs of a minute count them. The tokens of a day do not, and no usage row is written.
- **The administrator** may turn them off for everybody (System → AI → Providers), which stops the
  runs in progress on them, and sees who linked which service.
- **Removed with the person.** `ai-assist.removeUser` is a step of what `local-auth` does when a
  person is deleted (`person-removals.ts`): written down before, repeated until it ends. The models
  they chose go in the same step.

## Reach

`reachOfProfile` answers `hub-local` or `hub-cloud` on every call. Local has to
be known; everything else is an online service:

- a model a node of the cluster runs is local;
- an endpoint whose address is loopback, a private or link-local range, a
  single-label name, or a name under `.local`, `.lan`, `.home.arpa`,
  `.internal`, `.localhost` is local;
- a catalog type that is an online service, a type the hub does not know, an
  endpoint with no address set, an address carrying credentials, a name with a
  trailing dot, carrier-NAT and overlay ranges, and a model tagged as forwarded
  are online.

A single-label name counts as local whatever it is: the hub keeps no list of
top-level domains, so `http://ai/` is local too. And a machine on the local
network that forwards to an online service cannot be told apart from one that
runs the model: only the model tag can say so. What the hub does rule out is
the address itself sending the text elsewhere: a person's call follows no HTTP
redirect, a 3xx is an `error`.

An IPv4 address written inside an IPv6 one is judged by the IPv4 address. A new
catalog type must be placed: the reach spec fails until it is.

## Bounds

Per person, in the hub's memory, with the day seeded from the usage rows:
runs per minute, runs in flight, tokens per UTC day. Plus the sizes: characters
in, characters out, strings per batch. Defaults: 6 a minute, 1 in flight,
no limit of tokens a day, 6,000 characters in, 4,000 out, 20 strings. A whole
answer of a service that reports no token count is charged a quarter of the
characters. A run that reached the model and was stopped, cut or failed with no
count is charged what was sent, by the same weight, plus the most output tokens
the call allowed: a model that thinks spends tokens the hub never sees, and
stopping it in time must not be free. A run that never reached the model costs
nothing: nobody accepted the connection, or the service turned the call away
(credentials, a limit, a bad request, an outage said at once). An outage said
late is charged: a gateway gave up on a model at work. Late is 5 seconds after
the service took a chat, and 15 seconds after the sending of a `generate` or a
`translate`, where the hub cannot tell when it connected (a dial gives up after
10). A model on a node is never charged for an `unavailable`, nor for a call that
fails because its agent is off: the node does not say whether the model had been
asked, and it passes on its own model server's failures with the same word. A
prompt that crashes the model mid-run is therefore free. When a `generate` or a
`translate` is cancelled the hub cannot tell whether it had connected either,
and charges it. The bounds apply to administrators too on this capability.

The day of tokens counts online models only: it protects a bill. A model at home
is bounded by the runs of a minute and by those in flight. The default is no
limit; a number stored before stays. A stopped run costs what was sent plus what
the call allowed.
`limit-reached` says which bound it was in `limit`:
`runs-per-minute` or `tokens-per-day`; an addon older than the field says
nothing. The viewer's kit does not hand `limit` on to an app, only the wait. The
Chat app tells the two apart by it (`src/rn-app/chat-limit.ts`): the limit of a
minute never lasts longer than one.

## Structured answers

An app may send a schema in a closed subset (`AiSchema`: objects two levels
deep, strings, numbers, booleans, enums, arrays, with a small set of keywords).
The hub validates the model's answer with `validateAgainstAiSchema`, asks once
more naming the violation, and answers `invalid-output` if it still does not
fit. Both are exported from `@dominevo/types/client` so an app can check with
the same code.

## Conversations

`POST /addon/ai/chat` answers a conversation one line at a time. It is a data
plane, not a method, because a method answers whole. The decision record is
[D1269](../decisions/adr-1269-a-chat-with-the-hubs-model-is-a-data-plane-behind-the-ai-feature-and-only-for-models-the-hub-itself-streams.md).

**What is offered.** `getAvailability` carries `chat` when a model of the list can
hold one: the bounds, `text`, the ordered list of what Automatic may use, those
at home included, `images`, the model for pictures with its own bounds (four
JPEG pictures, 2 MiB each and 8 MiB together), and `models`, the ones a person
may name. It is absent when every model runs on a node: that path is one call
with one prompt and a whole answer.

**The request** is `multipart/form-data` with a part `request` (JSON, strict)
and one part per picture. The hub keeps no conversation: the app sends every
turn each time, the last one the person's. Each turn reaches the model as a
message of its own; the app's `instructions` travel as untrusted data inside the
hub's frame. `conversation` is the app's own id of it, opaque and kept nowhere.
`maxTotalChars` counts the instructions plus all turns, in
JavaScript string length, and nothing else.

**The answer** is newline-delimited JSON, uncompressed, each line flushed:

| Line | Meaning |
| --- | --- |
| `phase` | `thinking` until the first token, then `writing` |
| `text` | the next piece, never cut inside a character |
| `ping` | nothing else was written for 10 seconds |
| `done` | the end: `truncated`, `reach`, `model` (who answered), `usage` when the service reported it, and `homeLeftOut` when the answer is without the home |
| `error` | the end: `failure` and its fields, the statuses of the table above plus `images-not-supported`. `consent-needed` with `for: 'home'` goes only to an app that can ask the person: see "What a model may ask of the home" |

A refusal before the first line is the same `error` object: with 401 or 403
(who asks), 413 (a body over 10 MiB, unread) and 429 (`limit-reached`) as the body, otherwise as
the only line of a 200.

The HUB's own refusals are not in that shape. They come before the addon, with a
body `{ "error": "<text>" }` that is for a log: 401 for a session it does not
know, 403 for a person without the feature. So an app reads the STATUS first.
401 always means a sign-in to renew, whatever the body says. 403 always means
`hub-not-permitted`, also when the body has no `failure`: it says so and does not
send again by itself.

A request that is not of the contract is `error`; the
log names the field, never its content.

**The gates** are the ones above, in the same runner, with two differences.

Who asks is judged twice. The hub refuses a person without the `ai.assist`
feature before the addon sees the request. It lets through a token scoped to the
addon's routes, whoever made it; the handler refuses that, and a device
credential, with 403 `hub-not-permitted`. It knows them by
`x-dominevo-user-feature`, which the hub writes only for a person's own session
that holds the feature; a client's copy is dropped. An administrator needs no
feature.

And a chat always needs the yes by name: without `accepted` every online
destination is new.

Turns of one role that follow each other reach the model as one message, joined
by a blank line. After an answer that was stopped, failed or was `busy` the app
sends the next question right after the last one, and the template of some local
models refuses a conversation that does not alternate. The number of turns and
the characters are counted as sent: the blank line costs the person nothing
against `maxInputChars`.

**Stopping.** Closing the request stops the model, as does `cancel` with the
request's id. So does everything else that ends a run: the length asked for, a
stalled stream, ten minutes in all, and a reader whose connection takes nothing
for 30 seconds. The next piece is pulled from the model only when the reader has
taken the last one.

**Past chats** are the app's, never the hub's. The Chat app keeps them on the phone
in the kit's text files, which belong to one person on one hub
(`src/rn-app/past/chat-store.ts`): one file per chat, plus an index that is made
again from them whenever the two disagree. The size of a file tells it: a chat is
never written at the size the index holds for it. A question is saved when it is
sent, with its answer as a stopped one, and again when the answer ends, so an app
closed meanwhile loses only the answer. It keeps them only where the viewer
says that it deletes an app's files with their person
(`KIT_FILES_END_WITH_PERSON`); anywhere else, the web included, a chat ends when
it is left. A kept chat holds words and the hub's figures of then: no picture, no
consent and no token of a proposed change, so a card read again cannot be
answered (`src/rn-app/past/chat-format.ts`). A file that cannot be read is
counted in the list, logged by its name and left where it is until the person
deletes all the chats; one the phone only failed to give is read again when asked.
Nothing is deleted to make room. Deleting a chat whose answer is being written does
not stop the answer: it stays on the screen, and is saved again, as a new chat,
only if the person goes on with it. A chat that is opened again and gone on with sends its earlier turns to
whoever answers now, as any chat does.

## What a model may ask of the home

In a conversation the model may use functions that read the home, and others that
propose a change of it (next section). The decision record of the first is [D1290](../decisions/adr-1290-a-models-functions-are-light-mcp-reads-run-by-the-hub-as-the-person.md).

| Function | Answers |
| --- | --- |
| `home_devices` | the devices of a room, a kind or a name, with their state |
| `home_active` | what is on, open or unlocked now |
| `home_batteries` | batteries and consumables that are low |
| `home_events` | what the cameras saw today, by camera or class |
| `home_camera` | the picture of a camera now, for the person's screen |
| `home_weather` | the weather now, and the forecast of today or tomorrow, for the home or a saved place |
| `home_calendar` | the calendars of the home, for a person who may see the calendar |
| `home_energy` | the energy of today |

They are the methods of the `home-read` capability and also tools of the MCP
catalog, from one declaration. Each asks the hub's own methods as the person who
wrote, so an answer holds what that person may see.

**Names** (`home-names.ts`). A thing is found by the words of its name, its room
and its kind: "the garage door", or "kitchen light" for a lamp in the kitchen.
Articles and prepositions do not count, in English, Italian and German. The best
fit comes first. When nothing fits, the answer says so and lists up to five of
the closest names this person may see; for a room, the rooms and what is called
so without being one; for a kind that is not in a room, what is there. It has no
count, for nothing was looked at, and it tells the model to name no page, section
or category of its own.

**Kinds of cover** (`cover-words.ts`). Blinds and shutters, curtains, awnings,
windows, garage doors, gates and doors each have their own words, and the declared
role says which one a cover is. A cover without a role answers to the word for any
blind, curtain, awning or gate when it is only read.

**What is not known is said.** An answer has `unread`: how many things could not
be read, and up to twelve of them by name with the reason: `offline` (since
when), `no_answer`, `not_reported` or `old` (a figure of more than an hour ago,
with its time). With something unread, no answer says that all is closed, charged
or quiet. An offline device gives no figure as if it were of now. The app draws
the same list under the result.

**A device whose node is away** has no capability on the hub, not even the
`device-status` of every device. What the hub keeps of it decides: its type, its
role and its features. The rows of a person who sees only some devices have no
role and no features: for them the type decides. A sensor with the role of a contact is a door or a window, a weather
station and an energy system are still set up, and any device may have a battery:
all of them are in `unread`. A sensor whose role does not say what it senses is
named there as well when the question is about what is open, and is not counted
as a window. A lock, a cover or a contact without its capability is always
unread.

**A device that has no state to read**, such as a pet feeder or a water heater
that reports none, is left out of `home_active` and has no state in
`home_devices`.

**The states** are read side by side, eight calls at once and two for one addon,
4 seconds a call and 7 in all. A device is asked only for what its kind has, and
only while it is online. What arrived in time is the answer; the rest is in
`unread`. The calendars have 9 seconds in all: 3 to list them, then those that
can be started within 2 seconds, each with 4 seconds.

**`home_events`** counts what a camera saw. Events that came from a sensor or
from sound are left out.

**`home_camera`** shows the picture of a camera, or of up to four when all are
meant; the answer says how many are left out. More than one with a similar name
are asked back. The hub asks the cameras as the pages of the cameras do, with the
person's own permissions (`snapshot.getSnapshotLinks`): a camera they may not see
is answered like one that does not exist, and a sleeping battery camera is not
woken. The model reads the name, when the picture was taken and why it is not of
now (`asleep`, `offline`, `switched_off`, `no_picture`). It gets no picture, no
address and the rule not to describe what is in it.

**All of them.** Without a camera both functions mean all the cameras, and so does a
name that says no more than that ("tutte", "all cameras", "*"). The words are in the
catalogs (`home-read.words.all`, `home-read.words.home`), every language read together.
`findNamed` leaves them out when nothing is called so, which holds for every function
that takes a name ("tutte le luci"); alone they find nothing there, so a change never
means the whole home. A name no camera has is answered with the cameras there are and
without a count: a zero read as "no camera is on".

The answer holds no address either. The Chat app asks the hub for the signed link
of each camera itself, one call a camera, on the person's session
(`use-camera-pictures.ts`), so the permission is checked again when the picture is
fetched. A link lasts two minutes. A picture already drawn stays; one that does not
load, or is drawn again after that, is replaced by the name, the time and "Load
again". A camera that is switched off shows no picture, not even an older one. The
masks of a camera are part of the picture it sends.

A press on a picture opens the camera (`useKitOpenDevice`, host API 34): live for one of
now, at the moment it was taken for a kept one. When the viewer answers `pending` or
`unavailable`, one line says so. On an older viewer the picture is no button.

**What no function covers.** The model has one more function, `not_covered`, which
the addon answers itself (`not-covered.ts`): nothing is read and the hub is not
asked. It takes a `kind` from a closed list and is told where in the app that is
done, so that the answer says both. One log line, `ai chat: not covered`, holds
the kind and nothing else; a kind the model made up is counted as `other`. What is
only done by hand (sirens, locks, alarms, valves, water heaters, garage doors, gates
and doors) is never proposed, and the model is told not to offer it either, and to name no
page or section of the app but the one it was given.

**A count that stopped at its limit** is told to the model as "200 or more",
never as a figure alone.

**The rules it is given.** Whatever it says about the home, also that something
does not exist, has to come from a function called for that question. A model of the
house is asked at a low temperature when its profile sets none (`HOME_TEMPERATURE`);
a service online is not, since some refuse the setting.

**The loop.** The model asks for a function, the hub runs it, the answer goes
back, until the model answers in words. The bounds for one question: 5 calls,
6 turns of the model, 10 seconds a call, 4000 characters an answer. At a bound
the model is asked to answer with what it has. Stopping the answer stops the
call too. An optional argument that comes as `null` or empty counts as not
given. The hub builds the list of functions once and checks the person at every
use; an answer waits at most 2 seconds for it, then goes on without functions.
Usage counts every turn. The ten minutes are for the whole answer, and
between two turns the hub counts what the answer has used against the person's
tokens of the day.

**Who it reads as.** The plane declares `actsForPerson`, and the hub adds a
ticket to the request of a person's own session. The ticket stands for that
person, credential and request; it ends with the request, and the hub verifies
the credential again each time it is used. A request without one has no
functions. A person has at most eight at a time: their oldest gives way. The AI
addon redeems a ticket through `mcp.functionsFor` and `mcp.callFor`, the only two
procedures of `mcp` an addon of the hub can reach (`BRIDGED_CORE_PATHS`); another
node can reach none.

**A model online** gets the person's home data only after a yes of its own,
apart from the one for the text. Until then the run reads nothing and ends with
`consent-needed`, `for: 'home'`, with the models the run may use at that moment. `ai-assist.answerHomeConsent` records the
answer for the online ones, each with the mark that was shown: a yes holds for that destination until the person takes it back, the hub
restarts, or the destination or its mark changes; a no is for the next question, which is then
answered without the home. An answer for another destination than the one offered
now counts for nothing. Before every request that would carry something of the home, the first and a
repeated one included, the hub looks again at the destination, at its reach and
at the yes. `ai-assist.getHomeConsent` answers for one destination
whether the yes stands. These methods and `getChatLooks` answer a signed-in
person, never a token.

**Only an app that can ask is told to ask.** An app shows that it can by calling
`ai-assist.getChatLooks` for the question it is about to send; the hub remembers
that for 60 seconds. Any other app, such as one loaded before an update of the
hub, gets its answer without the home, and the earlier answers that may hold
something of it are left out. The log says how many, never what they said.

**An answer without the home says so.** When the model could have looked and the
yes was missing, the `done` line and `getChatLooks` carry `homeLeftOut`:
`declined` (the person said no for this question) or `nobody-asked` (the app did
not read `getChatLooks`, so nobody could be asked). It is absent, or `null` in
`getChatLooks`, when nothing was left out. A reader that does not know a word
says only that the home was left out. It says what the model was not offered,
not that the question needed it.

**Earlier answers** travel with a question, and may say what was read in the
home. The hub keeps no conversation: for each person it remembers a digest of
every answer it wrote without the home (`home-free-answers.ts`), in memory only.
Every other earlier answer counts as one that may hold home data: one made with
the home, one that followed it, one from before a restart, one of the model on
the device. A model online gets such turns only with the yes for that
destination. After a no they are left out and the question is still answered.

**What the app shows.** `ai-assist.getChatLooks` answers, for the person's own
question, what was looked at and the result to draw: a list of devices, values or
a table, with how long ago the run began (`ageMs`), so that an earlier run of the same words is told
apart. It is a method and not a line of the stream, because a published viewer
hands an app only the text of a stream.

**A model that cannot use functions** answers as before. When a service turns
away a request with functions (a 400 or a 5xx) before the first word and within
5 seconds, the hub sends the question once more without them. After a longer wait
it is the service that fails, and the question is not sent again. It remembers that for an hour only
when the service named functions as the reason: a question that was too long says
nothing about the next one. Either way the log has the model and the reason.

**Which models can.** `scripts/eval/assistant-tools/` asks a model twenty
questions, half Italian and half English, about a made-up home, through the
hub's own loop, prompt and functions, and scores the first call of each: the
right function, arguments that fit AND bring back the thing that was meant, no
function that does not exist. The report marks a model from 85 % right function
and arguments, with nothing invented. No data of anybody's home is used.

The result is a file and nothing else. The hub does not read it: every model that
takes functions is offered them, whatever its score. Use it to choose a model.

```bash
npx tsx scripts/eval/assistant-tools/run.mts --url http://<host>:<port>/v1 --model <model id>
```

The address and the model id are those of a profile of the hub. `--api-key-file`
reads a key from a file, `--kind` names a service that is not
`openai-compatible`. The spec (`scripts/__tests__/assistant-tools-eval.spec.ts`)
drives the same code with a scripted model, and the `typecheck` of
`packages/addon-ai` covers the scripts.

## What a model may propose to change

The decision record is
[D1294](../decisions/adr-1294-an-assistant-proposes-a-change-and-the-persons-answer-to-the-card-makes-it.md).
A model changes nothing. It proposes, the hub answers with a card, and the person
says yes or no to it in the app.

| Function | Proposes |
| --- | --- |
| `home_switch` | lights and plain switches on or off, by name or by room |
| `home_cover` | a shutter, blind, curtain or awning to a position |
| `home_temperature` | the target of a thermostat, inside its own limits |
| `home_run` | a scene, script, automation or Action the person may run |

They are the methods of the `home-change` capability, with the MCP effect
`propose`. Only the person's own assistant is offered them (`mcp.functionsFor`);
`mcp.listTools` leaves them out.

**The proposal.** The hub finds the devices as the person, checks that they may
command them, reads how they are now and keeps the exact calls under a token:
32 random bytes, in memory, two minutes, one use, for that person. When it is not
clear what is meant, or there is nothing to do, it proposes nothing and says why
(`which_one`, `already`, `not_allowed`, `by_hand` and others), so that the model
asks back. A device's own name decides for covers and thermostats; the word of a
kind alone means all of them only for lights and switches.

**A word for a kind of cover** (`covers-said.ts`, `covers-meant.ts`). "Tutte le
tapparelle" is every blind and shutter, whatever its name, and "tutte le tende" moves
no shutter, not even one that is called so. With a room, covers are looked for there and
nowhere else; only a cover called exactly so, the one of that name in the home, is taken
from another room, and the answer says so. Two kinds joined by an "and" are both
meant (`covers-looked.ts`), each only in the room that was said, and the one that is not
there is told; a way in among them is told as by hand. An "and" in the name of a room or
a device joins nothing. Two kinds side by side are asked back, unless the second is the
name or the room of a cover. A cover without a role is taken when its own
name says the kind, or when it is the only one of the name said beside the kind
("tapparella est"); otherwise the answer names it as left out, and with no other to
move it asks back (`which_one`). Without a word for all, a cover called exactly so goes
first, and the others of the kind are named beside it; one that was declared as another
kind than the one said is told as such. Every target passes the same guard whatever
words found it. Words for a garage door, a gate or a door are `by_hand` when such a
cover is there, and `not_found` when there is none.

**The answer.** `homeChange.answer({ token, confirm })` is taken from the person's
own signed-in session. The token is used up before the first call, so two taps make
one change, and a second answer gets the ending of the first. The calls go through
the hub's own routers as that person: permissions, features and scopes are checked
again. The end is `done`, `partly`, `failed`, `refused`, `declined` or `gone`.

**What is never proposed by itself.** Locks, alarm panels, sirens, valves, water
heaters, garage doors, gates and doors, a switch with a protective role, a power
restart, an Action that asks for values or whose steps reach any of these, however
deep. The role of a device decides. A cover or a switch without one, and a helper
switch, is judged by its own name, the name of the part it became, the name of the device it
belongs to and its room:
with a word for a way in (garage, gate, door, entrance) it is `by_hand`, without one it
is proposed like a shutter or a plain switch (`way-in.ts`). A light is never a way in. Of the climate devices only
those of a room are proposed, never the cabin of a car nor the water of a heat pump.
The same guards are asked again at the yes, for each device.

**The exception.** A script, an automation or an Action whose steps the hub cannot
read is proposed to everybody who may run it, with the notice "Your hub cannot see
what it changes" on its card, and runs only when that person confirms. For an Action
with readable steps the card says what they do: three commands with their devices,
then how many more.

**What the model reads.** The change and "waiting for the person to confirm",
never the token nor an id. With the next question it reads what became of the last
changes, fenced as data, and only when the home may go to that model. Three changes
at most in one answer.

**What is recorded.** Every command carries the person as its actor with
`via: 'assistant'`; the device's history reads "<name>, through the assistant".
The usage row of the conversation holds the names of the functions and how each
ended, never what was asked.

## Languages

Only a model that reports its languages has a list; for the others the list is
absent, which means "not known", not "all". A declared language serves a
request on the primary subtag in both directions (`de` and `de-DE`), except
across scripts (`zh-Hans` / `zh-Hant`).

## What is never kept

No prompt, instruction, answer or vendor message is logged or stored on this
path. A usage row carries the person, the app id the app claimed, the verb, the
profile and the counts. The app id is a claim: nothing gates on it.

An ability test keeps an outcome, a code and the time, and an account's quota
keeps counts and times.

A call of a function is logged with the person, the function, how it ended, the
time and the length, never its arguments or its answer. What was looked at stays
in the memory of the hub for ten minutes, the last four questions of a person,
readable by that person alone.

The log lines that forward a model process's own output follow the same rule:
the Apple helper's stray lines and failure messages are logged by length and
code. A llama-server launched with a verbosity flag in its additional arguments
has none of its lines forwarded: one warning per process says they are
withheld. A crash is still logged with its exit code and signal, and a start
that never comes up with the health-gate timeout; neither is a line the server
wrote.

## Cancelling

A person sends a `requestId` with a run and may cancel it. The id is scoped by
the stamped user, so one person cannot stop another's run, and the engine call
runs under an id the hub mints, so `llm.cancel` and `ai-assist.cancel` cannot
reach each other's work. A cancel that arrives before its run is remembered for
a minute. Those are kept per person (16 each), so one
person cannot push out another's.

## Testing

`packages/addon-ai/src/__tests__/support/assist-world.ts` builds the provider
over in-memory records with a scripted transport. Each gate has a test that
also asserts the transport was not called; `assist-no-text.spec.ts` puts a
sentinel in every text field and searches every log entry and stored row.

`support/fake-service.ts` stands in for the online services of people's own accounts: a key it does
not take is repeated in its error text, which the specs then search for in every log, row and answer.

`support/chat-world.ts` puts the chat's real handler on a loopback socket;
`chat-wire.spec.ts` adds the real model client and a provider on a socket of its
own. `fixtures/ai-chat-wire.json` is what the route wrote for every line and
every refusal. `chat-app-contract.spec.ts` lets the Chat app's real conversation ask
the real route, through a stand-in for the viewer (`support/hub-kit.ts`) that
follows the viewer's own reader: a change of the request, of a failure or of a
limit on either side fails there.
