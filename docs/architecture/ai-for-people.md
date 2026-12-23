---
title: AI for people — a person asks the hub's model
last-verified: 2026-12-23
applies-to:
  - packages/types/src/capabilities/ai-assist.cap.ts
  - packages/types/src/capabilities/ai-assist-schema.ts
  - packages/addon-ai/src/assist/run.ts
  - packages/addon-ai/src/assist/reach.ts
  - packages/addon-ai/src/assist/served.ts
  - packages/addon-admin-ui/src/pages/system/AiAppsModelField.tsx
  - packages/addon-admin-ui/src/pages/system/ai-apps-model.helpers.ts
covers:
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
2. No profile chosen, the profile disabled, or an online-service profile with
   the switch off: `hub-not-configured`.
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
positions what ON does: the text leaves the home for an online service.

The page never classifies a profile itself. Whether a profile is an online
service is the hub's verdict on the profile it stored, so:

- the "Allow an online service" switch is drawn only for the stored profile and
  only when the verdict's reach is `hub-cloud`. A profile picked and not saved
  yet shows "Save to see where the text goes" and no switch;
- a Save that changes the profile writes `allowCloud: false`. Allowing one
  online service is not allowing the next, so an online profile takes two saves:
  the choice, then the switch;
- the permission exists only next to the switch. The hub keeps ONE `allowCloud`
  for the policy, not one per profile or per address: with it stored, a local
  profile whose provider is later pointed at an online address is served at
  once, and so is an online profile moved to another online address. So the
  page writes `allowCloud: false` whenever the stored choice is not `hub-cloud`
  (local, gone, or None): a permission left over shows a line and a pending
  Save that withdraws it. This holds for edits made through this page; a
  policy written by another client is not covered;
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
50,000 tokens a day, 6,000 characters in, 4,000 out, 20 strings. A service that
reports no token count is charged a quarter of the characters. A call that was
sent and then failed, timed out or was cancelled is charged what was sent, by
the same weight: only a refusal before the model is free. The bounds apply
to administrators too on this capability.

## Structured answers

An app may send a schema in a closed subset (`AiSchema`: objects two levels
deep, strings, numbers, booleans, enums, arrays, with a small set of keywords).
The hub validates the model's answer with `validateAgainstAiSchema`, asks once
more naming the violation, and answers `invalid-output` if it still does not
fit. Both are exported from `@dominevo/types/client` so an app can check with
the same code.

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
