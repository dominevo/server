---
id: D1290
title: A model's functions are light MCP reads, run on the hub as the person who asked
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/types/src/capabilities/home-read.cap.ts
  - packages/addon-ai/src/assist/chat-loop.ts
  - packages/addon-ai/src/assist/home-functions.ts
  - packages/addon-ai/src/assist/home-consents.ts
  - packages/addon-ai/src/assist/home-free-answers.ts
  - server/backend/src/auth/person-tickets.ts
  - server/backend/src/api/core/mcp-tools.router.ts
  - server/backend/src/api/data-plane/serve-data-plane.ts
---

## Context

In the Chat app a person asks about their home, and the model answers from data
the hub has. The hub already serves a catalog of tools to MCP clients (D1206),
but those answer with whole records for a large model. A small local model needs
few functions, plain names, flat arguments and short answers.

The addon that runs the model cannot do the reading as itself: `ctx.api` acts as
the hub, and an answer would then hold more than the person may see.

Rejected:

- **The app runs the loop** over `mcp.callTool`. The rules on what may reach an
  online model would live in the app, an older app would have others, and every
  answer would travel to the phone and back.
- **The addon names the person it acts for.** The hub would have to believe an id
  an addon states.
- **A second register of functions for the chat.** Two descriptions of one read
  drift apart.

## Decision

One declaration serves both. A light function is a cap method with
`mcp: { …, effect: 'read', data }`; `data` puts it in the light set and says what
its answer holds. `home-read` holds the first seven, each a hub read made AS THE
CALLER.

The loop runs on the hub, in the addon. For a data plane that declares
`actsForPerson`, the hub adds a ticket to a person's own request. It stands for
that person, that credential and that request: the hub verifies the credential
again on every use, and the ticket ends with the request. `mcp.functionsFor` and
`mcp.callFor` take it, only from the hub's own addons, and reach the light reads
alone.

Home data goes freely to a model in the house. It goes to a model online only
after the person's own yes for that destination, asked apart from the one for
the text and checked on the hub before anything is read. An app that has not shown
it can ask for that yes gets an answer without the home. That holds for earlier
answers too. The hub knows by digest which answers it wrote without the home and
treats every other one as home data: a mark sent by the app would be the word of
an app, and one the hub kept per conversation would need it to keep conversations.

What a function returns is data. It goes back fenced as such, and since every
function only reads, text inside it can change nothing.

## Consequences

- A new function is a line beside a cap method, seen by MCP clients too. The set
  stays at twelve or fewer with at most three flat arguments.
- A light function never writes. Commands from a conversation need a decision of
  their own, with the person's confirmation in the app.
- The bounds (calls, rounds, time, characters) belong to the hub.
- A model that cannot use functions answers as before.
- An answer names what could not be read, in a field of its own. A function that
  leaves it out would let the model say that all is well.
- Every model that takes functions is offered them. The benchmark helps to choose
  one; it switches nothing.
- After a restart of the hub, or for a chat begun with the model on the device, a
  model online asks for the yes once even if no earlier answer held home data.
- `data` is a field and not a toolset name because a published CLI refuses a
  catalog with a toolset it does not know.

## Enforcement

Codegen refuses a light tool that writes, has more than three arguments or makes
the set too long (`scripts/lib/mcp-tool-problems.ts`). `person-tickets.spec.ts`,
`mcp-person-functions.spec.ts`, `mcp-person-bridge.spec.ts` (the route from the
addon's process to the owners of the data), `home-read.router.spec.ts` and
`chat-home.spec.ts` hold the ticket, the reach, a restricted person and the
consent.
