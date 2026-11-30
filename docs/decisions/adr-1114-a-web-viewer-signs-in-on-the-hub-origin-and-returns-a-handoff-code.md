---
id: D1114
title: A web viewer on a foreign origin signs in on the hub origin and gets a handoff code back
status: accepted
date: 2026-11-30
supersedes:
applies-to:
  - packages/types/src/auth/app-callback.ts
  - packages/types/src/auth/app-flow.ts
  - server/backend/src/auth/app-signin-routes.ts
  - server/backend/src/auth/app-signin-page.ts
  - server/backend/src/auth/second-factors-owed.ts
---

## Context

The hosted viewer (`https://viewer.dominevo.app`, or a localhost dev build) is
not on the hub's origin, and a passkey's relying party is the hub domain, so the
viewer cannot run WebAuthn itself. D858 solved this for the native app with
hub-served pages and a one-shot handoff code returned on a custom scheme, but
its `redirect` was only `dominevo://auth-callback`, and the only hub-served
sign-in was OIDC or passkey-first: a password followed by a passkey second
factor could not complete on a client that is not the admin UI.

## Decision

The D858 app flow also accepts `https://<origin>/auth/callback` as `redirect`,
where `<origin>` is exactly one of the hub's viewer CORS origins (D707). No
wildcard, no other path, no query; anything else is refused with a page that
says why. The hub serves one standalone sign-in page at `/auth/app/signin`
(password, TOTP or passkey second factor through the same `factorsOwedHere`
decision as `auth.login`, passkey-first, and OIDC). It mints the same
PKCE/state-bound, single-use handoff code and navigates to
`<redirect>?code=&state=`; a failure returns `error=<code>`. The viewer redeems
the code at `auth.redeemHandoffCode` with `refreshable: true` and gets an
access token plus a refresh token, over CORS. The page serves the native
scheme too, so a native app that owes a passkey second factor uses it.
Only `purpose=new-session` is served; a step-up needs a device proof and stays
native-only. A token never travels in a URL.

## Consequences

An operator who runs a viewer on another origin adds it to the CORS origins and
nothing else. The web redirect list is the CORS list: a new viewer origin is
one setting. An `http://` origin in that list receives the code in cleartext, so list one only for local development. OIDC for a web redirect needs the OIDC addon to know the hub's
viewer origins (a follow-up: it validates the start request without the CORS
list), so today the OIDC button works for the native scheme and the hub's own
validation re-checks the redirect at finish.

## Enforcement

`packages/types/src/auth/__tests__/app-web-callback.spec.ts` (allow-list) and
`server/backend/src/auth/__tests__/app-signin-routes.spec.ts` (password,
second factor, native redirect, refusals, code binding).
