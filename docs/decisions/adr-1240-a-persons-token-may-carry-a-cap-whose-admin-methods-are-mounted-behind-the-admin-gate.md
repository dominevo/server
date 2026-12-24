---
id: D1240
title: A person's token may carry a cap whose admin methods are all mounted behind the admin gate, and stored device credentials follow the rule at boot
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - server/backend/src/auth/capability-scope-reach.ts
  - server/backend/src/auth/device-credential-rescope.ts
  - server/backend/src/auth/device-credential.ts
  - scripts/generate-method-access-map.ts
  - scripts/generate-cap-routers.ts
---

## Context

A person hands a capability scope to a token only when every method the scope reaches is already
theirs (planning#1042). One admin method refused the whole capability. When two admin methods
joined `device-tiles`, every person's phone and Watch credential silently lost the capability and
the Watch showed no camera (planning#1544). Nothing failed: the specs built the watch's scopes by
hand instead of through the mint.

The first repair considered was to skip any method whose role is `admin`. It is wrong. A system
method that declares no role reads `admin` in the map while its route is mounted `protected`, and
there a token that holds the capability passes: the only thing that kept it out was the refusal at
the mint. Hundreds of methods are in that state.

## Decision

`METHOD_ACCESS_MAP` carries `adminGate`: is the route mounted on `adminProcedure`? Codegen writes
it with `procedureAuthKey(resolveMethodAuth(...))`, the call both router builders make to pick the
procedure. `capabilityScopeReachableUnderGrants` skips an admin method only when `adminGate` is
true. An admin method without the gate, or a row that does not say, refuses the capability, as
does a device method. At least one method must be left to carry. The closed list
`PERSON_MINTABLE_CAPABILITIES` stays the first condition.

After boot, `rescopeDeviceCredentials` rewrites the scopes of each live phone or watch credential
to what `deviceCredentialScopes(owner, surface)` mints now, wider or narrower. It changes nothing
else of the row and skips dead rows and rows whose owner is missing, disabled or not fully
readable. A read that failed writes nothing. A phone row of a person waits until the feature
policy has read its catalog and its overrides, because a feature that is not known yet reads as
not held. A feature missing from that catalog (its owner is not running) counts as not known, so
the whole phone row waits. The pass runs again when the token store is bound or an addon starts,
until one completes; the phone's next registration mints the right scopes in any case.

## Consequences

- An admin method may join a cap a person's token carries, provided it is declared
  `auth: 'admin'`. Declared `protected`, it drops the cap from every person's token; a spec names it.
- A token's capability row can now name a cap with methods the token cannot call. The route's gate
  refuses them, for an administrator's narrowed token too.
- A change of the grants lists reaches paired devices at the next hub start. It no longer waits
  for the rotation at half life.

## Enforcement

- `admin-gate-mount.spec.ts` compares `adminGate` with the mount of every method, in the routers
  the hub builds and in the generated router file.
- `device-credential-person.spec.ts` walks both grants lists for a plain person through the real
  mint and verifier.
- `device-credential-rescope.spec.ts` covers the boot pass.
