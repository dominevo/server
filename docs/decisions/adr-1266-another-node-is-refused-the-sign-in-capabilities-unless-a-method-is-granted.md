---
id: D1266
title: Another node is refused the sign-in capabilities unless a method is granted to it
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - server/backend/src/core/moleculer/agent-sign-in-grant.ts
  - server/backend/src/core/moleculer/hub-addon-service.ts
---

## Context

A paired agent holds a valid mesh certificate, and the mesh gate lets a certified node call every
published action. A call from an agent carries no user, so no router tier protects it: one
compromised agent could create an administrator, plant a passkey for any user or sign an SSO bridge
token. It had two ways in: `$hub-cap-fwd`, and the service each addon in the hub process publishes
(`local-auth.user-management.createUser`), which never passes the forward's `refuseCall`.

The first fix refused the methods the capability marks `internal`. That is a deny list: `createUser`
and `resetPassword` are not internal, so they stayed open, and so would every method added later.

## Decision

For `user-management`, `user-passkeys`, `sso-bridge`, `auth-provider`, `device-credentials` and
`live-view-link`, another node is refused every method that `AGENT_SIGN_IN_GRANT` does not name. A
method is granted only when an addon that can run on an agent calls it, and the entry names that
addon. Both ways in ask the same function, `remoteForwardRefusal`.

Granted today: `user-management.listUsers` (net-tools, pipeline-analytics) and `live-view-link.mint`
(pipeline-analytics).

## Consequences

An addon that moves from the hub to `any-node` loses the calls that are not granted, and must be
added to the grant. The hub's own runners and in-process addons are not limited. The refusal is
`CORE_CAP_REMOTE_FORBIDDEN` with `data.reason` `sign-in-capability-is-hub-only`, and one hub warning
per node and method.

It does not cover the generic doors an agent needs, `records` and `settings-store`, where some
sign-in data is stored. The owner of a record is the caller stamp, and the hub believes a stamp when
the addon is in the list the node itself registered.

Older routes to the same data remained when this was decided: that stamp, a node providing a sign-in
capability itself, and the settings store naming the tables of the engine. D1267 closes them. What
stays open is the forward itself, `$hub-cap-fwd`, which still carries every other capability.

## Enforcement

`server/backend/src/__tests__/agent-sign-in-grant.spec.ts` calls every method of the six capabilities
from an agent over both ways, and fails when a new method is neither granted nor listed as refused.
