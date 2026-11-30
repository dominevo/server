---
id: D1115
title: An addon reaches a user's own backend through `ctx.dataPlane.proxy`; the framework judges every resolved address and connects to the pinned one
status: accepted
date: 2026-11-30
supersedes:
covers: [packages/system/src/http/upstream-proxy.ts, packages/system/src/http/upstream-target-policy.ts, server/backend/src/api/data-plane/canonical-path.ts]
---

## Context

An addon that fronts an operator-configured backend (a self-hosted app on the
LAN) needs the hub's auth in front of it and the bytes streamed through, which
is what `ctx.dataPlane` gives. The first such addon carried its own `proxy.ts`:
the target URL is operator input, so every addon doing this re-decides which
addresses are reachable, which headers cross, and what a slow backend does. The
addon runs on the hub's host, so an unjudged target is a way to reach the
hub's loopback services, the cloud metadata address or link-local devices.

Alongside it, the hub matched `/addon/<id>/<prefix>/..` on the RAW sub-path and
forwarded it unchanged: `/<publicPrefix>/../<other>` was judged by the public
endpoint's `access` and resolved by the addon to `<other>`.

## Decision

1. **The hub judges and forwards ONE canonical path.** Before `match`, a path
   with a `.`/`..` segment (raw, encoded, double-encoded), an encoded `/` or
   `\`, a raw backslash or a NUL is refused with 400 `invalid-path` and a tagged
   warn; `match()` also refuses a dot-segment. The same canonical path is matched
   and forwarded.
2. **`ctx.dataPlane.proxy({ prefix, access, target, allowLoopback?, idleTimeoutMs? })`
   is the one upstream-proxy primitive.** The hostname is resolved, EVERY address
   is judged and the connection is pinned to the judged address (SNI and `Host`
   stay the original name), so a rebinding name cannot change address between
   check and use. Link-local, unspecified, metadata and multicast are always
   refused; loopback is refused unless `allowLoopback: true`; private LAN ranges
   are allowed.
3. Hop-by-hop headers and every hub credential (`Authorization`, `Cookie`,
   every `x-dominevo-*`) are stripped; bodies and SSE stream unbuffered; a 10 s
   connect timeout and an idle timeout (default 120 s) apply; redirects are
   never followed. Failures answer `backend-not-configured` (503),
   `backend-timeout` (504), `backend-unreachable` (502) or
   `backend-refused-target` (403), each with a tagged log.

## Consequences

A backend that is legitimately on the hub's own host needs the explicit
`allowLoopback` opt-in. A backend reachable only through a redirect to a
refused address is not followed. An addon never again hand-rolls the policy.

## Enforcement

`packages/system/src/http/__tests__/upstream-proxy.spec.ts` (each address
class, loopback with and without the opt-in, a hostname resolving to a
forbidden address, header stripping, SSE), `data-plane-registry.spec.ts` and
`canonical-path.spec.ts` (each path vector). No guard yet.
