---
title: Credential last use — when, from where and by what a credential was used
status: approved
approved: 2026-11-29
board: dominevo/planning#771
---

# Credential last use

## Why

On the authentication identities page an operator cannot tell when a login
session, an API token or a linked app was last used, from which address or by
which client. During the 2026-11-29 migration it was impossible to tell whether
a token was still in use before revoking it. The operator also wants this kept
as an audit trail per user, not only as a "last seen" cell.

## Today (traced 2026-11-29)

| Credential | Verified at | What is stamped | Gap |
| --- | --- | --- | --- |
| Login session | `createSessionTokenCheck` → `sessions.check(sid)` in memory (`server/backend/src/auth/hub-sessions.ts`) | nothing on use; rows written only on create/refresh/extend (`packages/system/src/auth/login-session-manager.ts`) | no last use, no IP, no count |
| Credential token | `lookupLive` (`server/backend/src/core/auth/credential-token.service.ts`) | `lastUsedAt`, throttled by `TOUCH_EVERY_MS` (60 s) | no IP, no client, no count |
| Admin token | `credential-verifier.ts` | an `admin-token-used` audit row on EVERY request | audit flood, no throttle |
| OAuth / linked app | `oauthVerifyAccessToken` (`packages/system/src/builtins/local-auth/oauth-grants.ts`) | `touch` only on refresh (`oauth-session-manager.ts`) | access-token use is never stamped |
| Device credential | certificate login (`device-credential-manager.ts`) | `lastUsedAt` + `lastUsedFrom` | already fine; the model to follow |

The audit log (`packages/system/src/auth/auth-audit-log.ts`) has `id, at,
action, userId, ip, detail` and a 90-day retention.

## Goals

- Every credential kind above carries `lastUsedAt` (real use, not refresh),
  `lastUsedFrom` (client IP), `lastUsedClient` (user agent / client name) and
  `useCount`.
- A durable per-credential usage history in the audit log, kept 90 days.
- The admin UI shows the four fields as columns and a per-credential history.

## Non-goals and anti-goals

- No database write on every request (the hot path stays in memory).
- No new table for history: the audit log is the history.
- Not a security alerting system (no notification on a new IP).
- Anti-goal: a "last used" that moves on token refresh or session extension —
  that is exactly the value that misled the operator.

## Approaches

1. **Write-through on every request** — exact, but one SQLite write per API
   call on the hub's settings database. Rejected: the hub is I/O bound (P3 SSD)
   and the admin-token audit flood already shows the cost.
2. **In-memory stamp, persisted on a bound** (chosen) — the verifier updates an
   in-memory record per credential (last at, IP, client, pending count); it is
   flushed to the credential's row at most every 60 s per credential and on
   shutdown. Loss bound: at most 60 s of use counts on a crash.
3. **Audit-only** — derive last use from audit rows. Rejected: listing a page of
   credentials would aggregate the audit table per row.

## Design (approved)

- **Stamp at verify.** Each verify path (session check, credential token
  lookup, admin token, OAuth access token) calls one shared usage recorder with
  `{ kind, credentialId, userId, ip, client }`. The recorder is in memory and
  synchronous; it never blocks or fails the request.
- **Persist on a bound.** Per credential: write `lastUsedAt`, `lastUsedFrom`,
  `lastUsedClient` and `useCount += pending` when 60 s have passed since the last
  persist, and on shutdown. Same throttle the credential token already uses
  (`TOUCH_EVERY_MS`); the existing per-kind touch becomes this one mechanism.
- **Columns.** Add the missing columns to `login_sessions`, the credential
  token table and the OAuth session table (migration per owner; no back compat).
  Expose them through the existing list methods (`auth-records.ts`,
  `user-management.cap.ts`), then codegen.
- **Audit `credential-used`.** One row per credential per 5-minute activity
  window (written when the window opens), plus one immediately when the IP or
  the client changes, with the request count of the closed window in `detail`
  (`{ kind, credentialId, client, requests }`). Retention stays 90 days.
  `admin-token-used` moves to this rule (no longer one row per request).
- **UI.** The authentication identities page shows Last used / From / Client /
  Uses for each credential, and a per-credential history from the audit log
  (filtered by `credentialId`).
- **Failure.** A failed persist is logged with the credential kind and id and
  retried on the next window; a lost window never fails authentication (D8/D11:
  telemetry). A credential never used shows "never", not `0` or an empty date
  (D393: unknown is not zero).

## Left to the builder

- Exact column names per table and the migration mechanics of each owner.
- How `client` is derived (user agent, or the viewer's declared client name
  when present) — keep it short and bounded in length.
- Where the recorder lives so both `server/backend` and `packages/system`
  verifiers reach it without a cross-addon import.
