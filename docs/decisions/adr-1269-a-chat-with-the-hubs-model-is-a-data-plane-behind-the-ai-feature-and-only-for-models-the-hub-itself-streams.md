---
id: D1269
title: A chat with the hub's model is a data plane behind the ai.assist feature, and only for models the hub itself streams
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/addon-ai/src/assist/chat-plane.ts
  - packages/addon-ai/src/assist/chat-offer.ts
  - packages/addon-ai/src/assist/chat-run.ts
  - packages/addon-ai/src/stream/model-stream.ts
  - server/backend/src/api/data-plane/caller-headers.ts
---

## Context

D1233 gave people `generate` and `translate`: one question, one whole answer. A
conversation needs the answer as it is written and the earlier turns as turns.
The wire was agreed with the app first (planning#1563). Three points were left
to the code.

- **Who gets in.** The natural choice was `access: 'viewer'`, whose handler is
  told who asks. It admits everybody who can sign in, and the hub did not tell
  a data plane which features a person holds, so the handler could not have
  refused anyone without the `ai.assist` feature. Declaring the feature was not
  enough either: the hub also admits a token scoped to an addon's routes, and
  the first version of the handler took every caller for a person who holds it.
- **Models on a node.** They are asked through one capability call that takes one
  prompt and answers whole. Turns could only travel flattened into that prompt,
  where a person can write a line that looks like the assistant's, and the
  "stream" would be one piece after minutes of silence.
- **Why there are no pictures.** The contract has two reasons, and neither says
  that the hub does not take them yet.

## Decision

The chat is served at `/addon/ai/chat` with `access: 'authenticated'` and
`feature: 'ai.assist'`. The hub names the declared feature in a header of its own
when a person's own session holds it, and the handler refuses a caller without it
who is not an administrator. Every run goes through the runner of `ai-assist`:
same policy, consent, bounds and usage row. A model the hub does not stream
itself offers no `chat` in `getAvailability`, and a chat sent anyway is
`hub-not-configured`; it is never answered by a single call dressed as a stream.
`imagesUnavailable` is sent only when its reason is true: `no-vision-model` when
no enabled profile sees pictures, otherwise nothing. The model call is the one
the administrator's test chat uses, and it tells the provider to stop on every
return, whatever the reason.

## Consequences

- A hub whose model for people runs on a node keeps `generate` and `translate`
  and shows no chat. Changing that means a streaming, multi-turn method on
  `llm-runtime`.
- `language-not-supported` cannot come from a chat today: only a model on a node
  declares its languages.
- A token scoped to this addon's routes is refused, as `ai-assist` refuses one.
  A hub older than the header names no feature, so there only administrators
  can chat: the server is published before the addon.
- A run stopped, cut or failed without a reported count is charged the most it
  could have written. So is an outage a service states late (5 seconds after it
  took the call; 15 after the sending where the hub cannot tell when it
  connected): a gateway gave up on a model at work. With the default bounds nine
  to twelve such runs use up a person's day, also on a model at home: the day
  is counted for every model. It begins again at midnight UTC, and the refusal
  says `limit: "tokens-per-day"`.
- Turns of one role that follow each other reach the model as one, joined by a
  blank line: after a stopped or failed answer the app sends two in a row, and
  the template of some local models refuses that. The sizes and the number of
  turns are still counted as sent, never more strictly than the app counts.
- Taking `ai.assist` from a person does not cut an answer that is already
  running. Nothing tells the addon that a person's features changed; the answer
  ends within ten minutes, and the next request is refused.
- A usage row of a chat names the app `chat`: the request carries no app id.
- Whoever adds pictures sends `images` and drops the reason in the same change.

## Enforcement

`ai-chat-gate.spec.ts` (the hub's gate and the handler together, forged headers
included), `chat-route.spec.ts` (gates, offer, stop, what a run costs), `model-stream.spec.ts` (the provider
is told to stop on every return), `chat-wire.spec.ts` (real client and sockets)
and `chat-fixture.spec.ts`, which fails when the wire differs from the recorded
one. That a new reason stays honest is review only.
