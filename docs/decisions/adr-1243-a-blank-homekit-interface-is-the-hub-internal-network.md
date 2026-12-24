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

- **It narrows only when it is certain.** The address must be on an interface
  that `local-network` classifies as wired or wireless LAN (never a mesh, a VPN
  or a container network), and no other interface may be left unclassified. The
  classification knows few names: `br0`, `bond0`, `enp3s0`, `eno1`, `ens18` and
  `Wi-Fi` all read as `other`, and any of them may be the real LAN. Mesh
  interfaces that also read as `other` are recognised by name. In every other
  answered case, "the hub has no internal address" and "no interface carries it"
  included, HomeKit is announced on every network at once, as before this
  record, with one INFO line and a hint in the export status that name the
  reason.
- **Not known at start** (the read fails or does not answer): no bridge is
  published, the status names the reason, and the read is repeated every 5 s.
  After 60 s HomeKit is announced on every network with a WARN, and moves when
  the answer arrives. A whole bridge that is late reads as "no response", not as
  removed accessories (D1236). Meanwhile the export lists answer from the stored
  exposure and the device panel stays, with the reason (D315).
- **Later.** It is read again on `LocalNetworkChanged` and every 5 minutes,
  because a role flag moves with no event and events may be lost. A failed read
  changes nothing, nor does an address that is gone while the interface in use
  still exists. Another answer, a new doubt included, is followed only when a
  second read 15 s later agrees (D49); the bridges are then stopped and started
  with the identities and pairings they had.
- **A network counts as reached only when everything is published on it.** Until
  then the failure is in the status and what is missing is tried again after
  15 s, then less often, at most every 5 minutes. A retry touches only what is
  not live: a bridge that did not start, a device or an action whose publish
  failed.
- **An interface the operator typed always wins** and the internal address is
  not read. One this host does not have is an ERROR and the status error,
  nothing is published on another network in its place, and it is used when it
  appears. `::` asks for every network on purpose.

Rejected: publishing on every network until the address is known. It is the
storm this record exists for, once per start, and it makes every start publish
twice.

Rejected: teaching `classifyKind` the missing names here. It decides which
addresses the hub offers to every client, so it changes on its own evidence.

## Consequences

A hub on two recognised networks whose Apple home hub sits only on the second
one is no longer found there after the update: the operator enters that
interface, or `::`. A hub with an unrecognised interface name keeps the old
behaviour, the loop included, until an interface is entered by hand; a macOS
host usually has such interfaces. The first publish of a start can be up to 60 s
later when `local-network` does not answer.

A write from the cap (expose, unexpose, rename, a device setting) runs in the
same queue as the start and stop of the bridges, so it waits for a start in
progress and never publishes on a bridge that a move took down.

Restricting the announcement does not restrict who can connect: the HAP ports
still listen on every address.

## Enforcement

`packages/addon-export-hap/src/__tests__/announce-network.spec.ts` (the choice
and its certainty by interface name, the wait and its bound, the confirmed move,
the retry of a failed publish, the operator's entry) and
`packages/addon-export-hap/src/__tests__/announce-wiring.spec.ts` (the `bind`
that reaches `Accessory.publish` for a bridge, a camera and an action, what a held
start publishes and still lists, the status, the retry of only what failed, the
identities across a move, a write that meets a move).
