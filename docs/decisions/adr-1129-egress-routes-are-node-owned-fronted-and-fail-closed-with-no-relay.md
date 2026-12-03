---
id: D1129
title: Egress routes are node-owned, fronted by a loopback port that fails closed, and never relayed
status: accepted
date: 2026-12-03
supersedes:
applies-to:
  - packages/types/src/capabilities/egress-routes.cap.ts
  - packages/system/src/builtins/local-network/egress/**
---

## Context

A consumer that must leave through a VPN or a proxy (a scraper, a downloader) ran its own
tunnel supervisor. Two copies of the same hard-won code (child lifecycle, key handling, leak
checks) would drift, and a consumer holding a URL to a tunnel that later leaked or died had
nothing stopping it from going out the wrong way. A relay across nodes would have hidden
which node's address a request really left from.

## Decision

Egress is a platform capability, `egress-routes`, provided by the existing `local-network`
owner. A route belongs to one node and only that node runs it. Every route has a loopback
front (SOCKS5 with remote DNS, and HTTP CONNECT) on a stable port, and the front is where it
fails closed: it refuses a connection whenever the route is not `ready`, its verdict is
`leak`, or the verdict is `unknown` on a VPN. A verdict comes from two independent echo
services; a failed lookup is a `null` address, and an `unknown` check never changes state.
`acquire` serves only the node that runs the route and answers `wrong-node` otherwise: there
is no relay. The verdict belongs to one tunnel instance: a tunnel that goes down or relaunches
drops it to `unknown` and nothing flows until a fresh check proves it. The front keeps its
port across a restart or an edit. A `proxy` route forwards on an `unknown` verdict by design:
its front only dials the configured proxy, so nothing leaves on the node's own line. Routes are rows of a record kind with keychain-backed secrets. P1 targets Linux
nodes (a pinned wireproxy, sha256 verified before unpacking); other platforms refuse by name.

## Consequences

A consumer asks for the route on its own node, and re-acquires after a refusal (`epoch`
changes when the runner restarts). A route that leaks stops carrying traffic by itself, even
for a caller that never asks again. A VPN route is unusable until its first successful check.
Adding a platform means pinning a build and its hash. The standalone backend of the first
consumer is retired in a later step; a default notification rule is a later step.

## Enforcement

Specs: the front refusing unless ready/ok, the config deleted once healthy, `wrong-node`, a
`null` address on a failed lookup, `unknown` never changing state, and the pinned checksum.
`check-keychain-backed-rows` pins the secret fields to their owner. Router spec for the cap.
