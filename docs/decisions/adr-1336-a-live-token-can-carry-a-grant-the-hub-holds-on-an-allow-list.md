---
id: D1336
title: A live-view token can name a grant the hub holds, and it is good only while the hub holds it
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - server/backend/src/auth/live-view-grants.ts
  - server/backend/src/auth/live-view-link.ts
  - server/backend/src/auth/credential-verifier.ts
  - server/backend/src/auth/principal-now.ts
  - server/backend/src/auth/open-media-connections.ts
  - packages/system/src/builtins/personal-devices/call/**
---

## Context

A live-view token is stateless and lives ten minutes. That fits a notification.
The pass of a doorbell call has to end with the call: when another phone
answers, when the person hangs up, when the ring runs out. A signature and an
expiry date cannot say that.

## Decision

`live-view-link.mint` takes an optional `grantRef`, carried as a claim of the
token. The hub keeps the refs that are good in memory, as an allow list: a token
that names a ref is accepted only while the ref is on the list, by the
credential verifier and by the review of open connections. Only the personal
devices addon may mint with a ref or end one (`endGrants`). A token without a
ref is judged as before.

- A hub restart empties the list, so every token that names a ref is refused.
- An ended ref is remembered for a token lifetime and is never allowed again, so
  a mint that finishes after the end gives no usable token.
- The list is bounded and swept when it is used; a full list refuses the mint.
- Withdrawing a device credential ends the grants held by that device.
- Ending a grant closes what was opened with it at once: media protocol
  connections, tRPC sockets and WebRTC sessions. HTTP requests are judged one by
  one, so the next one is refused. The 30 s review is the backstop.

A token that names a ref does not open the talk methods of the API
(`intercom.startSession`, `handleAnswer`, `stopSession`), whatever its talk
flag: a session opened there is held by neither the grant nor a per-request
check. Talk of a call goes over the media connection and the talk plane.

If the addon crashes, a grant lasts at most until its token expires, and the
next start ends what is left. When the addon stops, it waits a bounded time for
the hub to take the ends.

A mint that gives no token ends a ref only when that ref never gave one, or when
the call is over.

The doorbell call has one ref per (call, phone). A phone's ref ends when another
phone answers, when it declines, when it hangs up, when the ring runs out, when
a new press replaces a test call, when the addon stops, and when an answered call
reaches its end: ten minutes after the last pass, never more than sixty minutes
after the answer. At its start the addon ends every grant.

The pass is asked in two ways, the `call-live` route (device credential) and
`personalDeviceSelf.callPass` (the signed-in person), through the same steps and
under the same ref.

## Consequences

The list is state the hub did not have: a pass cannot survive a hub restart, and
the phone has to ask again. An end that does not reach the hub is repeated while
a token of the grant could still live.

## Enforcement

`server/backend/src/auth/__tests__/call-pass.spec.ts` runs the call service, the
call pass route, the mint provider, the credential verifier and the open
connection review together; `live-view-grants.spec.ts` covers the list.
