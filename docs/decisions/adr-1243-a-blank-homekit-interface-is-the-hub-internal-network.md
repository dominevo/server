---
id: D1243
title: A blank HomeKit interface is the network of the hub's internal address, not every network
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/addon-export-hap/src/announce-network.ts
  - packages/addon-export-hap/src/hap-export.addon.ts
---

## Context

The HomeKit export has an optional network interface. Blank meant "no bind",
and with no bind the mDNS responder inside the HAP library announces and
answers on every interface of the host. It re-reads the interfaces every 15 s,
so a second network attached to a running hub was picked up with no restart.
With a gateway that repeats mDNS between the two networks, every announcement
came back to the hub as a query to answer: a loop of about a thousand packets
a second, which binding one interface by hand ended.

`bind` accepts interface names and IP addresses. Either restricts only the mDNS
responder: the TCP server listens on the unspecified address in both cases. A
name is followed by the responder: an address that changes on it is
re-announced with no republish. An address is resolved to an interface once,
is announced nowhere after it changes, and makes the publish throw when no
interface carries it.

## Decision

A blank interface is the interface that carries the `internal` role of
`local-network` (D729, D732), and HAP is given its NAME. The palette is never
ranked in the addon.

- **Not known at start** (the read fails, does not answer, or is `null`): no
  bridge is published, the status names the reason, and the read is repeated
  every 5 s. After 60 s HomeKit is announced on every network with a WARN that
  names the reason, and moves to the right one when the answer arrives. A
  whole bridge that is late reads as "no response", not as removed accessories
  (D1236).
- **Known, but on no interface of this host** (the hub is behind an address
  translation, or the flagged address is a hostname): every network at once,
  with a WARN that asks for an interface by hand. Waiting would not help.
- **Later.** It is read again on `LocalNetworkChanged` and every 5 minutes,
  because a role flag moves with no event and events may be lost. A failed or
  `null` read changes nothing. The same interface is not a change. Another
  interface is followed only when a second read 15 s later agrees (D49); the
  bridges are then stopped and started with the identities and pairings they
  had.
- **An interface the operator typed always wins** and the internal address is
  not read. One this host does not have is an ERROR and the status error,
  nothing is published on another network in its place, and it is used when it
  appears. `::` asks for every network on purpose.

Rejected: publishing on every network until the address is known. It is the
storm this record exists for, once per start, and it makes every start publish
twice.

## Consequences

A hub on two networks whose Apple home hub sits only on the second one is no
longer found there after the update: the operator enters that interface, or
`::`. A hub whose internal address is not on one of its interfaces behaves as
before, and says so in the log. The first publish of a start can be up to 60 s
later when `local-network` does not answer.

Restricting the announcement does not restrict who can connect: the HAP ports
still listen on every address.

## Enforcement

`packages/addon-export-hap/src/__tests__/announce-network.spec.ts` (the choice,
the wait and its bound, the confirmed move, the operator's entry) and
`packages/addon-export-hap/src/__tests__/announce-wiring.spec.ts` (the `bind`
that reaches `Accessory.publish`, nothing published while held, the status, the
identities across a move).
