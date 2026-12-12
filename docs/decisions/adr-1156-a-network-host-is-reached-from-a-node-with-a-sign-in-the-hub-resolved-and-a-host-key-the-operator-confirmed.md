---
id: D1156
title: A network host is reached from a node, with a sign-in the hub resolved and a host key the operator confirmed
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/addon-net-tools/src/**
  - packages/types/src/capabilities/net-hosts.cap.ts
  - packages/types/src/capabilities/net-files.cap.ts
  - packages/types/src/capabilities/net-reach.cap.ts
---

> Amended by D1170: who may use it, and whose records these are.

> **Amended by [D1172](./adr-1172-a-node-stream-is-a-duplex-byte-session-between-two-nodes-spliced-by-the-hub-and-opened-only-by-an-offer.md), 2026-12-12.** The terminal of a host reached from an agent is carried by a node stream. The sign-in still travels only inside the mesh call.

## Context

Net tools keeps a list of network hosts (a NAS, a router, a server) and reaches
them over SSH and file protocols. Two things had to be decided before the first
connection could be written.

**Where the connection opens.** A host is often reachable only from one node:
an agent on another subnet, or one behind a tunnel. The hub cannot assume it
can dial the address itself. The registry, on the other hand, must be one list
for the whole cluster.

**Who holds the sign-in.** The keychain is the hub's. The first shape considered
was for every node to resolve a keychain reference on its own; it would have
needed a second keychain, or a keychain read exposed to agents, for one consumer.

**How a host key becomes trusted.** The existing SFTP storage destination does
not verify the server key at all. Accepting the first key silently ("trust on
first use" with no question) makes the first connection the one an attacker
wants, and a prompt with a "connect anyway" button makes a changed key a
formality.

## Decision

The registry (`net-hosts`), the saved sign-ins and the pinned keys live on the
hub. Every node registers the internal, node-hosted connector `net-reach`; the
hub calls it pinned to the host's "reach from" node. The hub resolves the
sign-in from its keychain and sends it inside that one mesh call; the reaching
node keeps nothing and logs nothing of it. A sign-in is never inline on a host
or a share — a host and a share name an identity by id — and never travels
through an environment variable or an argument list. A sign-in the keychain
cannot open is refused (`sign-in-unavailable`), never sent as a marker.

An SSH host key is pinned only after the operator confirmed it. `checkHostKey`
shows the SHA-256 fingerprint the host presented; `trustHostKey` pins exactly
that fingerprint, only while the presentation is fresh, and never over an
existing pin. Every later connection carries the pin to the node, which
compares it during key exchange — before any credential is offered. A key that
differs is a hard stop: there is no option to continue, and only an
administrator forgetting the pin (`forgetHostKey`) allows a new confirmation.
A host with no pin is refused before the sign-in is even resolved. Changing a
host's address or SSH port drops its pin. A pin belongs to the address and port
it was confirmed on: a share on another port is unknown, not changed.

File bytes leave the reaching node through `ctx.peerBytes` (D613): the cap
method answers a one-shot ticket, never a byte field.

A browser reaches those bytes through the hub's data plane, never through a
cap method: `GET /addon/net-tools/download/<hostId>/<shareId>?path=` streams a
file as an attachment (the browse feature; the page first asks the same URL
with `check=1` and its bearer, which authorizes and looks without minting an
offer, then lets the browser stream the file with the session cookie — same
gates on both requests, and a failure after the check shows only in the
browser's download UI), and `PUT
/addon/net-tools/upload/<hostId>/<shareId>?path=` writes one (administrators).
An upload hands the request body to the reaching node as a ticket; the node
opens the destination first and never overwrites (`exists`). Rename, move and
delete are administrator cap methods; a move stays inside its share, a
read-only share refuses every write, and a share's root is never renamed or
deleted. Browsing and downloading are one feature, `net-tools.browse`, that a
viewer role may hold; everything else on these caps is administrator only.

## Consequences

- Agents get no keychain. The operator confirmed this shape (2026-12-10): a
  sign-in exists on a node only for the one connection it was sent for.

- A sign-in crosses the mesh in a call body. The mesh is mutually authenticated
  (D857), and the cap's sign-in fields are declared secret so they are scrubbed
  from logs; a node that is compromised sees the sign-ins of the hosts reached
  through it, and only those.
- A ticket is same-host, and only the hub's data plane is reachable from a
  browser. A host whose "reach from" node is not the hub can be listed, renamed
  and deleted through the ticket path; its terminal and its file downloads and
  uploads travel as node streams (D1172), opened by an offer the reach node
  makes after it settled the host key and the sign-in. This replaced the first
  answers, `terminal-not-available-from-node` and `reach-node-bytes-unsupported`,
  which no longer exist.
- The browse feature is attached to the viewer app until Net tools has an app
  of its own.
- An operator who replaces a machine must forget its key explicitly. That is
  the point.
- The connector is internal: nothing outside the hub's own providers may call
  it, and every method is admin-tier.

- "Check what it offers" is a port check, not a protocol handshake: an open
  port offers a share kind, and the first real connection is what proves it.
- A binary a share kind needs (an SMB client, an NFS mount helper) is resolved
  through `ensureBinary`, never a private check; a node that lacks the
  privileges for a mount refuses with its own named reason.

## Enforcement

`packages/addon-net-tools/src/__tests__/trust.spec.ts` and `reach-ssh.spec.ts`
run against a real SSH server on loopback and count authentication attempts: a
changed key must produce zero. `files.spec.ts` asserts that an unpinned host is
refused with no sign-in resolved. `files-data-plane.spec.ts` asserts the cross-node refusal in both directions
and `reach-writes.spec.ts` that nothing is overwritten.
`check-secret-fields-declared` covers the
secret fields. That no code path adds a "continue anyway" is review only.
