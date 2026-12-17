---
id: D1127
title: One authorize(principal, target) is the only door, and the mesh gate asks it with a node principal
status: accepted
date: 2026-12-03
supersedes:
applies-to:
  - packages/system/src/auth/authorize.ts
  - packages/system/src/kernel/moleculer/mesh-identity.ts
  - scripts/check-auth-single-verifier.ts
---

## Context

D1118 made one verifier and one matcher the rule, but "the matcher" was five
exported functions in `server/backend` (`authorizeProcedure`,
`authorizeAddonRoute`, `authorizeHubAdminRoute`, `authorizeCustomAction`,
`passesAdminTier`), each taking `scopes` plus a flag the caller computed
(`personSession`). Call sites re-derived the admin test themselves
(`scopesGrantAdmin`, `principal.isAdmin`), and the upload route did, so a
decision had as many spellings as callers. The mesh sat outside all of it: the
gate kept its own forbidden-action list in `mesh-identity.ts`, and the Moleculer
middleware lives in `packages/system`, which cannot import the backend.
planning#857 needs grants to land in one place, so the door had to exist first.

## Decision

`authorize(principal, target)` in `packages/system/src/auth/authorize.ts` is the
only function that turns a verified principal into a verdict. Targets:
`procedure`, `admin-tier`, `hub-route`, `upload-route`, `addon-route`,
`custom-action` and `mesh-action`. `upload-route` admits on the principal's own
`isAdmin`, as the upload gate always did (an OAuth integration principal holds
`'*'` yet is not an admin). The scope matchers it needs (`scope-access`, `share-view-access`,
`core-route-tiers`, the share headers) moved beside it. Order: a node
principal is decided on `mesh-action` only; a share-view grant restricts; `'*'`
passes; the grants decide. Every call site (tRPC middleware, addon routes,
hub-admin routes, uploads, the custom-action dispatcher, the API catalog) asks
it. `personSession` is computed inside it from `interactive && !isAdmin`.

The mesh gate builds a `node:<id>` principal from the transport's
`verifiedPeer` answer and asks `authorize` for a `mesh-action`; the
forbidden-action lists moved into `authorize.ts`. The certificate check stays
in the transport (D857), and the agent gate still admits only the certified hub.
Wire behaviour is unchanged. Behaviour of every other door is byte-identical,
including D1126 (a viewer reaches only `viewer`-tier addon routes and no
`protected` custom action).

A node principal is a separate type, not a new `CredentialScope`: scopes are
persisted on tokens and sessions, and a node never is one.

## Consequences

`authorize` is pure and synchronous; the device-ancestry lookup is injected on
the `procedure` target. Adding a grant model (planning#857 P2) changes this file
and its table spec only. The old matcher names no longer exist; the admin-scope
test is the `admin-scope` target (`authorize(scopeSetSubject(scopes), { kind:
'admin-scope' })`), asked by the verifier's `isAdmin` derivation and by the
token mint and escalation checks; no function that answers it is exported, and
the guard refuses every other matcher name, `scopesGrantAdmin` and
`isAdminScopeSet` outside that file.

## Enforcement

`scripts/check-auth-single-verifier.ts` refuses the old matcher names and
`scopesGrantAdmin` / `isAdminScopeSet` outside `authorize.ts`, in the backend
and every workspace package. `authorize.spec.ts` is the table of every target by admin,
viewer, token, share and node principal, and `mesh-access.integration.heavy.spec.ts`
proves the gate over real brokers.
