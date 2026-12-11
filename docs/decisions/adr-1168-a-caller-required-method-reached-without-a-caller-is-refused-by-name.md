---
id: D1168
title: A caller-required method reached without a caller is refused by name before any transport; systemCaller marks the ones that serve the system
status: accepted
date: 2026-12-11
supersedes:
applies-to:
  - packages/system/src/kernel/moleculer/caller-required-link.ts
  - server/backend/src/core/addon/hub-addon-api.ts
  - scripts/generate-collection-array-methods.ts
---

## Context

A method declared `caller: 'required'` reads `input.caller`, which only the hub tRPC router
fills in, from the authenticated session. An addon's `ctx.api` call holds no session, so the
input arrived without one and the provider crashed on `caller.userId`
(`Cannot read properties of undefined (reading 'userId')` from a forked scraper calling
`mediaLibrary.getItem`). A blanket refusal was tried first in design and would have broken
providers that serve a missing caller as the system's own (`actions.run` from an automation,
a remote terminal session, a composition update): the declaration alone does not say which.

## Decision

Every addon-originated cap call starts in the addon's own link chain, so one link, first in
every chain (forked, broker, in-process hub addon and the hub's anonymous client), refuses a
`caller: 'required'` call that carries no well-formed `{ userId, isAdmin }` with a typed
`CallerRequiredError` naming the method and the addon, and logs it tagged with the addon id.
No identity is invented for the addon. A method whose provider tolerates an absent caller
declares `systemCaller: true` on the cap and is left out of the generated
`CALLER_REQUIRED_METHODS` table; that flag is a fact about the provider, set after reading it.

## Consequences

A new `caller: 'required'` method is refused for addons by default; a provider that is to
serve addons must read the caller defensively and say `systemCaller: true`. The hub tRPC path
is unchanged. A `caller` an addon supplies itself is not distrusted here (shape only).

## Enforcement

`caller-required-link.spec.ts` and `hub-addon-api-caller-required.spec.ts`; the table is
generated, so `npm run codegen:check` catches a drift. The classification of each provider is
review only.
