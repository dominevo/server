---
title: AI for people — a person asks the hub's model
last-verified: 2026-12-23
applies-to:
  - packages/types/src/capabilities/ai-assist.cap.ts
  - packages/types/src/capabilities/ai-assist-schema.ts
  - packages/addon-ai/src/assist/run.ts
  - packages/addon-ai/src/assist/reach.ts
  - packages/addon-ai/src/assist/served.ts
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
| `getPeopleUsage` | administrator | counts per person, app and verb |

`getAvailability` is deliberately outside the feature gate: a person without the
feature gets `hub-not-permitted` as an answer, before typing anything. A device
credential or a token is not a person and gets the same answer.

## What decides whether a run is served

In this order, and nothing reaches the model before the last one passes:

1. The policy and the profile are read. A read that fails is `error` on a run
   and `unknown` on availability, never "not configured".
2. No profile chosen, the profile disabled, or an online-service profile with
   the switch off: `hub-not-configured`.
3. The reach is wider than the `acceptedReach` the app sent: `consent-needed`.
4. The profile declares its languages and the one asked for is not among them:
   `language-not-supported`.
5. The text, the batch or the requested output is over the policy:
   `too-long`.
6. The person's day count cannot be read: `error`.
7. The person's bounds: `limit-reached` (with the time to wait) or `busy`.

`hub-not-configured` and `language-not-supported` travel as the `reason` of
an `unavailable` answer; the others are statuses of their own. Every one is a
value, never a throw.

The profile for people is used as it is: no default chain, no fallback on a
refusal, no retry, tools off, and the hub's own instruction frame.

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

An IPv4 address written inside an IPv6 one is judged by the IPv4 address. A new
catalog type must be placed: the reach spec fails until it is.

## Bounds

Per person, in the hub's memory, with the day seeded from the usage rows:
runs per minute, runs in flight, tokens per UTC day. Plus the sizes: characters
in, characters out, strings per batch. Defaults: 6 a minute, 1 in flight,
50,000 tokens a day, 6,000 characters in, 4,000 out, 20 strings. A service that
reports no token count is charged a quarter of the characters. The bounds apply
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
code, and a llama-server launched with a verbosity flag has its output counted
rather than forwarded.

## Cancelling

A person sends a `requestId` with a run and may cancel it. The id is scoped by
the stamped user, so one person cannot stop another's run, and the engine call
runs under an id the hub mints, so `llm.cancel` and `ai-assist.cancel` cannot
reach each other's work. A cancel that arrives before its run is remembered for
a minute.

## Testing

`packages/addon-ai/src/__tests__/support/assist-world.ts` builds the provider
over in-memory records with a scripted transport. Each gate has a test that
also asserts the transport was not called; `assist-no-text.spec.ts` puts a
sentinel in every text field and searches every log entry and stored row.
