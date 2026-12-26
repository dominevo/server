---
id: D1264
title: A chat with the hub's model is a data plane behind the ai.assist feature, and only for models the hub itself streams
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/addon-ai/src/assist/chat-plane.ts
  - packages/addon-ai/src/assist/chat-offer.ts
  - packages/addon-ai/src/assist/chat-run.ts
  - packages/addon-ai/src/stream/model-stream.ts
---

## Context

D1233 gave people `generate` and `translate`: one question, one whole answer. A
conversation needs the answer as it is written and the earlier turns as turns.
The wire was agreed with the app first (planning#1563). Three points were left
to the code.

- **Who gets in.** The natural choice was `access: 'viewer'`, whose handler is
  told who asks. It admits everybody who can sign in, and the hub does not tell
  a data plane which features a person holds, so the handler could not have
  refused anyone without the `ai.assist` feature.
- **Models on a node.** They are asked through one capability call that takes one
  prompt and answers whole. Turns could only travel flattened into that prompt,
  where a person can write a line that looks like the assistant's, and the
  "stream" would be one piece after minutes of silence.
- **Why there are no pictures.** The contract has two reasons, and neither says
  that the hub does not take them yet.

## Decision

The chat is served at `/addon/ai/chat` with `access: 'authenticated'` and
`feature: 'ai.assist'`, and every run goes through the runner of `ai-assist`:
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
- A token an administrator scoped to this addon's routes passes the hub's gate,
  and the handler cannot tell it from a person. It spends the bounds of the user
  who made it.
- A usage row of a chat names the app `chat`: the request carries no app id.
- Whoever adds pictures sends `images` and drops the reason in the same change.

## Enforcement

`chat-route.spec.ts` (gates, offer, stop), `model-stream.spec.ts` (the provider
is told to stop on every return), `chat-wire.spec.ts` (real client and sockets)
and `chat-fixture.spec.ts`, which fails when the wire differs from the recorded
one. That a new reason stays honest is review only.
