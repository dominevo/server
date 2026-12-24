---
id: D1243
title: A blank HomeKit interface is the network of the hub's internal address, not every network
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/addon-export-hap/src/announce-network.ts
  - packages/addon-export-hap/src/hap-export.addon.ts
  - packages/addon-export-hap/src/accessory-publisher.ts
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
  second read 15 s later agrees (D49); the bridges are then stopped and started.
  Usernames, setup codes and ports come from the records and the pairing files
  stay, so nothing is paired again. The accessory ids stay too (next point).
- **A stored HAP id is never dropped on its own.** The HAP library keeps the
  accessory id of everything behind a bridge, and the instance ids of every
  service and characteristic, in one file per username. By default it drops from
  that file whatever is not attached when it looks, and it looks at every
  publish. A bridge is published with its first accessory only, so every start,
  a restart of the hub included, renumbered all the others, and a controller
  takes a new id for a new accessory. The purge is off for every accessory that
  is published, bridge or standalone. The library can only purge "everything not
  attached now", which cannot tell a removed device from one that is late or
  missing from a read (D49), so a removed device keeps its lines: its id goes to
  no other device and it gets the same one back when it is exposed again. The
  file goes when the pairing does: a bridge regenerated or deleted, a standalone
  accessory whose pairing is forgotten.
- **A network counts as reached only when everything is published on it.** Until
  then the failure is in the status and what is missing is tried again after
  15 s, then less often, at most every 5 minutes. A retry touches only what is
  not live: a bridge that did not start, a device or an action whose publish
  failed.
- **A publish that fails after the start joins the same retry**: a rename, a
  settings change, a rebuild after the device changed, a bridge restarted by an
  edit. The device stays exposed as it was last asked for, and the retry ends
  when it is unexposed, its bridge is disabled or deleted, or the export stops.
  There is one timer and one queue, so attempts never overlap. The first expose
  of a device is not retried: the operator gets the error and nothing is saved.
- **The status of a bridge shows its own failures.** One that cannot publish does
  not mark the others; the status of the whole export names it.
- **A "failed publish" is only what `Accessory.publish` rejects**, or a bridge
  that could not be started. A server that stops listening later, an
  announcement lost on the network and a device that could not be built are not
  seen by this retry.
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
progress and never publishes on a bridge that a move took down. One that has
waited 5 s logs one WARN.

The id file grows by a few lines for each device ever exposed. The update keeps
the ids it finds stored; what an earlier version dropped before is not recovered.

Restricting the announcement does not restrict who can connect: the HAP ports
still listen on every address.

## Enforcement

`packages/addon-export-hap/src/__tests__/announce-network.spec.ts` (the choice
and its certainty by interface name, the wait and its bound, the confirmed move,
the retry of a failed publish, the operator's entry) and
`packages/addon-export-hap/src/__tests__/announce-wiring.spec.ts` (the `bind`
that reaches `Accessory.publish` for a bridge, a camera and an action, what a held
start publishes and still lists, the status, the retry of only what failed, the
pairing identities across a move, a write that meets a move). In the same folder:
`stable-ids.spec.ts` (accessory and instance ids with the real HAP library, across
starts, a failed publish, any order, a move and a file stored by an earlier
version), `late-publish-failure.spec.ts` (failures after the start, their retry
and its end, the status per bridge) and `queued-writes.spec.ts` (every write
waits for the queue, the WARN).
