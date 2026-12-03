---
id: D1118
title: Every authenticated call uses the ONE verifier and the ONE matcher, and a core route with no pinned tier is refused
status: accepted
date: 2026-12-01
supersedes:
applies-to:
  - server/backend/src/auth/credential-verifier.ts
  - packages/system/src/auth/authorize.ts
  - packages/system/src/auth/core-route-tiers.ts
---

## Context

D892 made `createCredentialVerifier` and `authorize.ts` the only
place a bearer becomes a principal and a principal becomes a verdict. Seven
doors still bypassed them: the backup download and the log export verified the
JWT and read its `isAdmin` claim (a minted admin token was refused, an admin
demoted after login stayed admin until the 2 h token expired); the health,
cookie, embed and consent surfaces asked "is this a session-grade JWT" with a
second parse; `live.onDeviceEvent` read the legacy `allowedDevices`; the
custom-action tier and the API catalog compared roles by hand. Hand-written
core routes (no cap entry) passed on authentication alone, so a new route was
open to any signed-in person until someone remembered to label it.

## Decision

Every HTTP and tRPC door asks the verifier for a `Principal` and the matcher for
the verdict. "A person is signed in" (cookie, consent, health) is
`Principal.interactive`, the credential's provenance, not a JWT re-parse. A
session JWT's `isAdmin` is a login-time snapshot: the verifier re-reads the user
directory, so a demotion applies at the next request. A core route's tier is
pinned by path in `CORE_ROUTE_TIERS` (`authenticated` | `admin`); a dotted path
that is neither a cap method nor in the table is refused. A path with no dot is
a router exercised on its own in a spec and is never a hub route.

## Consequences

A new core route must be added to the table (a spec lists the real router and
fails otherwise). Surfaces that used to accept any session-grade JWT now accept
exactly the principals marked interactive; a minted token is refused there, as
before.

A minted admin token (`*`, non-interactive) now reaches the backup download, the
log export and admin custom actions; the old `isAdmin` claim check refused it.
That is intended: a new capability for those doors, decided by the credential's
scopes like every other route. `live.onDeviceEvent` now admits a viewer whose
row grants the camera (it used to read the legacy `allowedDevices`). A directory
that cannot be read keeps the signed admin claim (fail-open, to avoid locking
admins out); a subject the directory no longer lists is demoted.

## Enforcement

`scripts/check-auth-single-verifier.ts` (no `verifyToken(` / JWT verify / JWT
claim `.isAdmin` outside an allowlist), `core-route-tiers.spec.ts` (every real
route pinned or public, no stale entry, no dotless procedure), and the
discriminating specs for each door.

## Amended by D1127

The matcher is one function, `authorize(principal, target)`, in `packages/system`
(`authorize.ts` no longer exists); the mesh gate asks it too.
