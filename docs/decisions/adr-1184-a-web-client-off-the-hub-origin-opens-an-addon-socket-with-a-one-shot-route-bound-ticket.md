---
id: D1184
title: A web client off the hub's origin opens an addon socket with a one-shot, route-bound ticket minted by an authenticated call
status: proposed
date: 2026-12-14
supersedes:
applies-to:
  - server/backend/src/auth/socket-ticket-store.ts
  - server/backend/src/api/data-plane/addon-ws-upgrade.ts
  - server/backend/src/api/core/auth-socket-ticket.procedures.ts
---

## Context

An addon data-plane WebSocket (D1133) is authenticated by the session cookie or
an `Authorization` header. A browser socket cannot send a header, and the cookie
only reaches the hub that served the page. The bundled desktop viewer
(`dominevo-viewer://app`) and any browser on another origin are therefore
refused, and the net-tools terminal answered "cross-origin" instead of opening.
The Origin check already admits the desktop viewer origin (D707); what was
missing is a credential such a page can present.

A bearer in the query string was rejected: it is long-lived, lands in logs and
proxies, and widens a stolen URL into a session. The agent UI unlock ticket is
the right shape but is agent-only and signed, not route-bound.

## Decision

An authenticated tRPC call, `auth.mintSocketTicket({ addonId, prefix })`, returns
a ticket for one addon `websocket: true` route. The call runs the route's own
`access` / feature check through `authorizeAddonBearer`, the function the
upgrade uses; a caller who would be refused on the route cannot mint. The ticket
is 32 random bytes (base64url), held in hub memory, bound to the caller's
principal, the addon id and the route prefix, valid for 30 seconds, and consumed
by its first redemption whether that succeeds or not. The upgrade redeems
`?ticket=` in place of the bearer, then runs the same gate and writes the same
principal headers. `ticket` is stripped from the URL forwarded to the addon. An
unknown, expired, used or wrong-route ticket is a 401, logged by reason and
never by value. A header or cookie bearer works as before. It is generic for any
addon socket route.

## Consequences

The store is bounded (1000 entries, expired ones evicted at mint, no timers) and
is lost on a hub restart: a client mints again on each connect. A ticket
authenticates one upgrade only; the open socket is not re-authenticated. The
ticket travels in the query of a TLS socket URL, which is why it is short and
single-use. A client that cannot mint falls back to its `cross-origin` error.

- The principal is a snapshot taken at mint: revoking a session or token inside
  the 30-second window does not stop a ticket already minted.
- The ticket travels in the URL query, so a reverse proxy in front of the hub
  may log it. It is one-shot and lives 30 seconds, which bounds what a log leak
  is worth.
- `ticket` is now a reserved query name on every addon `websocket: true` route:
  the hub strips that one pair, byte-exact, before forwarding.
- One principal holds at most 16 live tickets; past that its own oldest is
  dropped, so one caller cannot evict another user's.

## Enforcement

`socket-ticket-store.spec.ts`, `addon-ws-upgrade.spec.ts` and
`auth-socket-ticket-procedures.spec.ts` (one-shot, expiry, route binding, strip,
feature gate on mint). `auth.mintSocketTicket` is pinned in `CORE_ROUTE_TIERS`.
