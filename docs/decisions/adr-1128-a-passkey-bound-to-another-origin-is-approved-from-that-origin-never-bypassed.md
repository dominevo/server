---
id: D1128
title: A passkey bound to another origin is approved from that origin, never bypassed
status: accepted
date: 2026-12-03
supersedes:
applies-to:
  - server/backend/src/auth/signin-approvals.ts
  - server/backend/src/auth/signin-approval-routes.ts
  - server/backend/src/api/core/auth-signin-approval.procedures.ts
---

## Context

A passkey registered on the public domain (rpId `hub.example.com`) cannot run
at `https://192.168.1.9:4443`: WebAuthn never accepts an IP as RP ID. After the
password step the second-factor screen dead-ended on a hint ("open the hub via
its domain URL"). The tempting fixes weaken the second factor: skip it on the
LAN, register a second passkey per address, or let the LAN screen mint a
session from the password alone.

## Decision

When the second-factor screen would show that hint AND the hub has a public
origin the passkey can run on, it offers an approval instead: a QR code and
link to a hub page on that origin, where the passkey ceremony runs. "Can run
on" is checked server-side, not assumed from the palette: the
`local-network` `publicEndpoint` role resolves automatically through tunnel,
mesh and LAN, so it may be a LAN address. The approval is offered only when the
resolved host is not an IP literal and equals, or is a subdomain of, the
`rpId` of an enabled second-factor passkey arm; otherwise the old hint stays.
The approver must TYPE the 6-character match code shown on the asking screen
before the ceremony (the page never displays it): this is the anti-phishing
step, so a link opened for a request the person did not start cannot be
approved by guessing or by habit. It is compared in constant time at `/begin`
and again at `/finish`; a wrong code burns the request (the asking screen sees
`refused`) and is logged. The approving passkey must also belong to the SAME
user as the password-passed login challenge, else the request is burned and the
asking screen is told `refused`.
The link carries only a one-shot token. The asking screen starts with a PKCE
challenge, polls (`pending | approved | refused | expired`) repeating it, and
redeems the resulting handoff code through `auth.redeemHandoffCode` with the
verifier that never left it: the token, the link and the code together never
yield a session. Requests live 120 s, are in memory, bounded, and spent once.
With no public origin the passkey can run on (none, a LAN or IP address, or a
domain outside the rpId) the old hint stays.

## Consequences

A hub restart drops pending approvals (the person asks again). A match code on
both screens lets the person notice a link opened for someone else's request.
No new Moleculer action, no event, no `process.send`: three public tRPC
procedures and four fastify routes.

## Enforcement

`signin-approvals.spec.ts`, `signin-approval-routes.spec.ts`,
`auth-router-signin-approval.spec.ts` (token without verifier never redeems;
another user or a wrong match code is refused; expiry; single use; a LAN or
off-rpId endpoint is never offered) and `core-route-tiers.spec.ts`
(the three public procedures are pinned).
