---
id: D1170
title: Net tools hosts, sign-ins and pins are private to the person who made them, and the app is reached through one feature grant
status: accepted
date: 2026-12-12
supersedes:
applies-to:
  - packages/addon-net-tools/src/**
  - packages/types/src/capabilities/net-hosts.cap.ts
  - packages/types/src/capabilities/net-files.cap.ts
  - packages/types/src/capabilities/net-reach.cap.ts
  - packages/types/src/interfaces/addon-data-plane.ts
  - server/backend/src/api/data-plane/addon-ws-upgrade.ts
---

Amends D1156 (the registry, the sign-in resolution and the key pin stay as D1156
says them; who may see and use them changes).

## Context

D1156 made Net tools an administrator's tool, with one exception: browsing and
downloading, which a viewer role could hold as the feature `net-tools.browse`.
The registry, the saved sign-ins and the pinned keys were one list for the
cluster. Making the tool usable by people other than the administrator (planning
#1139) put three questions on the table.

**Whose records are these.** A host, a sign-in and a pin are one person's
credentials in everything but name. One shared list would show a sign-in's label
and username to everybody who may open the app, and would let any of them start a
shell with it.

**How a person is allowed in.** The first reading of "the existing scopes" was an
addon scope for `net-tools`. It cannot be expressed. The `addon` token scope never
matches a cap method (the generated method-access map carries a null `addonId`
for every cap method), and for a person the grants rows decide alone (D1130):
`setUserAccess` takes a feature item, not an addon row. The model that exists for
"this person may use this part of the product" is the feature (planning#921).

**What a terminal costs.** A shell is a long-lived socket that holds a key
exchange, a keychain read and a remote process. One person opening them without
bound would use the hub's total (8) for everybody.

## Decision

**Access is the feature `net-tools.use`, not an addon scope.** It is declared on
`net-hosts` (`defaultRoles: ['admin']`, so it is off until an administrator grants
it) and stands on every method of `net-hosts` and `net-files`, on the file
download and upload data planes and on the terminal socket. The Net tools app
declares `requiresFeature`, so the apps listing hides it from a person who does
not hold the feature; the administrator always passes. `net-tools.browse` is
retired and its grants are not carried over: an id the catalog no longer knows is
inert in a person's grants, and "browse" never meant "use". `net-reach` stays
administrator-only: it is the hub-to-node connector, called through `ctx.api`, and
a user tier on it would expose raw SSH with the secrets in the request.

**A record belongs to one person.** A host, a sign-in and a pin carry
`ownerUserId`. Every method is `caller: 'required'` and works on the caller's own
records only: a list is the caller's, a read or write of another person's id
answers exactly as if the id did not exist, a host cannot name another person's
sign-in (`identity-not-found`), and a trust confirmation by a different person
than the one shown the key is `not-presented`. The administrator sees their own
records only; nothing is shared. `browsable` and every sharing flag are removed,
and `listBrowsable` lists the caller's own hosts.

**The data planes know who asked.** The hub's gate writes the verified user id and
admin flag as `x-dominevo-user-id` and `x-dominevo-user-admin` (HTTP and the
WebSocket upgrade), drops any such header the client sent, and a plane with no
caller refuses `no-caller` before it reads a record or a secret.

**The terminal checks the owner first and is bounded per person.** The owner
check (`unknown-host`) runs before any pin, sign-in or keychain read. A non-admin
holds at most two open shells (`too-many-terminals-for-user`); an administrator is
bounded only by the hub total (`too-many-terminals`). The refusals are named:
`no-caller`, `bad-request`, `unknown-host`, `too-many-terminals-for-user`,
`too-many-terminals`, plus D1156's own.

**Port probing is removed.** `net-reach.probePorts` and `net-hosts.checkOffers`
let any caller map the network from a node. The connection test measures reach
with the SSH key scan it already needs.

**Records created before ownership belong to the administrator.** At start, rows
with no owner are claimed by the break-glass administrator, else the
earliest-created enabled administrator (ties by id), once and with one log line of
counts. Until then they are invisible to everyone (fail closed), and with no
administrator they stay hidden and the claim is retried at the next start. The
cells are read with a tolerant schema: the durable state falls back to empty on a
parse error, so a strict schema over legacy rows would wipe them on the next write.

## Consequences

- A person's hosts, sign-ins and pins are private: there is no "share this host".
  Two people who need the same box each add it. The cost is duplicated entries;
  the gain is that no credential is ever visible to someone it was not typed by.
- Granting `net-tools.use` lets a person start shells and move files on any host
  they add, from the hub or any node. That is the point of the feature, and it is
  why it is off by default.
- Grants of the retired `net-tools.browse` are not migrated. A person who browsed
  before must be granted `net-tools.use` again, and then sees an empty list: the
  hosts they browsed were the administrator's.
- A new node-side or cap method on these caps must be `caller: 'required'` and
  take the owner from `caller`, never from its input.

## Enforcement

Specs: `ownership.spec.ts` (isolation of hosts, sign-ins and pins, including for
the administrator; another person's sign-in refused; the migration owner and its
idempotence), `terminal.spec.ts` (each named refusal, the per-person cap, the
administrator exemption), `files-data-plane.spec.ts` (`no-caller`, owner scoping).
The generated method-access map shows every `netHosts.*` and `netFiles.*` method
as `feature: net-tools.use`, and `scripts/method-role-baseline.json` pins it.
