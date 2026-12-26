/**
 * LAN/remote classification of a request for the tRPC layer. WHO the client is
 * is decided in one place, `auth/client-address.ts` through the hub's network
 * policy; this file only reads that answer.
 *
 * Used by the `webrtcSession.createSession` override to decide whether a
 * live-view session should force TURN-relay-only ICE: a viewer behind
 * CGNAT/4G (a non-LAN source IP) only ever offers a relay candidate, so
 * the broker must offer a genuinely relay-only SDP (the patched werift
 * emits one under `iceTransportPolicy:'relay'`) to get a clean
 * relay↔relay media path. LAN viewers (private/loopback source IP) keep
 * the low-latency direct host/srflx path. The SERVER computes this — the
 * client never sends a relay-only flag.
 */
import type { FastifyRequest } from 'fastify'
import type { IncomingMessage } from 'node:http'
import { type AuthNetworkPolicy, hubNetworkPolicy } from '../../auth/auth-network-policy.js'
import type { ClientAddress } from '../../auth/client-address.js'
import { headerList, hopAddress, readForwardedClaim } from '../../auth/forwarding-headers.js'
import { type ClientClass, ipClass } from '../../auth/ip-class.js'

export type ClientRequest = FastifyRequest | IncomingMessage

/**
 * The client address of a request for a log line or a census: the client behind
 * a known proxy, else the socket peer. `null` when there is none (a
 * mesh-originated call carries no HTTP request).
 */
export function extractClientIp(
  req: ClientRequest | undefined,
  network: AuthNetworkPolicy = hubNetworkPolicy(),
): string | null {
  return network.clientAddress(req).ip
}

/**
 * Best-effort read of the originating client's `User-Agent` header. Both
 * request shapes in the union (`FastifyRequest` and the raw WS-transport
 * `IncomingMessage`) expose `.headers['user-agent']`. Returns `null` when
 * absent (mesh-originated calls carry no HTTP request, and some clients
 * omit the header). Used by the `webrtc-session` mount to tag a browser
 * subscriber's broker attribution with the viewer's UA — the SERVER reads
 * it from the request context; any client-supplied value is ignored.
 */
export function extractUserAgent(req: ClientRequest | undefined): string | null {
  if (!req) return null
  const ua = req.headers['user-agent']
  const value = Array.isArray(ua) ? ua[0] : ua
  if (typeof value === 'string' && value.length > 0) return value
  return null
}

/**
 * The hub knows who the client is: it dialled directly, or a known proxy named
 * it. A named home address counts only when every hop of the chain is one.
 */
function isClientKnown(address: ClientAddress): boolean {
  if (address.ip === null) return false
  if (!address.viaProxy) return true
  if (address.ip === address.peer) return false
  return address.lanHops || ipClass(address.ip) !== 'lan'
}

/**
 * An internet address among those a proxy the hub cannot vouch for claims, or
 * `null`. A HINT for the media path only: it can call a viewer remote, never LAN.
 */
function claimedRemoteAddress(req: ClientRequest): string | null {
  const claims = [
    ...headerList(req.headers, 'x-forwarded-for'),
    readForwardedClaim(req.headers) ?? '',
  ]
  return claims.map(hopAddress).find((ip) => ip !== null && ipClass(ip) === 'remote') ?? null
}

/**
 * Classify a live tRPC request for the ICE policy. `null` leaves the session
 * input untouched: a mesh-originated call, or a request through a proxy the hub
 * does not know that says nothing of an internet client.
 */
export function classifyClientRequest(
  req: ClientRequest | undefined,
  network: AuthNetworkPolicy = hubNetworkPolicy(),
): ClientClass | null {
  if (!req) return null
  const address = network.clientAddress(req)
  if (isClientKnown(address)) return ipClass(address.ip)
  if (claimedRemoteAddress(req) !== null) return 'remote'
  if (address.unknownProxy) return ipClass(address.peer) === 'remote' ? 'remote' : null
  return ipClass(address.peer)
}

/**
 * Derive the broker's `relayOnly` ICE override from the client class:
 *   - `remote` → true  (CGNAT/4G/internet peer only offers a relay candidate;
 *                        a forced relay↔relay path avoids werift nominating a
 *                        dead host/hairpin-srflx pair).
 *   - `vpn`    → false (the Tailscale tunnel already carries native media on a
 *                        direct overlay host pair; forcing TURN would be worse).
 *   - `lan`    → false (low-latency direct host/srflx path).
 */
export function deriveRelayOnly(clientClass: ClientClass): boolean {
  return clientClass === 'remote'
}

/**
 * True when the address is a genuinely-remote (internet) viewer — i.e. NOT
 * lan and NOT vpn. Retained for callers that want the boolean; defined in
 * terms of `ipClass` so the classification stays single-sourced. Tailscale
 * (`'vpn'`) is NOT remote (kept on the direct overlay path). Unparseable /
 * null → false (safe LAN default).
 */
export function isRemoteClientIp(ip: string | null): boolean {
  return ipClass(ip) === 'remote'
}

/** The request facts the WebRTC connect diagnosis reads (see `webrtc-session.cap.ts`). */
export interface ClientNetworkFacts {
  readonly ip: string | null
  readonly ipClass: ClientClass | 'unknown'
  readonly via: 'direct' | 'proxy'
  readonly host: string | null
}

/**
 * Describe where a request came from, WITHOUT the LAN default `ipClass` uses
 * for an address it cannot read. For the connect diagnosis only.
 *
 * A peer on a public address is the witness itself and `via` is `direct`: a
 * header a direct internet client sends proves nothing. Through a proxy that
 * does not say who the client is (a local connector without headers, a proxy the
 * hub does not know) the class is `unknown`, or `remote` when it names an
 * internet client: calling it LAN would be a guess. Null for a mesh-originated call.
 */
export function describeClientNetwork(
  req: ClientRequest | undefined,
  network: AuthNetworkPolicy = hubNetworkPolicy(),
): ClientNetworkFacts | null {
  if (!req) return null
  const rawHost = req.headers.host
  const host = typeof rawHost === 'string' && rawHost.length > 0 ? rawHost : null
  const address = network.clientAddress(req)
  if (address.ip === null) return { ip: null, ipClass: 'unknown', via: 'direct', host }
  if (isClientKnown(address)) {
    const via = address.viaProxy ? 'proxy' : 'direct'
    return { ip: address.ip, ipClass: ipClass(address.ip), via, host }
  }
  if (address.unknownProxy && ipClass(address.peer) === 'remote') {
    return { ip: address.peer, ipClass: 'remote', via: 'direct', host }
  }
  const claimed = claimedRemoteAddress(req)
  if (claimed !== null) return { ip: claimed, ipClass: 'remote', via: 'proxy', host }
  const via = address.unknownProxy ? 'proxy' : 'direct'
  return { ip: address.peer, ipClass: 'unknown', via, host }
}
