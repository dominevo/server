---
id: D1248
title: A command is sent within a limit or never, and is written to the hub at most once
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/sdk/src/command-delivery.ts
  - packages/sdk/src/system.ts
  - packages/sdk/src/ws-reconnect-delay.ts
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

A command (a tRPC mutation) over the SDK's WebSocket is written to the socket within
`commandSendLimitMs` (5 s) of being asked, or it is dequeued and rejected with
`HubNotConnectedError` and never runs. Once written it is never written again: if its socket goes
before the answer, it is rejected with `CommandOutcomeUnknownError`. The limit is on the write, not
on the arrival: written bytes are out of the SDK's hands (see the open gap below). It does not apply
to a slow answer either. Queries and subscriptions still wait and resume.
A React Query client that carries hub commands takes `COMMAND_MUTATION_DEFAULTS`
(`networkMode: 'always'`, no retry), so the SDK is the only layer that decides.

`CommandDelivery` does it in one place: a link in front of `wsLink` that can dequeue, and the socket
client's encoder, which runs exactly when a message is written. The age is checked against the wall
clock at the write too, because a timer stands still while a phone suspends the app.

The caller can take a command back with the call's abort signal, which tRPC's socket link ignores.
Aborted before the write, or already aborted when asked, it is dequeued (or never queued) and rejected
with `HubNotConnectedError`, and never runs. Aborted after the write, it is rejected at once with
`CommandOutcomeUnknownError` and never sent again: the hub may have run it. An abort after the answer
does nothing. This is for mutations only; a query or a subscription is as tRPC leaves it.

Rejected: a race with a timeout around `mutate()`. The caller sees an error and the command still
runs. Rejected: one error for both cases. "Not sent" is safe to repeat, "unknown" is not.

## Open gap: a silent network drop

When the network goes without closing the socket (a dead path, not a stopped hub), the socket looks
open until the keepalive gives up: up to 10 s to the next ping plus 6 s for its pong, about 16 s. A
command given in that time is written at once, and the operating system delivers the bytes when the
path heals. Measured with a relay that freezes the connection: the caller got
`CommandOutcomeUnknownError` after 55 s, and the hub ran the command after the thaw. So "unlock" can
still run late in this case, once, with its caller told "unknown", never "not sent".

The client cannot close this gap, because it cannot take back what it has written. The fix is on the
hub: refuse a command older than the limit on arrival. That is a separate slice and is not built.

## Consequences

- Reconnect attempts fall at 0.9, 1.8, 2.7, 3.6 and 4.5 s after the close (then 4, 8, 16 and 30 s
  apart), so a hub back within about 4 s is found before a command given at the drop is given up.
  Later than that the operator is told and asks again.
- The quick pace is for a hub that went away, not for one that accepts a socket and closes it at once.
  Each socket in a row that lived under 10 s moves the next attempts one step along that schedule, so
  such a hub meets the longer waits after five. A socket that lived puts the pace back.
- A bounded retry loop around a mutation now meets quick refusals during an outage, where one attempt
  used to wait for the hub. It must not count `HubNotConnectedError`. The live player would have been
  dead after about 13 minutes; it now keeps its budget and reconnects when the socket is back.
- tRPC's scheduled reconnect closes the active socket even when a request has already opened a good
  one. A command whose answer is still due at that moment ends as `CommandOutcomeUnknownError`
  though the hub is fine. It is not repeated; before this record it failed the same way, untyped.
- The net-tools terminal, on a page off the hub's origin, asks for its socket ticket with a mutation. On
  `HUB_NOT_CONNECTED` it reports a closed connection and reconnects, instead of a missing permission.
- `@dominevo/ui-library` needs the SDK that first ships these errors, and says so in its peer range.
- `system.reconnect()` rejects at once the commands still queued on the old socket.
- Both errors keep the socket's close event as `cause`, where apps read the hub's close code.
- The SDK needs `@trpc/client` 11.9 or later, the first with a socket encoder, and declares it as a
  peer dependency.
- The HTTP transport (the CLI, and the sign-in procedures of every client) has no queue and no
  replay of ours; its errors are unchanged.
- An app with its own React Query client must set the same mutation defaults.

## Enforcement

`packages/sdk/src/__tests__/command-delivery.spec.ts` (a real client, a real server, a relay that
freezes a connection) counts what the hub executed, aborted commands included, and how often a hub that
closes every socket is asked. `command-mutation-defaults.spec.tsx` covers the
React Query half, `ws-reconnect-delay.spec.ts` the reconnect pace and
`camera-stream-player-hub-away.spec.tsx` the live player. That every new `QueryClient` takes the defaults is review only.
