---
id: D812
title: Every session token belongs to a server-side login session, checked on every verify; access tokens are short and refreshed
status: accepted
date: 2026-10-09
supersedes:
applies-to:
  - packages/system/src/auth/login-session-manager.ts
  - packages/system/src/builtins/local-auth/local-auth.addon.ts
  - server/backend/src/core/auth/auth.service.ts
  - server/backend/src/auth/hub-sessions.ts
  - server/backend/src/auth/session-mint.ts
  - server/backend/src/auth/session-lifetimes.ts
  - server/backend/src/api/core/auth-sessions.procedures.ts
  - server/backend/src/api/core/auth.router.ts
  - server/backend/src/api/trpc/trpc.context.ts
  - server/backend/src/api/trpc/trpc.middleware.ts
  - server/backend/src/core/auth/handoff-code.service.ts
  - packages/sdk/src/session-keeper.ts
  - packages/addon-admin-ui/src/lib/admin-session.ts
---

## Context

A session was a self-contained 30-day JWT. Nothing on the hub knew it existed:
`auth.logout` did nothing server-side, a password change left every other
device signed in, a deleted user's sessions and `cst_` tokens lived on (the
tokens until the next restart). The only way to end a session was to rotate
the signing key — which ended all of them. Reachable from the internet through
the tunnel, that was the plan's second-highest risk.

## Decision

Every login opens a row in `local-auth`'s `login_sessions` table and the token
carries its id (`sid`). `AuthService.verifyToken` asks that row on EVERY verify
of a session-grade token, so a revocation applies at once on every surface
(tRPC, addon routes, the session cookie, OAuth authorize, uploads, health); an
open WebSocket re-checks it on every call.

- A refreshing client (`refreshable: true` at login) gets an access token of
  `auth.accessTokenExpiry` (default 2 h) and an opaque `csr_` refresh token,
  stored hashed. `auth.refreshSession` rotates it and slides the session's
  expiry to `auth.tokenExpiry` (default 30 days, "Session lifetime"). A
  rotated-out refresh token presented after a 30 s grace revokes the session.
- `logout` revokes the session (`everywhere` — all of the user's). A password
  change ends the user's other sessions; an admin password reset, all of them;
  deleting a user ends its sessions, scoped tokens, OAuth links, admin tokens,
  TOTP row and sign-in links in the same call. A `cst_` token whose owner is
  gone is refused.
- A token minted before sessions existed (no `sid`) is accepted until the
  user's cutoff: any revoke-all moves it.
- For one release, a login WITHOUT `refreshable` gets one access token for the
  whole session (still `sid`-bound), and the installed viewer's renewal
  (`createHandoffCode` + `redeemHandoffCode`, purpose `renew` by default)
  continues the same session. `purpose: 'new-session'` (native sign-in, browser
  handoff) opens a separate one.

## Amendment 2026-12-25: a retry key for a renewal whose answer was lost (planning#1317)

A phone can end the app between the hub's answer to a renewal and the moment
the app stores it. The hub had rotated, so the next start presented the
replaced token, after the 30 s, and the person was signed out. A second loss
inside the 30 s ended the same way, as `unknown`.

`auth.refreshSession` takes an optional `retryKey`: 32 random bytes, base64url,
43 characters. The app stores it BEFORE it asks, and sends the same one again
when it has no answer.

- The first request with a token and a key rotates. Every repeat of the same
  pair gets the SAME new token and changes nothing (no rotation, no new expiry,
  no new 30 s), with no limit in time, until the new token has renewed once.
  Two requests at once, or an aborted one that arrives after its retry, get that
  one token too.
- The new token is not stored. It is `csr_` + HMAC-SHA256, keyed with the retry
  key, over a random salt of that rotation, the session id and the replaced
  token. The row keeps the salt and the SHA-256 of the key beside
  `previousRefreshHash`: whoever reads the row has neither the key nor the
  replaced token, and cannot compute the new one.
- A replaced token with another key, or with none, is judged as before: rotated
  within 30 s of the rotation, the session revoked after. Such a rotation
  remembers no key. A renewal made without a key is not rescued by a key sent
  later.
- Once the new token has renewed, the first one is two rotations old and names
  no session: `unknown`, which ends nothing.
- A repeat passes the same checks as a first request: revoked, expired, the
  device credential, a disabled user, the rate limit.
- With a key, a token is handed out only once its row is written. A write that
  fails is an error to try again, not a refusal; the repeat writes the row
  again first. Without a key a failed write is still only logged.

Rejected: accepting the replaced token until the new one is used. A stolen
replaced token would stay good for as long. Rejected too: a fresh token at every
repeat. An aborted request that arrives after its retry would replace the token
the retry had just been given.

What this leaves: someone who holds BOTH the replaced token and its key, in the
time before the new token is used, gets the new token as the app would. A thief
who only repeats the pair and never uses the new token raises no alarm: the
owner's next renewal just makes the replaced token `unknown`. The theft is
detected, and the session revoked, only when the new token is itself presented a
second time, without the key of its own renewal, more than 30 s after it was
rotated out. Every repeat is logged (session, user, time since the renewal), so
a repeat long after its renewal can be found.

## Consequences

- A signing-key rotation no longer ends refreshing sessions: their refresh
  tokens are opaque and mint new access tokens under the new key. Ending
  sessions is now revocation (logout everywhere, an admin's revoke).
- `local-auth` must be up for any session to verify (fail closed).
- Next release: drop the legacy branch (refuse logins without `refreshable`
  and `sid`-less tokens, make `renew` handoffs opt-in).

## Enforcement

`login-session-manager.spec.ts` (rotation, theft, grace, restart),
`login-session-retry-key.spec.ts` (the retry key, over the real records engine),
`credential-lifecycle.spec.ts` (delete, reset, change, orphan `cst_`),
`hub-sessions.spec.ts`, `auth-router-sessions.spec.ts` (refresh, logout,
everywhere, password change, legacy renewal, open WebSocket),
`session-lifetimes.spec.ts`, `session-keeper.spec.ts`, `admin-session.spec.ts`,
`scripts/check-session-jwt-single-mint.ts`.
