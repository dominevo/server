/**
 * The real client address of an HTTP / WS request, and the ONE place that
 * decides it (D809, D1276).
 *
 * A forwarding header has two uses, and they are trusted differently:
 *
 *  - its PRESENCE says the request was relayed. That is believed from any peer:
 *    it can only take a privilege away (`viaProxy`).
 *  - its VALUE names a client. That is believed only from a proxy the hub knows:
 *      • loopback, always: the hub's own tunnels, or a proxy on the same host;
 *      • the CIDRs the operator lists in `auth.trustedProxies`.
 *
 * So there are three kinds of request:
 *
 *  1. no forwarding header, peer not a listed proxy or loopback — a direct
 *     client: `ip` is the peer, `viaProxy` is false;
 *  2. through a known proxy — `ip` is the client `X-Forwarded-For` names;
 *  3. a forwarding header from any other peer — came through a proxy, origin
 *     unknown (`unknownProxy`). It is never the home network: `viaProxy` is
 *     true and `ip` is the peer, the only address the hub saw itself.
 *
 * `X-Forwarded-For` is the only header read as an address. Every proxy APPENDS
 * the address it received from, so the right-most entry that is neither a known
 * proxy nor this host itself is the client, whichever tunnel or proxy wrote it.
 * A header private to one tunnel provider (`CF-Connecting-IP`) is never read as
 * one: every tunnel of the hub has the same peer, so the peer cannot tell which
 * of them sent it, and that provider appends the same address to
 * `X-Forwarded-For` anyway.
 *
 * Whatever must hold only for a request made directly on the LAN refuses
 * `viaProxy` outright, whatever address the headers name. Whatever may also hold
 * for a home client behind a known proxy asks for `lanHops` too.
 *
 * ## `limitKey`: what an attempt limit counts against
 *
 *  - A known client counts on its own address; an IPv6 one on its /64, which is
 *    what one client holds.
 *  - An unknown client behind a peer on a public address counts on that peer.
 *  - An unknown client behind a peer on a private address counts in one of a
 *    fixed number of groups of that peer, picked by the entry the nearest proxy
 *    wrote. Clients behind an operator's own unlisted proxy do not all share one
 *    count, and the number of counts does not depend on what a request says.
 *
 * The per-account failure limit (`auth-limits.ts`) depends on no address.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { createCidrMatcher, normalizeIp } from '@dominevo/server/system'
import { isIP } from 'node:net'
import {
  hasForwardingHeader,
  headerList,
  hopAddress,
  readForwardedClaim,
  type RequestHeaders,
} from './forwarding-headers.js'
import { ipClass } from './ip-class.js'

export interface ClientAddress {
  /** The client as best known: a forwarded address via a known proxy, else the peer. */
  readonly ip: string | null
  /** The immediate socket peer. */
  readonly peer: string | null
  /** The request came through a proxy, known or not. */
  readonly viaProxy: boolean
  /** The proxy is not one the hub knows: where the request started is unknown. */
  readonly unknownProxy: boolean
  /** Every address in `X-Forwarded-For` is a home one; true when there is none. */
  readonly lanHops: boolean
  /** What an attempt limit counts against; `null` only when there is no address at all. */
  readonly limitKey: string | null
}

export interface ClientAddressConfig {
  /** Extra trusted proxies (CIDR or address), on top of loopback. */
  readonly trustedProxies: readonly string[]
  /** This host's own addresses ({@link readOwnAddresses}): never the client of a chain. */
  readonly ownAddresses: () => ReadonlySet<string>
}

export interface RequestLike {
  readonly headers: RequestHeaders
  readonly socket?: { readonly remoteAddress?: string | undefined } | null
}

export const NO_CLIENT_ADDRESS: ClientAddress = {
  ip: null,
  peer: null,
  viaProxy: false,
  unknownProxy: false,
  lanHops: false,
  limitKey: null,
}

/** Groups the unknown clients behind one private peer are shared out over. */
export const UNKNOWN_CLIENT_GROUPS = 8

const LOOPBACK = ['127.0.0.0/8', '::1/128']
const OWN_ADDRESSES_TTL_MS = 30_000
/** Per process: which clients share a group is not predictable from outside. */
const GROUP_SALT = randomBytes(16)

let ownAddresses: { readonly at: number; readonly set: ReadonlySet<string> } | null = null

/** The addresses of this host's interfaces, read now. */
export function listOwnAddresses(): ReadonlySet<string> {
  return new Set(
    Object.values(networkInterfaces()).flatMap((entries) =>
      (entries ?? []).map((entry) => normalizeIp(entry.address)),
    ),
  )
}

/** The same, re-read at most every 30 s. */
export function readOwnAddresses(): ReadonlySet<string> {
  const at = Date.now()
  if (ownAddresses === null || at - ownAddresses.at >= OWN_ADDRESSES_TTL_MS) {
    ownAddresses = { at, set: listOwnAddresses() }
  }
  return ownAddresses.set
}

/** The first four groups of an IPv6 address: the /64 one client holds. */
function ipv6Prefix(ip: string): string {
  const [head = '', tail] = ip.toLowerCase().split('::')
  const left = head.split(':').filter((group) => group.length > 0)
  const right = (tail ?? '').split(':').filter((group) => group.length > 0)
  const zeros = Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => '0')
  return [...left, ...(tail === undefined ? [] : zeros), ...right]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')
}

/** What a limit counts one address as: itself, or its /64 for IPv6. */
function limitSubject(ip: string): string {
  return isIP(ip) === 6 ? `${ipv6Prefix(ip)}::/64` : ip
}

/** The group of `relay` that an unknown client named `claim` counts in. */
function groupKey(relay: string, claim: string): string {
  const ip = hopAddress(claim)
  const digest = createHmac('sha256', GROUP_SALT)
    .update(ip === null ? claim : limitSubject(ip))
    .digest()
  return `${limitSubject(relay)}~${digest.readUInt32BE(0) % UNKNOWN_CLIENT_GROUPS}`
}

function unknownClientKey(peer: string, claim: string | null): string {
  if (claim === null || ipClass(peer) === 'remote') return limitSubject(peer)
  return groupKey(peer, claim)
}

interface NamedClient {
  readonly ip: string
  readonly limitKey: string
}

/**
 * The right-most `X-Forwarded-For` hop that is neither a known proxy nor this
 * host itself. A hop that is not an address ends the walk: what stands left of
 * it was not written by a proxy the hub knows. What stands left of this host's
 * own address names the client; it counts in the groups of that address.
 */
function forwardedClient(
  headers: RequestHeaders,
  isKnownProxy: (ip: string) => boolean,
  own: ReadonlySet<string>,
): NamedClient | null {
  let relay: string | null = null
  for (const entry of [...headerList(headers, 'x-forwarded-for')].reverse()) {
    const hop = hopAddress(entry)
    if (hop === null) return null
    if (isKnownProxy(hop)) continue
    if (own.has(hop)) {
      relay = hop
      continue
    }
    return { ip: hop, limitKey: relay === null ? limitSubject(hop) : groupKey(relay, hop) }
  }
  return null
}

function everyHopIsLan(headers: RequestHeaders): boolean {
  return headerList(headers, 'x-forwarded-for').every((entry) => {
    const hop = hopAddress(entry)
    return hop !== null && ipClass(hop) === 'lan'
  })
}

export function resolveClientAddress(req: RequestLike, config: ClientAddressConfig): ClientAddress {
  const rawPeer = req.socket?.remoteAddress
  const peer = typeof rawPeer === 'string' ? normalizeIp(rawPeer) : ''
  if (isIP(peer) === 0) return NO_CLIENT_ADDRESS

  const known = createCidrMatcher([...LOOPBACK, ...config.trustedProxies])
  const knownPeer = known.contains(peer)
  const lanHops = everyHopIsLan(req.headers)
  if (!knownPeer && !hasForwardingHeader(req.headers)) {
    const limitKey = limitSubject(peer)
    return { ip: peer, peer, viaProxy: false, unknownProxy: false, lanHops, limitKey }
  }

  const client = knownPeer
    ? forwardedClient(req.headers, (ip) => known.contains(ip), config.ownAddresses())
    : null
  return {
    ip: client?.ip ?? peer,
    peer,
    viaProxy: true,
    unknownProxy: !knownPeer,
    lanHops,
    limitKey: client?.limitKey ?? unknownClientKey(peer, readForwardedClaim(req.headers)),
  }
}
