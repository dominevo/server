---
id: D1248
title: A command is sent within a limit or never, and is written to the hub at most once
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/sdk/src/command-delivery.ts
  - packages/sdk/src/system.ts
  - packages/ui-library/src/lib/command-mutation-defaults.ts
---

## Context

"Unlock" pressed while the hub was unreachable ran when the hub came back, however much later
(planning#1554). Reproduced with the SDK's own client against a real tRPC WebSocket server. Three
mechanisms did it, each correct for a query:

- tRPC's socket client queues what it cannot send and flushes the queue when the socket opens, with
  no time limit.
- On a reconnect it writes again every request still waiting for an answer. A closed socket rejects
  its waiting mutations first, but the new socket can open before the old one reports its close (a
  half-dead connection, a server-requested reconnect): the hub then ran the command twice. tRPC
  11.18 does this; a later 11.x re-sends subscriptions only.
- Above the SDK, React Query pauses a mutation started "offline" and runs it when "online". The admin
  UI defines online as "the hub socket is up", so this layer held the command before the SDK saw it.

## Decision

A command (a tRPC mutation) over the SDK's WebSocket is written to the hub within
`commandSendLimitMs` (5 s) of being asked, or it is dequeued and rejected with
`HubNotConnectedError` and never runs. Once written it is never written again: if its socket goes
before the answer, it is rejected with `CommandOutcomeUnknownError`. The limit does not apply to a
command the hub received, however slow the answer. Queries and subscriptions still wait and resume.
A React Query client that carries hub commands takes `COMMAND_MUTATION_DEFAULTS`
(`networkMode: 'always'`, no retry), so the SDK is the only layer that decides.

`CommandDelivery` does it in one place: a link in front of `wsLink` that can dequeue, and the socket
client's encoder, which runs exactly when a message is written. The age is checked against the wall
clock at the write too, because a timer stands still while a phone suspends the app.

Rejected: a race with a timeout around `mutate()`. The caller sees an error and the command still
runs. Rejected: one error for both cases. "Not sent" is safe to repeat, "unknown" is not.

## Consequences

- Reconnect attempts back off (2 s, then 4 s more), so a hub that returns within 5 s can still find
  the command given up. The operator is told and asks again.
- tRPC's scheduled reconnect closes the active socket even when a request has already opened a good
  one. A command whose answer is still due at that moment ends as `CommandOutcomeUnknownError`
  though the hub is fine. It is not repeated; before this record it failed the same way, untyped.
- `system.reconnect()` rejects at once the commands still queued on the old socket.
- Both errors keep the socket's close event as `cause`, where apps read the hub's close code.
- The SDK needs `@trpc/client` 11.9 or later, the first with a socket encoder.
- The HTTP transport (the CLI, and the sign-in procedures of every client) has no queue and no
  replay of ours; its errors are unchanged.
- An app with its own React Query client must set the same mutation defaults.

## Enforcement

`packages/sdk/src/__tests__/command-delivery.spec.ts` (a real client, a real server, a relay that
freezes a connection) counts what the hub executed. `command-mutation-defaults.spec.tsx` covers the
React Query half. That every new `QueryClient` takes the defaults is review only.
