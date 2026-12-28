---
id: D1233
title: A person asks the hub's model through ai-assist - one chosen profile, a stated reach, and no text kept
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/types/src/capabilities/ai-assist.cap.ts
  - packages/types/src/capabilities/ai-assist-schema.ts
  - packages/addon-ai/src/assist/reach.ts
  - packages/addon-ai/src/assist/run.ts
  - packages/addon-ai/src/assist/served.ts
  - packages/addon-ai/src/assist/bounds.ts
---

> Amended by [D1307](adr-1307-models-are-chosen-by-ability-automatic-is-an-ordered-list-and-consent-is-asked-for-a-group.md):
> an ordered list of models takes the place of the one profile, the online permission
> is per model and the person's consent is a list of destinations.

## Context

Apps people run on their phones want a model: rewrite this note, translate these
labels, fill this small form. The phone's own model is not always there, and the
hub has one. Until now the only way to it was `llm.generate`, which is the
administrator's surface: it takes a profile id, a system prompt, sampling values
and a consumer tag, and a capability scope reaches every method of its cap,
including the ones that read profiles and keys.

Three things made "just let viewers call `llm.generate`" wrong:

- `llm` is a collection. A scalar call with no `addonId` goes to the first
  provider registered, so a second provider would silently receive people's text.
- The default chain falls through to the purpose default. A viewer would be
  served a model nobody chose for them, including an online service the
  administrator set up for the hub's own summaries.
- A guardrail refusal on `llm.generate` moves the request to the next profile.
  For a person's text that is the text travelling somewhere the person was never
  told about.

The person also has to know where their text goes BEFORE it is sent, and the
answer has to hold at the moment of the run, not at the moment the screen was
drawn: an administrator can edit an endpoint in between.

## Decision

A person reaches the hub's model only through the `ai-assist` capability, a
hub-only singleton with closed inputs, and the hub serves it under these rules:

1. **One profile, chosen for people.** The administrator names it in the
   `assist-policy` row. There is no fallback: no profile chosen means not
   configured. A run uses that profile and no other, once: no default chain, no
   guardrail fallback, no retry, no HTTP redirect followed, and the
   hub's own system frame in place of the profile's system prompt.
2. **The reach is computed on every call and is one-sided.** `hub-local` only
   when positively known: a model a node of the cluster runs, or an endpoint
   whose address is loopback, private, link-local, a single-label name or a name
   under `.local`, `.lan`, `.home.arpa`, `.internal`. Everything else is
   `hub-cloud`: a catalog type that is an online service, an unknown or missing
   provider type, no address set, an address with credentials in it, a trailing
   dot, a carrier-NAT or overlay range, a model tagged as forwarded.
3. **An online service needs two yeses.** The administrator's switch
   (`allowCloud`, off by default) and the person's own acceptance, sent with
   every run as `acceptedReach`. A run whose reach is wider than what the person
   accepted answers `consent-needed` and sends nothing.
   The administrator's yes is for ONE destination: it is stored with the
   profile, the provider type and the address it was given for, and it counts
   only while the profile still goes there. A profile pointed at another
   address is refused until the switch is turned on again; another model at
   the same address is not a new destination. The extra headers of the profile
   are part of the destination, and so are the query and the user of its base
   URL, since a gateway may choose its upstream by any of them: profile,
   provider type, the base URL as dialed and headers are compared as one
   fingerprint, a digest keyed by a salt the hub keeps and never sends, so a
   header value cannot be guessed from it. The yes is given only for what was
   shown: the read names the destination with its fingerprint, the save echoes
   it, and the hub refuses a save whose fingerprint is not the profile's now. A yes whose
   destination no longer matches is removed, not kept dormant, so going back
   to the old address asks again; the removal needs two readings that agree,
   and a failed or empty read of the profile removes nothing.
4. **Refusal is a value.** `getAvailability` is a baseline read with an empty
   input: it answers `hub-not-permitted` to a person without the `ai.assist`
   feature, before any text exists. The runs sit behind the feature gate
   (D1132). A read that fails answers `unknown`, never "not configured" (D315).
5. **Bounds per person, in the hub.** Runs per minute, runs in flight, tokens
   per UTC day, input and output size, batch size. The day's count is seeded
   from the usage rows and a seed that fails stops the run: unknown is not zero
   (D393). A service that reports no tokens is charged by the weight of the text.
6. **No text is kept.** No prompt, instruction, answer or vendor message is
   written to a log line or a record on this path. A usage row holds the person,
   the app's claimed id, the verb and counts.
7. **A person cancels only their own run.** The id a person sends is scoped by
   the server-stamped user and never names an engine call; the engine runs under
   an id the hub mints.
8. **A structured answer is checked by the hub.** The schema an app may send is
   a closed subset (two object levels, closed keywords). The hub validates the
   answer, asks once more with the violation's code and path, then answers
   `invalid-output`. It never returns a value that does not fit.

Declared languages match on the primary subtag both ways (`de` serves `de-DE`,
`de-DE` serves `de` and `de-AT`), except across scripts (`zh-Hans` does not
serve `zh-Hant`; a Chinese tag with a region and no script is read with that
region's script).

## Consequences

- People get nothing until an administrator picks a profile, even though the
  feature is granted to viewers by default. That is the intended first state.
- A name of the operator's own machine on a public or overlay DNS is an online
  service to the hub. The switch covers it; there is no "this endpoint is mine"
  override, because the hub cannot check that statement.
- A local server that forwards to an online service is seen as local unless the
  model tag says so. The hub cannot see behind an endpoint.
- A single-label name is local whatever it is; the hub keeps no list of
  top-level domains.
- The router admits a token scoped to the capability, its category or its
  addon. The provider therefore checks the caller on every method a person can
  reach, and a token or a device credential reads `hub-not-permitted` from a run
  as it does from the read.
- A call that was sent is charged to the person however it ends (failure,
  timeout, cancel) by the weight of what was sent; only a refusal before the
  model is free. The schema an app sends and the language tags count as input.
- An agent node at another site is "your machines".
- The app id is a claim. No gate may ever read it: the hub knows the person, not
  the app.
- Admins are bounded like everyone on this capability and keep `llm.generate`
  for unbounded work.
- A vendor rate limit is `busy`; `limit-reached` is only the person's own bound
  and carries the time to wait.
- Availability never probes the model. A backend that is down is `error` on the
  run while the read still says `available`.
- Log lines that forwarded what a model process wrote were narrowed for every
  caller, not only people: the Apple helper's unparseable lines, failure
  messages and stderr are logged by length and code, and a llama-server started
  with a verbosity flag has its output withheld (one warning per process; a
  crash keeps its exit code, a failed start its reason). That costs some
  diagnosis of those backends.

## Enforcement

- `server/backend/src/__tests__/cap-routers/ai-assist.router.spec.ts`: the
  feature gate per method, the injected caller, closed inputs.
- `packages/addon-ai/src/__tests__/assist-reach.spec.ts`: every catalog type
  must be placed, and each address form has a row.
- `packages/addon-ai/src/__tests__/assist-run.spec.ts`: one test per gate, each
  asserting the transport was not called.
- `packages/addon-ai/src/__tests__/assist-no-text.spec.ts`: sentinels in every
  text field, searched for in every log entry and stored row, across every way a
  run ends.
- `packages/types/src/capabilities/__tests__/ai-assist-input.spec.ts`: a refused
  input never repeats a value in the validator's message.
- Nothing checks that a FUTURE log line on this path stays free of text beyond
  the sentinel spec; review covers a new code path the spec does not run.
