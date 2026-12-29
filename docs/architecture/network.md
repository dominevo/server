---
title: The hub network layer
covers:
  - packages/types/src/capabilities/hub-address.ts
  - packages/types/src/capabilities/address-role-source.cap.ts
  - packages/types/src/capabilities/declared-address-roles.ts
  - packages/types/src/capabilities/local-network.cap.ts
  - packages/types/src/capabilities/network-access.cap.ts
  - packages/types/src/capabilities/mesh-network.cap.ts
  - packages/types/src/capabilities/egress-routes.cap.ts
  - packages/system/src/builtins/local-network/**
  - packages/addon-cloudflare/src/tunnel/**
  - packages/addon-tailscale/**
  - packages/addon-export-hap/src/announce-network.ts
---

# The hub network layer

Read this page when you ask "which address does this link use, and why?". It
explains the address palette, the four roles an address can serve, the addons
that feed the palette, and who reads what. Notification tap URL shapes are in [notifications](notifications.md); the Alexa-specific consequences are in
[addon-export-alexa](../addons/addon-export-alexa.md) (the `routing-claim-stale`
row); this page does not repeat them.

Not to be confused with the `network-link` capability: that is a device's own
wifi or ethernet link (`packages/types/src/capabilities/network-link.cap.ts`),
unrelated to how clients reach the hub.

## 1. What the layer answers

"At which address is this hub reached, and for what?" One builtin owns the
answer: `local-network` (`packages/system/src/builtins/local-network/local-network.addon.ts`).
It builds a **palette** of detected addresses, lets the operator add custom ones,
lets the operator **flag** an address for a **role**, and resolves each role
(`packages/types/src/capabilities/hub-address.ts`). No environment variable
carries this answer (D729): every consumer asks `localNetwork.getAddresses`.

## 2. The palette

Each row is a `ConnectionEndpoint` (`kind`, `interfaceKind`, `priority`, optional
`stable`). Lower priority is tried first. Built in `buildEndpoints`.

| Row | `kind` / `interfaceKind` | Where it comes from | Priority | Example |
| --- | --- | --- | --- | --- |
| Local name | `lan-ipv4` / `lan` | The LAN http listener's local hostname, only when the LAN http listener is on and listening | 0 | `http://dominevo.local:4480` |
| LAN IPv4 | `lan-ipv4` | The preferred interface first, then every other non-internal, non-link-local IPv4 interface | 0, then 10+ | `https://192.168.1.9:4443` |
| LAN IPv6 | `lan-ipv6` | Plausible, non-link-local IPv6 interfaces (skipped when IPv4-only) | 10+ | `https://[2001:db8::9]:4443` |
| Public tunnel | `public` / `public` | The tunnel hostname (section 4) | 100 | `https://dominevo.example.com` |
| Mesh | `public` / `vpn` | The mesh endpoint (section 4); always https | 150 | `https://hub.tailnet.example.ts.net:4443` |
| Loopback | `loopback` | Only when the caller asks for it | 1000 | `https://127.0.0.1:4443` |
| App link | `app-link` | Only with `includeAppLink: true` (the Network page); priority -1; never raced, never ranked | -1 | `https://viewer.dominevo.app` |
| Custom | `custom` | An operator-entered address (`addCustomAddress`); serves only the roles it is flagged with | n/a | `https://192.0.2.20:4443` |

Every LAN address advertised over `http://<ip>:4480` also has an
`https://<ip>:4443` row straight after it (`withLanHttpsCounterparts` in
`packages/system/src/builtins/local-network/address-book.ts`), ticked for App
connections by default (D859). Only the app-connection palette and the table
carry it; `internal` and `publicEndpoint` resolve over the https palette.
A phone that trusts the hub's local CA reaches the https row and the viewer
prefers it when both of a host answer; a phone that does not fails that
candidate in the race it already runs (logged once per session as
`tls-untrusted` or `unreachable`) and keeps the http row or the tunnel. Plain
http on the LAN carries the session token in clear, so a phone that should be
protected at home needs the CA installed. The LAN TLS design is in
[2026-08-22-lan-tls-zero-touch](../design/2026-08-22-lan-tls-zero-touch.md). A Quick tunnel row is labelled "Public tunnel (temporary
address)" and carries `stable: false` (D860).

## 3. The four roles

An address, detected or custom, carries role flags. A flag wins outright; no flag
means automatic. Automatic picks only among detected rows: loopback, the app link
and custom rows are never an automatic answer, and a row with `stable: false` is
never an automatic answer for any role. An explicit flag still wins. `null` means
nothing qualifies; callers report that instead of substituting `127.0.0.1`.

| Role | Cardinality | Meaning | Automatic pick |
| --- | --- | --- | --- |
| `appConnections` | many | What the Dominevo apps race when connecting | Every LAN IPv4 plus the stable public tunnel. Never IPv6, mesh, loopback or custom. A flagged set none of which is up falls back to automatic |
| `notificationTaps` | one | ONLY where tapping a notification opens | The app link; a hub address may be flagged. The app link is accepted by this role only |
| `publicEndpoint` | one | Every URL that must work from outside the home network: sign-in links, OIDC and OAuth2 callbacks, the passkey relying party, account linking, notification buttons, attachments and media links | In order: public tunnel, then mesh, then a LAN IPv4 literal, then any plausible LAN address |
| `internal` | one | What agents and LAN devices download from: addon bundles, models, a camera relay's broker host, Home Assistant media | LAN IPv4 literal, then any plausible LAN address, then mesh. Never a public tunnel |

Rules enforced by `checkRoleAddress`: an address is an http(s) origin with a host,
no credentials, no path, never loopback; a plain-http address may carry
`publicEndpoint` only when the operator passes `acceptInsecureHttp` (passkeys and
most identity providers refuse http).

Examples, with a hub at `192.168.1.9` and a stable tunnel `dominevo.example.com`:

- `appConnections` automatic = `https://192.168.1.9:4443` and
  `https://dominevo.example.com`. At home the app wins on the LAN row; away it
  wins on the tunnel.
- `publicEndpoint` automatic = `https://dominevo.example.com`. With no tunnel and
  no mesh it falls to the LAN address, which no cloud can reach.
  Once automatic has resolved to the tunnel it is **sticky** (D1085): the
  local-network owner remembers the address and the addon that supplied it, and
  keeps answering it (`source: 'auto-remembered'`) while the tunnel row is absent
  (boot, a restarting tunnel) for as long as that addon has an integration, enabled
  or not. Only removing the integration clears it; a failed read does not. A live
  tunnel and an explicit flag both win over the memory.
- `internal` automatic = `https://192.168.1.9:4443`. An agent never detours
  through the tunnel.
- Flag a custom `https://203.0.113.5:8443` as `publicEndpoint` when the hub sits
  behind NAT or a reverse proxy the hub cannot detect.

Single-valued roles (`notificationTaps`, `publicEndpoint`, `internal`) are carried
by one address each; flagging another moves the flag. Changing the public endpoint
changes the passkey relying party, so passkeys registered under the old one stop
working. OIDC, passkeys and OAuth2 take the public endpoint; see
[authentication](authentication.md).

A **custom address** is for an address the hub cannot detect: Docker bridge
networking (the hub only sees 172.17.x), NAT, a VPN, a reverse proxy. It is
validated, serves only the roles flagged on it, and never wins a role
automatically.

A reverse proxy needs one more setting, on another page: its address in **Trusted
reverse proxies** (Authentication, sign-in policy). Without it the hub treats
everybody behind the proxy as coming from outside the home network, and says so
once in the log (`client-address` scope). Do not list an address that devices
connecting directly show too, such as a container network's gateway; see
[authentication](authentication.md#the-client-address-and-the-limits).

Flag by hand when the hub cannot detect the right address (NAT, reverse proxy, a
VPN you want clients to prefer). Do not flag by hand to work around a missing
automatic pick: find out why the row is missing (section 7).

### Roles an addon declares

The four roles above are the framework's own and stay a fixed list. An addon that
needs its own kind of connection (media playback is the first) registers a provider
of the `address-role-source` collection cap and lists `AddressRoleDecl`s: an id
`<addonId>:<kind>`, a label, `cardinality` (`many` or `single`) and
`default.follow` (`connection`, or one of the fixed roles). `local-network` stores the
operator's flags per role id (`setDeclaredAddressRole`), validates them with the same
rules as the fixed roles (no loopback, no app link) and answers them in
`getAddresses().declaredRoles`. A client reads `getRoleEndpoints({ roleId })`; empty
endpoints with `follow: 'connection'` means "use the address you are connected to".
A flag whose declarer is gone is kept and listed `orphaned`: a role missing from the
collection is never a deletion. A flagged set none of whose addresses is a current
row falls back to the default. See D1124.

## 4. Providers and addons

| Provider | Package | Capability | Feeds |
| --- | --- | --- | --- |
| `local-network` | builtin in `packages/system` | `local-network` | The palette, the roles, the allowlist, the mDNS advertisement |
| `cloudflare-tunnel` | `packages/addon-cloudflare` | `network-access` (collection, `providerKind: ingress`) | The public tunnel row. Its `mode` is `quick` (random `*.trycloudflare.com`, no account) or a named tunnel on the operator's own domain |
| `tailscale-client` | `packages/addon-tailscale` | `mesh-network` (collection, `providerKind: mesh`) | The mesh row |

How `local-network` learns the tunnel hostname:

1. Fast path: the `NetworkTunnelStarted` event. Placeholder hostnames
   (`*.placeholder`, `pending.*`) are ignored.
2. Pull-reconcile from `network-access.getStatus`: at start, every 30 s and behind
   each palette build (at most one pull per 5 s, time-boxed to 2 s). `connected` with
   an endpoint adopts it; `connected: false` clears it; a failed read (throw, no
   provider, timeout) changes nothing, and neither does an answer that a tunnel event
   overtook. Events are lossy, so the pull is the
   authority. A read of the addresses never waits for the pull: what it finds is in
   the next read, and a change it finds is told with `LocalNetworkChanged`. A write of
   the address book (a role flag, a custom address) does wait, so the tunnel's address
   is a detected row and is not stored as a custom one. While the capability registry
   lists no `network-access` provider, nothing is asked.

How it learns the mesh endpoint: the `MeshNetworkChanged` event, plus a pull from
the `tailscale-client` provider's `getStatus` (host is the MagicDNS name, else the
mesh IP). New mesh providers are added to `MESH_PROVIDER_ADDON_IDS`.

Cap methods (`local-network.cap.ts`): `getAddresses`, `addCustomAddress`,
`removeCustomAddress`, `setAddressRole`. Deprecated and kept for older addons:
`getHubAddresses` (`cluster` = `internal`, `browser` = `publicEndpoint`),
`setNotificationEndpoint`, `setViewerEndpoints`.

## 5. Who reads what

| Consumer | Role | Why | Source |
| --- | --- | --- | --- |
| Notification taps | `notificationTaps` | Open the native app | `addon-post-analysis/src/notification-center/default-tap-url.ts` |
| Notification buttons, attachments, media, admin links | `publicEndpoint` | Must work off the LAN; the tap role must not move them (D734) | `addon-post-analysis/src/notification-center/link-endpoints.ts` |
| Alexa OAuth `hubUrl` claim and directive routing | `publicEndpoint` | The Lambda calls back from the cloud | `addon-export-alexa/src/public-endpoint.ts` |
| Google export | `publicEndpoint` | Google calls from its cloud | `addon-export-google/src/public-endpoint.ts` |
| Google OAuth redirect | `publicEndpoint`, else `internal` | Redirect origin | `addon-google-services/src/oauth-redirect-origin.ts` |
| OIDC callback, passkey relying party | `publicEndpoint` | A browser returns here | `addon-auth/src/hub-browser-origin.ts` |
| Device enrolment link | `publicEndpoint`, then every `appConnections` address | A phone leaves the LAN | `system/src/builtins/local-auth/local-auth.addon.ts` |
| Agent downloads and pairing offer | `internal` | The agent dials on the LAN | `server/backend/src/api/hub-cluster-url.ts`, `server/backend/src/api/core/agent-pairing.router.ts` |
| mDNS `_dominevo._tcp` advertisement | `internal` | Clients find the hub on the LAN (D838); TXT carries `nodeId`, `version`, `role`, `url`, `hubId` | `system/src/builtins/local-network/hub-mdns.ts` |
| HomeKit export, blank network interface | `internal` | HomeKit is announced only on the interface that carries this address, when that is certain (D1243) | `addon-export-hap/src/announce-network.ts` |
| Reolink webhook | `internal` | A camera posts to the hub's LAN http host | `addon-provider-reolink/src/baichuan-webhook-shared.ts` |
| Camera relay broker host | `internal` | A broker on another node dials it | `addon-provider-dreame/src/devices/dreame-camera-stream.ts` |
| SMTP | `internal` | Host for the mail client | `addon-smtp-nodemailer/src/smtp.addon.ts` |

The Dominevo apps race the `appConnections` set (`getViewerEndpoints`, a
deprecated-setter sibling of `getAddresses`).

## 6. Discovery over mDNS (D838)

The hub publishes ONE `_dominevo._tcp` service for its HTTPS endpoint, so
`dominevo login`, `dominevo discover` and an agent's local UI find it on the LAN.
The TXT record carries `nodeId`, `version`, `role=hub`, `url` and `hubId`; `url` is
the `internal` role, never ranked again by the advertiser
(`packages/system/src/builtins/local-network/hub-mdns.ts`). Finding a hub grants
nothing: every client still signs in, and an agent adopts an announced address
only after the pinned-CA check. mDNS needs UDP 5353 multicast on the LAN (a
dedicated container IP or host networking, not Docker bridge); the `mdnsAdvertise`
setting turns it off. Agents advertise `_dominevo-agent._tcp` so a hub can find
them to pair. The transport details and the CLI browse are in
[transport](transport.md#clients-find-a-hub-over-mdns-not-the-mesh-channel-d838).

### The HomeKit export announces on one network (D1243)

`addon-export-hap` publishes its accessories with its own mDNS responder. Its
**Network interface** setting decides where:

| Setting | HomeKit is announced on |
| --- | --- |
| blank | The interface that carries the `internal` address when that is certain, otherwise every network |
| an interface name or address of the hub | That one, always |
| `::` | Every network of the hub |

It is certain when the address is on an interface classified as `lan` or `wifi`
and no other interface has the kind `other`, mesh interfaces aside. Names such as
`br0`, `bond0`, `enp3s0`, `eno1`, `ens18` and `Wi-Fi` have the kind `other`: a hub
with one of them announces on every network until an interface is entered.

The start log says which one and why: `HomeKit is announced on one network
(automatic)` or `(chosen)`, or `HomeKit is announced on every network of this hub
(no certain one)`; the last one is also a hint in the export status. Attaching a
second recognised network changes nothing until the `internal` address itself
moves; two reads must agree, then the bridges are restarted on the new interface
with their pairings and with the accessory ids Apple Home knows. HAP stores those
ids in one file per bridge or standalone accessory; the export never drops one,
whatever is attached at that moment, and the file goes only with the pairing. The
setting restricts the announcement only, not the addresses the HAP ports listen on.

## 7. Failure modes

- HomeKit accessories do not respond and the export status shows an error about the
  network: the chosen interface is not on the hub, the `internal` address could not be
  read yet (waited for up to 60 s), or a publish failed. A failed publish, at the
  start or later (a rename, a setting), is tried again by itself, after 15 s and then
  at most every 5 minutes. Only the bridge concerned is in error, and the status
  names it. A failure after the publish, such as a lost announcement, is not seen.
- HomeKit accessories stop responding after an update, with no error, on a hub with
  two networks: the home hub is on the network HomeKit is no longer announced on.
  Enter that interface in **Network interface**, or `::`.
- `HomeKit is announced on EVERY network of this hub (automatic failed)`: the address
  could not be read for 60 s. The line names the reason, and HomeKit moves when the
  address is read. On a hub with two networks and a gateway that repeats mDNS between them,
  announcing on both can loop.
- Retired variables: `DOMINEVO_HUB_PUBLIC_URL` and `DOMINEVO_PUBLIC_ORIGIN` are
  ignored. A container that still sets one logs a WARN in the `public-url` scope on
  every boot, and the hub removes it from its environment before any addon runner
  forks (`server/backend/src/boot/retired-public-url-env.ts`). The guard
  `scripts/check-no-hub-address-env.ts` refuses runtime code that names either.
- A role resolves to `null`: the consumer refuses with a reason naming the Network
  page. There is no loopback fallback.
- A tunnel row missing from the palette: `publicEndpoint` silently falls to the
  next rank (mesh, then LAN).
- A Quick tunnel is up but `publicEndpoint` is the LAN: expected, a temporary
  address is never automatic (D860). Use a named tunnel, or flag it knowingly.

Worked example, 2026-11-21. After a hub restart with the tunnel already running,
`local-network` had missed the one-shot `NetworkTunnelStarted` event. The palette
had no public row, so `publicEndpoint` resolved to `http://192.168.1.9:4480`
(a LAN row) instead of `https://dominevo.example.com`. Alexa account linking
baked that LAN URL into the OAuth code as the `hubUrl` claim; the cloud Lambda
could not reach it and timed out on the token exchange. The fix was the
pull-reconcile from `network-access.getStatus` (commit 049b97221), not a manual
flag: a flag would have pinned a value that no longer follows the tunnel.
The lesson: an address is learned from state, never from a single event.

## 8. How to inspect

```bash
node scripts/hub/hub.mjs GET localNetwork.getAddresses
```

The answer lists every palette row, the role flags and, per role, `flagged`,
`resolved` and `source` (`flagged`, `auto` or `none`). Check `roles.publicEndpoint`
first when a link points at a LAN address.

## 9. Egress routes

An egress route is a way OUT: a WireGuard tunnel, an upstream proxy, the node's own line
(`home`) or `direct`. The `egress-routes` cap is provided by `local-network` (D1129), a
`singleton` cap whose runtime methods are node-pinned: a route belongs to ONE node and only
that node's `local-network` runs it.

An agent boots `local-network` from its infra pass (`AGENT_ONLY_INFRA` in
`server/backend/src/agent/agent-infra-capabilities.ts`) in an egress-only role. It registers
`egress-routes` and nothing else: no mDNS, no LAN access, no discovery watcher, not at boot
and not on a config change. The route store and every `local-network` reader stay on the hub.
(planning#858)

- **Storage.** Routes are rows of the record kind `egress-routes` (owner `local-network`),
  readable from any node. `privateKey` and `password` are keychain-backed: the row holds a
  marker, the ref is `secret://local-network/row/records:egress-routes/<routeId>/<field>`,
  and the editor sends them write-only through `upsertRoute.secrets` (a value sets, `null`
  clears, absence keeps).
- **Who runs what.** The hub answers `listRoutes`/`upsertRoute`/`deleteRoute` and pushes a
  node-pinned `refreshRoutes` to the node a saved route lives on (and the one it left). Every
  node also reconciles the rows against what it runs at boot and every minute, so a missed
  push heals. A failed read changes nothing (D49). A node the hub cannot reach reads as
  `runtime: null` in `listRoutes`, never as "down" (D315).
- **The tunnel.** A VPN route runs a pinned `wireproxy` (v1.1.3, sha256 verified before
  unpacking, fetched once into `<nodeDataDir>/bin`). Linux x64 and arm64 only: any other
  platform makes the route `failed` with a reason naming it. The config (with the key) is a
  0600 file in a private directory, deleted once the tunnel answers; the child gets only the
  environment it is handed; restarts are bounded and end in a terminal `failed`
  (`restartRoute` clears it); a directory a crash left behind is swept at boot.
- **The front.** Each route has a loopback front on `127.0.0.1:<port>` speaking SOCKS5 (remote
  DNS) and HTTP CONNECT. It is where the route FAILS CLOSED: a connection is refused unless
  the state is `ready` and the verdict allows it (`leak` never; `unknown` never on a VPN), so a
  consumer holding an old URL cannot leak. When a route stops being allowed, open
  connections are cut. The verdict is proven per tunnel instance: a bounce resets it to
  `unknown`. The front keeps its port across a restart or edit, and cuts a client that never
  completes the handshake. A `proxy` route forwards on `unknown` by design: the front only
  dials the proxy.
- **The leak guard.** Two independent echo services are asked through the route and directly.
  They must agree; a failure or a disagreement is a `null` address, never a stale one (D393).
  Equal exit and direct addresses is `leak`; a missing address is `unknown`, and `unknown`
  never changes the state or the previous verdict.
- **Acquiring.** `acquire({ routeId, purpose })` returns `socks5h://127.0.0.1:<port>` and
  `http://127.0.0.1:<port>`, or a refusal (`unknown-route`, `wrong-node`, `not-ready`,
  `leak`, `failed`). There is NO relay across nodes: call it pinned to the node that runs the
  route (`nodePin(route.nodeId)`) or get `wrong-node`. The calling addon is stamped by the
  transport and listed under `usedBy`.

## Device networks (one page per addon)

A radio / IP mesh of devices (a Matter fabric over Thread or Wi-Fi, a Zigbee2MQTT network) is shown by the addon that owns it, on its own page (D1119). There is no central "Device networks" tab and no shared `device-mesh` capability: each addon answers the `mesh-page-actions` custom actions (`@dominevo/types`) and renders the shared `AddonMeshPage` (`@dominevo/ui-library`). A scan is started by one action and read back from the snapshot, never awaited. A topology names its network (`network`: stable id, name, technology, channel); an unread name stays `null`. The Matter broker fills it from the Thread Network Diagnostics cluster; Zigbee2MQTT leaves the name `null`.

