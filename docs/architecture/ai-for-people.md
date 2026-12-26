---
title: AI for people — a person asks the hub's model
last-verified: 2026-12-26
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
  - packages/addon-admin-ui/src/pages/system/AiAppsModelField.tsx
  - packages/addon-admin-ui/src/pages/system/ai-apps-model.helpers.ts
covers:
  - packages/addon-ai/src/assist/chat-body.ts
  - packages/addon-ai/src/assist/line-writer.ts
  - packages/addon-ai/src/stream/model-stream.ts
  - packages/addon-ai/src/assist/assist-provider.ts
  - packages/addon-ai/src/assist/bounds.ts
  - packages/addon-ai/src/assist/languages.ts
  - packages/addon-ai/src/assist/policy-store.ts
  - packages/addon-ai/src/assist/prompts.ts
---

# AI for people

An app a person runs (a viewer app, a plugin screen) can ask the hub's model to
write, rewrite, translate or fill a small structure. The surface is the
`ai-assist` capability; the decision record is
[D1233](../decisions/adr-1233-a-person-asks-the-hubs-model-through-ai-assist-one-chosen-profile-a-stated-reach-and-no-text-kept.md).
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
| `getPolicy` / `setPolicy` | administrator | the profile for people, the online-service switch, the bounds |
| `getPeopleUsage` | administrator | calls and tokens per day, person and app |

`getAvailability` is deliberately outside the feature gate: a person without the
feature gets `hub-not-permitted` as an answer, before typing anything. A device
credential or a token is not a person and gets the same answer, from the read
AND from a run: the router admits a token scoped to the capability, its category
or its addon, so the provider checks the caller itself on `generate`,
`translate` and `cancel` (`may-use.ts`).

## What decides whether a run is served

In this order, and nothing reaches the model before the last one passes:

1. The policy and the profile are read. A read that fails is `error` on a run
   and `unknown` on availability, never "not configured".
2. No profile chosen, the profile disabled, or an online-service profile
   without a permission in force: `hub-not-configured`.
3. The reach is wider than the `acceptedReach` the app sent: `consent-needed`.
4. The profile declares its languages and the one asked for is not among them:
   `language-not-supported`.
5. What the caller sends, the batch or the requested output is over the policy:
   `too-long`. The count is everything of the caller's that reaches the model:
   the text, the instructions or context, the language tags and the schema as
   JSON. A translation whose strings together exceed the output cap is
   `too-long` as well, after the call.
6. The person's day count cannot be read: `error`.
7. The person's bounds: `limit-reached` (with the time to wait) or `busy`.

`hub-not-configured` and `language-not-supported` travel as the `reason` of
an `unavailable` answer; the others are statuses of their own. Every one is a
value, never a throw.

The profile for people is used as it is: no default chain, no fallback on a
refusal, no retry, no redirect followed, and the hub's own instruction frame.
The engine's generate path has no tool calling, for anyone.

### Where the administrator chooses it

System → AI → Profiles → Defaults has a third picker, "Model for apps", saved
by the card's own Save / Discard. "None" is a stored choice: apps are then not
served. The sentence under the picker is the verdict of `getPolicy` in words:
the text stays on the operator's machines, goes to an online service, or why
nobody is served (the profile is gone, switched off, or online and not allowed).
For an online profile the sentence sits under the switch and says in both
positions what ON does, naming the address: the text leaves the home for
`verdict.destination.address` ("an online service" when the hub has no address
for the provider type). An online profile with no `verdict.destination` at all
is one the hub cannot name a destination for (a base URL with no scheme, a
provider type it does not know, a node profile with no node): the switch cannot
be turned on, only off, and the one line says that where the model sends text
cannot be determined and points at the model's settings.

The page never classifies a profile itself. Whether a profile is an online
service is the hub's verdict on the profile it stored, so:

- the "Allow an online service" switch is drawn only for the stored profile and
  only when the verdict's reach is `hub-cloud`. A profile picked and not saved
  yet shows "Save to see where the text goes" and no switch;
- a Save that changes the profile writes `allowCloud: false`. Allowing one
  online service is not allowing the next, so an online profile takes two saves:
  the choice, then the switch;
- a Save with the switch on sends `cloudDestination`: the `verdict.destination`
  of the read the page drew. The hub refuses the save (`destination-changed`,
  nothing written) when the destination's fingerprint is not the profile's by
  then; the page reads the policy again, drops its draft so the switch is off
  in front of the new address, and says in one line that the model's address
  has changed (never when the new read names no destination at all: that
  state has its own line). The fingerprint is echoed, never drawn;
- the page withdraws nothing on its own, and there is nothing dormant for it to
  withdraw: the hub removes a permission whose destination no longer matches
  (below), so the switch reads off with the "not served" line, and nothing is
  pending until the operator changes something;
- the verdict is computed per read and announces nothing, so the page reads
  the policy again whenever the profile list or the provider list it shows
  changes (a profile edited, switched off or deleted, a provider's address
  changed), whoever changed it;
- `setPolicy` replaces the whole policy, so a Save sends the bounds exactly as
  `getPolicy` returned them. The page has no fields for them;
- the picker is drawn only from a read that answered. A pending read is a
  placeholder and a failed one an error with no picker and nothing to save: an
  empty picker would read as "None" and the next Save would write it. A read
  that fails after an earlier success withdraws the picker too.

### The permission is for one destination

The administrator's switch is turned on in front of one profile, and where a
profile sends text is a property of its provider's address, which can be edited
afterwards. So `setPolicy` stores, next to `allowCloud`, the destination the
permission was given for (`assist/cloud-consent.ts`): the provider type, the
address the client dials (scheme, host, port and path; no credentials, no
query, no key) and a **fingerprint**. The fingerprint is what is compared, and
it is computed in one function (`fingerprintOf`): an HMAC-SHA-256 over the
profile id, the provider type, the base URL exactly as it is dialed and the
profile's extra headers, names and values in any order, because a gateway may
choose its upstream by a header, by a query parameter or by the user in the
URL. The dialed URL goes into the digest and nowhere else: two base URLs that
differ only in their query or user show the same address and are two
destinations. Its key is a random salt the hub mints once and keeps in the policy row
(`fingerprintSalt`); the salt is never sent, so someone shown a fingerprint
cannot test a guess of a header value against it. No header value is stored in
the policy row, shown or logged, and neither the dialed URL, the shown address
nor the fingerprint is in a log line. A provider type with a fixed endpoint is bound to that endpoint
when the catalog names it, else to its type alone.

- **Shown, then allowed.** `getPolicy` answers `verdict.destination`: the
  provider type, the address and the fingerprint (`null` when no profile is
  chosen or the hub cannot name where it goes). `setPolicy` takes the policy
  plus `cloudDestination`, the destination the administrator was shown, and
  answers `{ status: 'saved' }` or
  `{ status: 'refused', reason: 'destination-changed' }`. The hub compares the
  echoed fingerprint with the profile's fingerprint now, and nothing else of
  the echo. With `allowCloud: true` it is refused, and nothing at all is
  written, when the profile is gone, anything the fingerprint covers differs by
  now (the headers included: one administrator reads, another changes a header,
  the first saves, refused), or no destination was sent.
- **One writer at a time.** The policy row is written only through the store's
  `update`, which runs one change at a time and hands each the row as it stands
  at its turn. A save and a withdrawal therefore never overwrite each other: a
  `setPolicy` that answered `saved` is in the row.
- On every read and every run the permission counts only if the profile's
  destination NOW is the stored one. A local profile pointed at an online
  address, an online profile pointed at another address, moved to another
  provider type, or given another header: `cloud-not-allowed`, people are not
  served, and `getPolicy` answers `allowCloud: false`.
- **Gone, not dormant.** The read that finds the profile going elsewhere
  removes the permission from the stored row (`withdrawStaleConsent`), whoever
  reads: the administrator's page, an app's availability read or a run. Going
  back to the old address asks again. A permission is work an administrator
  did, so one reading never destroys it: a read that fails changes nothing, a
  profile that reads as absent changes nothing, and a profile that reads as
  going elsewhere must read so twice, against the same permission. Until then
  the permission is only not in force. A profile moved away and back with no
  read in between was never seen elsewhere and keeps its permission.
- Another model at the same address needs no new permission.
- A destination that is local stores no permission: `allowCloud: true` sent
  for it is saved as off. When the profile cannot be read the call fails and
  nothing is stored: unknown is never "allowed".
- A policy row saved before destinations were stored carries none: its switch
  reads off until it is turned on again. A stored permission of a shape the
  hub cannot read (a row older than fingerprints) is no permission either: the
  rest of the policy still reads, the hub logs it once, and the next save
  replaces it.
- Every write of the policy row is one change at a time
  (`AssistPolicyStore.update`). A change that throws, or does not settle
  within 30 s, fails for its caller, writes nothing and gives the turn to the
  next one.
- A run that asks the model a second time (the repair of a structured answer)
  reads what is served again before sending: when the permission was withdrawn
  or the profile changed since the gates it ends `unavailable`, and when the
  reach is no longer one the person accepted it ends `consent-needed`. Nothing
  more is sent, the first call stays accounted, and the log says
  `ai-assist repair call not sent`.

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
50,000 tokens a day, 6,000 characters in, 4,000 out, 20 strings. A whole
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

The day of tokens counts for every model, one on the hub's own network
included: it protects the machine the model runs on, not only a bill. With the
defaults a stopped run costs about 4,250 to 5,750 tokens (4,000 the call allowed,
plus what was sent), so nine to twelve stopped runs end a person's day until
midnight UTC. `limit-reached` says which bound it was in `limit`:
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

**What is offered.** `getAvailability` carries `chat` when the profile for people
can hold one: the most turns, the characters in and out, where the text goes
(`reach`, `destinationId`, `provider`) and `images`. It is absent for a model
that runs on a node: that path is one call with one prompt and a whole answer.
`images` is `null` for now; `imagesUnavailable` is `no-vision-model` only when
no enabled profile sees pictures, and absent otherwise.

**The request** is `multipart/form-data` with a part `request` (JSON, strict)
and one part per picture. The hub keeps no conversation: the app sends every
turn each time, the last one the person's. Each turn reaches the model as a
message of its own; the app's `instructions` travel as untrusted data inside the
hub's frame. `maxTotalChars` counts the instructions plus all turns, in
JavaScript string length, and nothing else.

**The answer** is newline-delimited JSON, uncompressed, each line flushed:

| Line | Meaning |
| --- | --- |
| `phase` | `thinking` until the first token, then `writing` |
| `text` | the next piece, never cut inside a character |
| `ping` | nothing else was written for 10 seconds |
| `done` | the end: `truncated`, `reach`, `usage` when the service reported it |
| `error` | the end: `failure` and its fields, the statuses of the table above plus `images-not-supported` |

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

And a chat with an online model also needs `acceptedDestinationId` to be the id
offered now: it is derived from the destination's fingerprint, so another
address, type or header asks the person again. The refusal names the new one.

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

## Languages

Only a model that reports its languages has a list; for the others the list is
absent, which means "not known", not "all". A declared language serves a
request on the primary subtag in both directions (`de` and `de-DE`), except
across scripts (`zh-Hans` / `zh-Hant`).

## What is never kept

No prompt, instruction, answer or vendor message is logged or stored on this
path. A usage row carries the person, the app id the app claimed, the verb, the
profile and the counts. The app id is a claim: nothing gates on it.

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

`support/chat-world.ts` puts the chat's real handler on a loopback socket;
`chat-wire.spec.ts` adds the real model client and a provider on a socket of its
own. `fixtures/ai-chat-wire.json` is what the route wrote for every line and
every refusal. `chat-app-contract.spec.ts` lets the Chat app's real conversation ask
the real route, through a stand-in for the viewer (`support/hub-kit.ts`) that
follows the viewer's own reader: a change of the request, of a failure or of a
limit on either side fails there.
