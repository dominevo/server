---
id: D1247
title: One read of auth is bridged to the hub's own runners by path, and the namespace stays closed
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - server/backend/src/api/trpc/core-cap-bridge.ts
  - packages/system/src/kernel/transport/hub-cap-forward.ts
  - packages/system/src/kernel/transport/parent-unowned-call.ts
---

## Context

`auth` is kept off the `$core-caps` bridge so that no addon can mint a credential over the mesh.
Then `auth.usersWhoSeeDevice` became the way an addon asks which users may see a camera. From a
forked runner that call had no route: the hub retried for a provider that never registers and
answered "no provider registered for cap auth" (planning#1499). Review reads failed and the
notification centre, which fails closed, told administrators only. Every consumer's spec injected
a fake for the read, so nothing was red.

Adding `auth` to `CORE_NAMESPACES` would have fixed the read and opened login and token minting.

## Decision

`BRIDGED_CORE_PATHS` names single procedures bridged out of a namespace that is not bridged. It
holds `auth.usersWhoSeeDevice` and nothing else. A path enters it only if it is a read that is safe
in the hands of any addon, because the mesh caller is an administrator and the procedure's own tier
protects nothing.

- Any other procedure of such a namespace is refused at once with a message that names it. There is
  no retry and no discovery wait, because no provider will ever register.
- Another node may not call these paths: not on `$core-caps`, where they are absent from
  `REMOTE_PRIVILEGE_ALLOWLIST`, and not through `$hub-cap-fwd`. The forward is refused at its entry
  (`refuseCall`), because past it the call carries the hub as its origin.
- The bridge's tRPC context carries the device facts (`deviceScopeLookup`) an HTTP request gets.
  Without them the read answers, and judges accessories, area grants and owned devices wrongly.

## Consequences

- A new `auth` procedure is unreachable from an addon until its path is added here.
- An addon that runs on an agent cannot ask this question. `pipeline-analytics` is declared
  `any-node`, but a copy that is only placed on an agent is inert, and the review and content
  routes are always answered by the hub's copy. The refusal is felt only when
  `postProcessingNodeId` names an agent: the rules then run there, and a non-admin in a rule's
  `targetUsers` is not notified about a camera nobody owns. Administrators, and the owners and
  grantees of an owned device, still are.
- A spec that fakes a hub read proves the consumer, not the route.

## Enforcement

`auth-read-bridge.spec.ts` drives a real runner client, socket, hub handler, bridge and auth router.
It derives the refused procedures from the router, so a new one is covered, and it calls the read
from a second node both ways.
