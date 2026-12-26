---
id: D1271
title: The hub never restores the object identity noted beside an input
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - server/backend/src/api/trpc/input-transformer.ts
  - server/backend/src/api/trpc/input-type-notes.ts
  - server/backend/src/api/trpc/api-socket-options.ts
  - packages/sdk/src/command-delivery.ts
---

## Context

The serializer of our clients writes every value in full, and notes two things beside an input: which
places held the same object, and the types JSON cannot write. The hub applied both notes as received.
Nothing needs the shared identity. The types are needed, but only the few our methods take.

The first plan was to refuse every input that notes a shared object. Our own clients send that note in
ordinary calls: one date used for `from` and `to` is enough. That refusal would have failed calls of
installed apps.

A decoder that throws was rejected too: the socket adapter answers a throw without an id, so the client
cannot tell which call it was for.

## Decision

The shared identity is never restored. Each copy arrives as its own value, equal to the others.

A type note is checked against the JSON as received before it is applied (`input-type-notes.ts`): the
place exists by own keys, is named once, and holds what our serializer writes for that type. The types
accepted are the four our callers send: dates, `undefined`, the numbers JSON cannot write, and bytes.
Every other type is refused. The number of notes and the depth of their paths are bounded for each input.

An input that leaves a copy out, or whose notes cannot be read, is refused with a coded `BAD_REQUEST` for
that call alone, on the socket and over HTTP; the socket stays open.

The API socket takes messages of up to `API_SOCKET_MAX_MESSAGE_BYTES` and closes with 1009 at the
first larger one. A client says "too large, did not run" only of a command whose message was certainly
the one refused. The others keep the unknown outcome of D1248.

## Consequences

- A procedure cannot rely on two parts of its input being the same object.
- A client that omits copies (the serializer's `dedupe` option) cannot call the hub.
- An object used twice that JSON cannot write, such as a function or an invalid date, is refused.
- An input with more than `MAX_TYPE_NOTES` dates or `undefined` fields is refused; a batch of the
  records store at its largest keeps a hundred for each record. Leave a field out instead of sending
  `undefined`.
- A method cannot take a set, a map, a pattern, an error, a `URL` object or a bigint over the API. Send
  a list or a text. The answers of the hub can still hold them.
- A new type is accepted only together with a method that needs it and a check of its own.
- Further limits on the API are tracked separately.
- The answers of the hub are written as before.

## Enforcement

`server/backend/src/api/trpc/__tests__/input-over-the-wire.spec.ts`, through the real adapters and our
own client, and `packages/sdk/src/__tests__/command-delivery.spec.ts`.
