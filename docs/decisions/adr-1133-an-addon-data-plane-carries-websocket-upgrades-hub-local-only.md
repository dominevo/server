---
id: D1133
title: An addon data plane carries WebSocket upgrades, hub-local only, under the same authentication as its HTTP
status: proposed
date: 2026-12-05
supersedes:
applies-to:
  - packages/system/src/http/reverse-proxy.ts
  - packages/system/src/http/data-plane-registry.ts
  - packages/system/src/kernel/moleculer/addon-data-plane-facility.ts
  - server/backend/src/main.ts
---

## Context

An addon that wraps a third-party web application, such as a device builder
dashboard that runs as a child process on loopback, must reach the viewer
through the hub, behind the hub session. Two existing mechanisms almost cover
it:

- `ctx.dataPlane.serve` gives an addon a loopback listener that the hub
  reverse-proxies under `/addon/<id>/<prefix>/`. It authenticates with the one
  verifier (D892), injects a per-listener secret, and pipes both directions.
  Range requests, backpressure and client disconnect therefore work natively.
- `ctx.dataPlane.proxy` (D1115) streams to a target the operator configured,
  and judges and pins the address.

Neither carries a WebSocket:

- The hub has exactly one `upgrade` listener. It answers `/trpc` and re-emits
  everything else to listeners that do not exist (`main.ts`, after
  `refuseForeignWsUpgrade`, D707).
- `upstream-proxy.ts` strips `upgrade` as a hop-by-hop header.
- `reverse-proxy.ts` has no upgrade path at all.

The dashboard's compile and log views are WebSocket-only, so the app is
unusable through the hub.

A generic hub-wide reverse proxy was considered and rejected. It would be a
second authentication path beside D892, and a second place that decides what
an addon may expose.

Reaching an addon that runs on an agent was also considered. The mesh is unary
RPC and events. A stream tunnel over it is a new transport primitive, out of
proportion to one feature. The operator chose instead to keep such user
interfaces on the hub and to run the heavy job (compile, OTA) on the chosen
node through an ordinary capability call (planning#954).

## Decision

A data-plane endpoint may declare `websocket: true`. For such an endpoint, the
hub's single `upgrade` listener routes `/addon/<id>/<prefix>/...` to it, under
these rules:

- **Authentication.** Same as the endpoint's HTTP requests: the one verifier
  and its `access` level.
- **Origin.** Checked exactly as for `/trpc` (D707).
- **Headers.** The listener secret and the `x-dominevo-*` principal headers
  are injected by the hub, and any client copies of them are stripped first.
- **Sockets.** Raw sockets are piped both ways once the upstream answers
  `101`. An upstream that does not answer `101` is relayed as an ordinary HTTP
  response and the socket is closed.

Upgrades are served only for data planes the hub can already serve:
hub-local, forked or builtin. An agent-hosted addon gets no upgrade path. A
user interface that needs one runs on the hub and dispatches node work through
a cap call.

`ctx.dataPlane.proxy` keeps stripping `upgrade`. A user's own backend is not
given a WebSocket by this record.

## Consequences

- The `upgrade` listener in `main.ts` grows one branch. It runs after
  `refuseForeignWsUpgrade` and before the re-emit fallthrough. `/trpc` is
  untouched.
- A hijacked data-plane reply does not pass the D425 `onSend` hook. An
  endpoint that serves HTML for framing therefore sets `frame-ancestors 'self'`
  itself, and the proxy drops any upstream `X-Frame-Options` or CSP
  `frame-ancestors` header, as the vendor login proxy already does (D955).
- An open WebSocket counts as a live client for the addon's idle timer. An
  addon that stops its child process when idle must not stop it under an open
  socket.
- Agent-hosted UIs stay impossible until someone needs a mesh stream tunnel
  badly enough to write its own record.

## Enforcement

- A spec on the reverse proxy covers four cases: an authenticated upgrade
  reaches the upstream and echoes frames; an unauthenticated one gets 401; a
  foreign `Origin` is refused; client-supplied `x-dominevo-*` headers never
  reach the upstream.
- A spec on the registry: an endpoint without `websocket: true` never receives
  an upgrade.
