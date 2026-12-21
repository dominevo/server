---
id: D1165
title: A live view reaches a phone through a one-shot exchange grant, never a standing viewer token
status: superseded
date: 2026-12-11
supersedes:
superseded-by: D1186
applies-to:
  - packages/addon-post-analysis/src/notification-center/**
  - server/backend/src/auth/live-view-link.ts
  - packages/types/src/capabilities/live-view-link.cap.ts
---

> **Superseded by [D1186](adr-1186-a-phones-native-extensions-use-one-device-bound-token.md) (planning#1438, #1439).** The one-shot exchange, the `shareToken` returned by `POST`, and the `controls-view` share kind are gone: the phone's device credential reads `GET live/<ref>` and `GET controls/<ref>` directly, and the live view token is stateless. Two accepted facts: revoking the device credential does not cut a live token already issued (at most 600 s), and the live token carries no `control` (controls go through `GET controls/<ref>` and `cameraControls.run` with the device credential). The Context below is kept as the record of what was tried.

## Context

A notification can offer "watch live". Putting a viewer token in the push payload
would leave a ten-minute credential in the push provider, the lock screen and the
outbox history, and it would already be stale when a late-drained row is sent.

## Decision

The push carries only a signed, one-shot grant URL (`LIVE_GRANT:<url>`, https).
The phone POSTs `<publicEndpoint>/addon/pipeline-analytics/nc-action/<grantId>?exp&sig`
and receives `{embedUrl, shareToken, expiresAt}`. The grant id carries the `live-`
prefix inside the signature so the plane can answer JSON for an unknown, spent or
expired live grant. Order: signature, method (GET never claims), peek,
preconditions (camera, public base), claim, mint. A failure after the claim keeps
the grant spent. The token is minted by the internal system cap `live-view-link`
(`$hub`, admin tier): a `share-view` token whose grid-view grant names ONE device,
no talk, 600 s, creator `live-view`. The grant is minted at SEND, per target, so a
late row gets a fresh `exp`; a reason is recorded when none was attached
(`liveOmitted`). The exchange is reusable for the later NC "Live" media.

## Consequences

Known gap: nothing enforces one live session per token or a hard session length;
the bound is one exchange per grant plus the 10-minute token. Expired tokens are
now reaped daily (`startDailyReap`), not only at boot. "no-access" means the
recipient is unknown or disabled; camera visibility is enforced when the verifier
cuts the token to the user's scope.

- `liveViewLink.mint` is reachable by an admin over tRPC and by any addon through `ctx.api`, without a grant. Its scope (one device, view only, no talk, 600 s) is fixed in code, so no caller can widen it; an admin could already mint a broader token through `auth.mintToken`, and addons are trusted code. Per-device visibility is enforced when the verifier cuts the token to the user's scope, not at mint.

## Enforcement

`action-plane-live.spec.ts`, `live-view-link.spec.ts`, `degrade-engine.spec.ts`,
`push-payload.spec.ts` (each verified RED with the fix removed).
