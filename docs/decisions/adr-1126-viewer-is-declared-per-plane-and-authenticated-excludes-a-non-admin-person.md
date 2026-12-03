---
id: D1126
title: A viewer tier is declared per addon plane and action, and `authenticated` / `protected` no longer admit a non-admin person
status: accepted
date: 2026-12-03
supersedes:
applies-to:
  - server/backend/src/api/trpc/principal-authorization.ts
  - server/backend/src/auth/addon-route-auth.ts
  - packages/types/src/interfaces/addon-routes.ts
  - packages/types/src/capabilities/custom-actions.ts
---

## Context

Every non-admin person session carried addon-route access, and a custom action
marked `protected` passed for any signed-in principal (planning#857). A viewer
account could open any addon page or call any `protected` action. Until
assignable apps exist, a person must reach only what the viewer app uses.

## Decision

`RouteAccess` and custom-action `auth` gain `viewer`: it admits any person
session. `authenticated` and `protected` now mean an admin or a non-person
principal (token, agent, addon). `personSession` is a required field of the
named input of `authorizeAddonRoute` / `authorizeCustomAction`, never defaulted.
Each addon declares `viewer` on the planes and actions a client uses.

An allowlist file in the hub was tried first and rejected: it named routes
from outside their owner, and it could not see URLs a capability output stamps
(`/addon/export-hap/...` clip links), so one plane was missed. A declaration
sits next to the handler and a guard spec pins the client planes.

## Consequences

A new plane a client fetches must say `viewer`, else it is a 403 for every
viewer; the guard fails on a stray `authenticated`. Admins, tokens, agents and
public signed routes (notification buttons, D47) are unchanged.
