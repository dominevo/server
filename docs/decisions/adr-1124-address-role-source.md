---
id: D1124
title: An addon declares its own connection kind through address-role-source, not through a framework enum or a URL setting
status: accepted
date: 2026-12-02
supersedes:
applies-to:
  - packages/types/src/capabilities/address-role-source.cap.ts
  - packages/types/src/capabilities/declared-address-roles.ts
  - packages/system/src/builtins/local-network/local-network.addon.ts
  - packages/addon-media-library/src/address-roles.ts
---

## Context

Media playback streams large files, and the address the apps should use for it is not
always the one they are connected to (a LAN address at home, a mesh address away). The
operator needs to choose it on the Network page next to the other roles. The fixed
`HUB_ADDRESS_ROLES` (`appConnections`, `notificationTaps`, `internal`, `publicEndpoint`,
D734) are a static list: every new kind of connection would need an enum member, a
framework release and an edit in every consumer.

## Decision

A connection kind belongs to the addon that uses it. It registers a provider of the
`address-role-source` collection cap (modelled on `retention-source`, D1084) and lists
`AddressRoleDecl`s; the hub fans the collection out. `local-network` alone stores the
flags (`declared: role id to addresses`), validates them against the same palette and
rules as the fixed roles, and resolves them: flagged, else the declared default
(`follow: connection` = whatever the client is connected to, or a fixed role). A flag
whose declarer is gone is kept and listed `orphaned`; absence from the collection is
never a deletion (D49). The fixed enum is not changed.

Rejected: a URL setting inside media-library (not generic, not validated against the
palette, invisible on the Network page); extending the static enum (a hardcoded list,
a framework release per kind).

## Consequences

A new kind costs one declaration in the owning addon. A client needs the hub to be on a
version that answers `getRoleEndpoints`; before that it keeps using its own connection.
Declarations are read through `ctx.api` on every `getAddresses`; an unreadable
collection omits `declaredRoles` rather than orphaning anything.

## Enforcement

`declared-address-roles.spec.ts` (resolution, orphan, fallback, cardinality) and the
`local-network` `address-book.spec.ts` (old stores load, undeclared id refused).
