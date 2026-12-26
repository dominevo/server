---
id: D1276
title: A relayed request from an unknown proxy is never the home network
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - server/backend/src/auth/client-address.ts
  - server/backend/src/auth/forwarding-headers.ts
  - server/backend/src/auth/ip-class.ts
  - server/backend/src/auth/unknown-proxy-notice.ts
  - server/backend/src/auth/auth-network-policy.ts
  - server/backend/src/auth/auth-rate-limit.ts
  - server/backend/src/api/trpc/client-ip.ts
  - server/backend/src/agent/agent-http-auth.ts
  - packages/addon-cloudflare/src/tunnel/cloudflared-invocation.ts
---

## Context

D809 believes the VALUE of a forwarding header only from a proxy the hub knows,
and D814 lets a direct request from a trusted network skip the second factor.
This record settles the case between the two: a request that carries a forwarding
header and whose peer is not a known proxy, such as an operator's reverse proxy
that nobody listed. The address of that peer describes the proxy, not the
visitor.

The attempt limits apply to such a request too, so they need something to count
it by.

## Decision

**Presence is believed from anyone, the value only from a known proxy.** A
request with any forwarding header, from a peer the hub does not know, came
through a proxy and its origin is unknown: `viaProxy`, never the home network,
no trusted-network exemption, no LAN-only answer.

**A known proxy is loopback or an entry of `auth.trustedProxies`.** Every tunnel
the hub runs dials it on `127.0.0.1`; the tunnel addons are hub-only and spawn
their connector themselves, so loopback is the hub. The host's own addresses are
not known proxies: in a chain written by a known proxy they are this host, never
the client, and nothing more.

**A client behind a known proxy is on the LAN only when every hop is.** One hop
elsewhere, or one that is not an address, and no LAN-only answer is given.

**`X-Forwarded-For` is the only header read as an address.** One tunnel
provider's own header (`CF-Connecting-IP`) is not read as one.

**`ClientAddress.limitKey` is what every per-client limit counts by**: the client
address (for IPv6 its /64); the peer, when an unknown client comes from a peer on
a public address; one of a fixed number of groups of the peer, when that peer is
on a private address.

**`resolveClientAddress` is the one function that decides.** The peer is named
once in the log, with the setting to change.

Rejected:

- *One count for everybody behind a private peer.* People behind the operator's
  own proxy would wait for one another.
- *One count per claimed address.* A limit counts by what the hub knows, not by
  what a request says.
- *The host's own addresses as known proxies.* An address value does not say
  which program is behind it; loopback is what the hub's tunnels use.
- *Refusing sign-in through an unknown proxy.* It locks out an operator whose
  only way in is that proxy.
- *Reading the provider header while its tunnel runs.* Every tunnel of the hub
  dials from the same address, so a running tunnel does not prove that this
  request is its own. The provider appends the same address to
  `X-Forwarded-For`, so nothing is lost.

## Consequences

- An operator who reaches the hub at home through their own unlisted reverse
  proxy is asked for the second factor. Sign-in still works, and listing the
  proxy makes the hub know the real client. It does not bring the exemption
  back: D814 never grants it through a proxy.
- An address that devices connecting directly also show (the gateway of a
  container network) must not be listed: the setting is about a proxy, not about
  a network.
- Devices in one IPv6 /64 count together, as devices behind one IPv4 address do.
- A proxy is recognised by the header it adds, so the documentation tells the
  operator to have it send `X-Forwarded-For`.
- A hub that already runs this rule and still has the previous Cloudflare addon
  sees that tunnel as an unknown proxy until the addon is updated. Sign-in keeps
  working. The release stamps the addon with the server version it is published
  with, so the server is updated first and then updates the addon by itself (D989).
- The hub's listener must answer on loopback, which it does unless
  `DOMINEVO_HOST` names one address; the hub then says so in the log at start.
- The agent page uses the same header list for "is this the machine itself?",
  but its pairing limits stay on the socket peer: an agent has no list of
  proxies.

## Enforcement

`client-address.spec.ts` (every header, the chain, the limit key),
`auth-rate-limit.spec.ts`, `second-factors-owed.spec.ts`,
`auth-network-policy.spec.ts`, `hub-network-policy-wiring.spec.ts` (the hub binds
its policy and hands addon routes its key), `auth-router-hub-addresses.spec.ts`,
`client-ip.spec.ts`, `unknown-proxy-notice.spec.ts`, `cli-approval.service.spec.ts`,
`addon-route-request.spec.ts` (an addon gets the hub's key, never the client's),
`hostname-dns.spec.ts` (the tunnel dials loopback), `tunnel-bind-notice.spec.ts`.
