---
id: D1141
title: A fresh hub has no admin until the first administrator is created on the public setup screen
status: accepted
date: 2026-12-08
supersedes:
applies-to:
  - packages/system/src/auth/user-manager.ts
  - packages/system/src/builtins/local-auth/admin-account-boot.ts
  - server/backend/src/api/core/auth.router.ts
---

## Context

A fresh hub seeded `admin` / `changeme` on its first boot (D728, D797) and forced a
password change at the first sign-in. A person installing the hub could not know the
credentials unless they read the install page, and the fixed pair was a standing
default on every new hub until someone changed it. The fresh-install test on the dev hub
showed the first thing a new user meets is a login for an account they never created.

## Decision

This record supersedes the SEED part of D728 and D797 (the rule that a seed never
overwrites, and that no credential travels through the environment, stand). Nothing
seeds an admin. While NO administrator exists, the hub exposes two public procedures:

- `auth.onboardingStatus` answers `{ needsAdmin }`;
- `auth.createFirstAdmin({ username, password, refreshable? })` creates an active
  administrator with a password who is also the break-glass holder, and answers a signed-in
  session exactly like `auth.login`.

`createFirstAdmin` works ONLY while no administrator exists, and the check and the write
are one step (calls are serialized in `UserManager`): of two concurrent calls one creates
the user, the other is refused with `auth.onboarding-closed`. It is rate-limited as the
credential tier, validates the name as user creation does, and logs the creation (user id
and name, never the password) and every refusal with its reason. The page is open and
carries no setup code: with no administrator the public address is not configured yet,
so the hub is reachable from the local network only.

A hub seeded earlier keeps its `admin` / `changeme` account and the forced first-sign-in
change; with any administrator `needsAdmin` is false and `createFirstAdmin` refuses. The
break-glass startup promotion and the one-shot `RESET_ADMIN_PASSWORD` trigger stay.

## Consequences

- The window between first boot and the first `createFirstAdmin` is an open door to
  whoever reaches the hub first; it is accepted because the hub is local-network-only
  until an administrator configures the public endpoint, and the creator is told at once.
- A hub that never reaches the screen has no user: scripts that logged in as
  `admin` / `changeme` call `createFirstAdmin` first (`e2e/fixtures/api-client.ts`).
- The install pages, the MCP first steps and the CLI setup text name the setup screen,
  not a default account.

## Enforcement

`user-manager-first-admin.spec.ts` (fresh hub seeds nothing; one winner among concurrent
calls; refusal once an admin exists; a legacy seeded hub is unchanged) and
`auth-first-admin.spec.ts` (the procedures: status, session, typed refusal, log without
the password).
