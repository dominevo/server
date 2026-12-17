---
id: D1172
title: A node stream is a duplex byte session between two nodes, spliced by the hub and opened only against an offer
status: accepted
date: 2026-12-12
supersedes:
applies-to:
  - packages/types/src/interfaces/addon-node-streams.ts
  - packages/types/src/capabilities/node-streams.cap.ts
  - packages/system/src/kernel/node-streams/**
  - packages/system/src/kernel/moleculer/addon-node-streams-facility.ts
  - server/backend/src/api/node-streams/**
---

## Context

D613 gave addons a byte transport and stopped at the node boundary on purpose:
the listener is loopback, a ticket names the node it was minted on, and
`peerBytes.open` refuses `cross-node` without dialling. It names what widening
would take: a routable listener, "a security decision for the operator and not
a refactor".

D1156 met the same boundary from the other side. A network host reached from an
agent was first refused (`terminal-not-available-from-node`,
`reach-node-bytes-unsupported` for files), because its terminal is an SSH shell that
must travel between nodes. Both are now served by node streams and those two
refusals are gone.

Three shapes were considered first and not taken.

Carrying the bytes on the mesh. Moleculer is the control plane. A shell on the
mesh socket shares a connection with every cap call to that node and has no
backpressure of its own.

A routable listener on each agent. An agent that dials only the hub would need
a new inbound port on every site, and agent-to-agent would need a full mesh
that does not exist.

A client certificate on the hub's HTTPS port. `requestCert` belongs to the
listener, not to a path, so every browser and app connection would be asked for
one. The port can sit behind a TLS-terminating tunnel that drops the
certificate. It adds nothing a mesh-delivered ticket does not already prove.

Found on the way: the two existing agent-to-hub HTTPS dials
(`fetch-bundle-from-hub`, `hub-membership-client`) do not verify the hub's
certificate. They carry bytes checked by a hash. A shell cannot be checked by a
hash, so a node stream pins the hub certificate before it writes a byte.

## Decision

`ctx.nodeStreams` is the duplex byte session between two nodes. A session exists
only where an addon OFFERED it, and both ends dial the hub.

1. A node addon calls `nodeStreams.offer(...)` from a cap method it already
   gates, and returns the `NodeStreamOffer` as that method's answer. An offer is
   a reference, not a credential. Nothing is reachable that was not offered.
2. The peer calls `nodeStreams.open(offer)`. Hub-main refuses `node-offline`
   for an offer whose node the registry calls offline, then mints two one-use
   tickets: 32 random bytes, kept as a SHA-256, bound to a session, a node and a
   role, valid 15 s. The offering node receives its ticket through the kernel
   action `$node-streams.dial`, which admits only the hub as sender. The opener
   receives its own as the answer to its call.
3. Each end dials `/_kernel/node-stream` from its own addon process and presents
   its ticket as a bearer token in the `Authorization` header, never in the URL.
   The ticket carries the SHA-256 of the hub certificate(s) the listener serves.
   The dialler opens the TLS socket itself and compares the fingerprint before
   any HTTP byte. A mismatch ends with `hub-identity-mismatch`. The route refuses
   any request carrying an `Origin` header, a browser's signature.
4. No client certificate is requested on the hub's HTTPS port. Mesh identity is
   proven by a signed dial proof instead. The dialling end signs
   `(sessionId, role, hubCertSha256, timestamp)` with its mesh key. The hub
   checks the signature against the leaf it recorded for that node, not revoked,
   inside its validity, CN equal to the node, before it consumes the ticket. A
   token that leaks is useless without the node's mesh key.
5. A forked addon has no mesh key. The key stays in its node's main process,
   which signs for the child over the UDS and nothing else. An offerer proof is
   signed only for a session whose dial instruction that parent delivered to
   that child, once. An opener proof cannot be tied to a delivery, so it is
   bounded by a freshness window, a per-child rate limit, and one log line per
   signature.
6. Hub-main terminates both sockets and splices them. Hub to agent and agent to
   agent are the same path. Bytes never ride the mesh socket.
7. Half-close is an end contract. A `half-close` control frame is forwarded to
   the other end, and the session finishes `closed-local` only when both ends
   have half-closed. Control frames are JSON text, at most 1 KiB, validated
   before they are parsed. Binary frames are payload.
8. No end writes a chunk its socket has not taken (D447), at every stage,
   including the splice. Every session ends with exactly one reason, reported to
   both ends and logged with `tags: { nodeId }`.
9. Sessions are bounded (table below). This is an interactive byte session, not a
   frame pipe (D9, D18).

| Bound | Value |
| --- | --- |
| Ticket TTL (`NODE_STREAM_TICKET_TTL_MS`) | 15 s |
| Offer TTL (`NODE_STREAM_OFFER_TTL_MS`) | 30 s |
| Outstanding offers per process (`NODE_STREAM_MAX_OUTSTANDING_OFFERS`) | 16 |
| Sessions per node (`NODE_STREAM_MAX_SESSIONS_PER_NODE`) | 8 |
| Sessions on the hub (`NODE_STREAM_MAX_SESSIONS`) | 32 |
| Control frame (`NODE_STREAM_CONTROL_FRAME_MAX_BYTES`) | 1 KiB |
| Binary frame (`NODE_STREAM_MAX_FRAME_BYTES`) | 1 MiB, else `frame-too-large` |
| Write chunk (`NODE_STREAM_WRITE_CHUNK_BYTES`) | 64 KiB |
| Stall: a write not drained (`NODE_STREAM_STALL_MS`) | 30 s, else `stalled` |
| Idle: no byte either way (`NODE_STREAM_IDLE_MS`) | 15 min, else `idle-timeout` |
| Ping / pong (`NODE_STREAM_PING_INTERVAL_MS`, `NODE_STREAM_PONG_TIMEOUT_MS`) | 30 s / 10 s, else `peer-lost` |
| Proof freshness (`NODE_STREAM_PROOF_MAX_SKEW_MS`) | 30 s |
| Refused attempts per remote address | 10 per minute (`NODE_STREAM_MAX_FAILURES`, `NODE_STREAM_FAILURE_WINDOW_MS`), then 429 |

The end reasons are `closed-local`, `closed-remote`, `idle-timeout`, `stalled`,
`peer-lost`, `peer-never-dialled`, `frame-too-large`, `node-offline`, `shutdown`,
`error`, `hub-identity-mismatch`. A refusal before the splice names its own code:
`same-node`, `node-unsupported`, and the offer and ticket refusals.

This amends D613: a `PeerBytesTicket` still never crosses a node, and
`peerBytes.open` still refuses `cross-node`. A node stream is the answer for a
long-lived duplex session; a one-shot body across nodes stays unsupported. It
amends D1156: the terminal of a host reached from an agent is carried by a node
stream. The sign-in still travels only inside the mesh call (D1156).

## Consequences

- Every byte of a session crosses hub-main once. That is accepted for
  interactive sessions under the bounds above. Media is out of scope.
- The hub's HTTPS port must be reachable from every node at the `internal`
  address. It already is, for addon bundles.
- `types` and `system` ride the `@dominevo/server` closure. A node without the
  `$node-streams` service answers `node-unsupported` with an "update the node"
  hint, not a failure.
- A same-node session is refused `same-node`. The local path stays the local path.
- Neither agent-main nor a hub runner's parent carries session bytes; the two
  ends are addon processes.
- Files of a host reached from an agent remain refused. A one-shot body over this
  path is a later decision.
- The two unverified hub dials named in Context are not changed here.

## Enforcement

`node-stream-broker.heavy.spec.ts` covers the ticket lifecycle and the bounds.
`node-stream-upgrade.spec.ts` covers the hub route, including the `Origin`
refusal. `node-stream-proof.spec.ts` and `forked-child-signer.spec.ts` cover the
recorded-leaf checks, the delivery binding and the opener rate limit.
`addon-node-streams-facility.spec.ts`, `node-stream-agent-to-agent.spec.ts` and
`node-stream-forked-addon.heavy.spec.ts` (heavy lane: nightly, planning#1324) cover the offer, the splice and a forked
addon's dial.

`scripts/check-node-stream-route-single-owner.ts` keeps the route literal
`/_kernel/node-stream` and the service name `$node-streams` in their owner trees
in production code, and out of every addon package. It does not catch an addon
that opens its own WebSocket to the hub port under another name: that is review
only.
