---
id: D1200
title: An outside sender posts to a group with a scoped token or the group's magic code, on one hub route
status: proposed
date: 2026-12-18
supersedes:
applies-to:
  - packages/system/src/builtins/core-notifier/**
  - packages/types/src/capabilities/notification-groups.cap.ts
  - packages/types/src/notification/group-posts.ts
  - server/backend/src/api/notify-route.ts
---

## Context

D1195 made a group the thing an outside sender posts to, but `post` stayed an administrator call
over tRPC: a script, a home-automation rule or a webhook had no credential it could hold that
reaches only that call. The bucket path it replaces had a token per bucket and nothing else.

## Decision

`POST /api/notify` is a flat hub route (no tRPC envelope; the body is `{ groupId | magicCode, title?,
body, priority?, clickUrl?, imageUrl? }`). Two credentials reach it:

- A bearer token, verified by the ONE `CredentialVerifier`, whose principal must `authorize` the
  procedure `notificationGroups.post` (scope `{ type: 'capability', target: 'notification-groups',
  access: ['create'] }`). An unscoped token is refused 403, an unknown one 401.
- A per-group magic code (`ngc_...`) in the body, for a sender that cannot hold a header. It is a
  keychain secret field of the record `notification-group-magic-codes` (row id = group id) beside a
  non-secret sha256, compared with `timingSafeEqual`. An administrator reveals it on demand,
  rotates it (the old code dies at once) or revokes it. A code reaches `post` only as the reserved
  caller `system:magic-code`, which the route alone builds, so a tRPC client cannot present one.

Both are charged to the existing public-plane failure limiter (60 refusals a minute per client,
then 429). Every refusal is logged with its reason and never with the token or the code. A post
records `via` (`session | token | magic-code`), derived from the caller (`system:magic-code`, a
token the route verified, otherwise a session); it is not an input.

`message.imageUrl` is https only; private, loopback and credentialed addresses are refused. It is
fetched once through `artifacts.importUrl`, owned per post, and attached. A refused image refuses
the whole post BEFORE any delivery and writes no history row.

## Consequences

The failure limiter is the existing one, charged when the response finishes (the guard peeks at the
start), so a parallel burst of wrong codes can slip past the peek: the 60-a-minute limit is soft
under concurrency. Codes are 256-bit random, so this is accepted. User ids are random UUIDs, so no
user can hold `system:magic-code`.


The code is revealable (not a one-way secret), so keychain access is the trust boundary. A
magic-code post is rate-limited per group, not per sender. Post images follow the 30-day history
but are not yet swept with it. The attachment url is a hub-relative signed-in path, so an external
notifier cannot fetch it; the app can.

## Enforcement

`notify-route.spec.ts` (scope, 401/403, the 61st failure is 429, no secret in logs or answers) and
`group-external-post.spec.ts` (rotate, revoke, reserved caller, image refusals leave no row).
`check-secret-fields-declared` covers the code field.
