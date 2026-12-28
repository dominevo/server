---
title: AI for people — a person asks the hub's model
last-verified: 2026-12-27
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
  - packages/addon-ai/src/rn-app/past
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
| `error` | the end: `failure` and its fields, the statuses of the table above plus `images-not-supported` and `home-consent-needed`. The last one carries `reach`, `destinationId` and `provider`, and goes only to an app that can ask the person: see "What a model may ask of the home" |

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
the failure `home-consent-needed`. `ai-assist.answerHomeConsent` records the
answer: a yes holds for that destination until the person takes it back, the hub
restarts or the destination changes; a no is for the next question, which is then
answered without the home. An answer for another destination than the one offered
now counts for nothing. Before every request that would carry something of the home, the first and a
repeated one included, the hub looks again at the destination, at its reach and
at the yes. `ai-assist.getHomeConsent` says where the chats go
and whether the yes stands. These methods and `getChatLooks` answer a signed-in
person, never a token.

**Only an app that can ask is told to ask.** An app shows that it can by calling
`ai-assist.getChatLooks` for the question it is about to send; the hub remembers
that for 60 seconds. Any other app, such as one loaded before an update of the
hub, gets its answer without the home, and the earlier answers that may hold
something of it are left out. The log says how many, never what they said.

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
switch, is judged by its own name, the name of the device it belongs to and its room:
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

`support/chat-world.ts` puts the chat's real handler on a loopback socket;
`chat-wire.spec.ts` adds the real model client and a provider on a socket of its
own. `fixtures/ai-chat-wire.json` is what the route wrote for every line and
every refusal. `chat-app-contract.spec.ts` lets the Chat app's real conversation ask
the real route, through a stand-in for the viewer (`support/hub-kit.ts`) that
follows the viewer's own reader: a change of the request, of a failure or of a
limit on either side fails there.
