/**
 * For which address the hub proves itself to which caller (D1313). Pure.
 *
 * A proof says "the hub is at the other end of this address". It is worth that only when the caller
 * came by the way the address stands for, so the way in is judged with the address:
 *
 *   address   who gets a proof
 *   -------   ----------------------------------------------------
 *   home      a caller who dialled directly from a home address
 *   mesh      a caller who dialled directly from the mesh or home
 *   public,   every caller whose way in is known
 *   over https
 *
 * The way in is what the hub's network policy says of the request (`describeClientNetwork`): the
 * value of a forwarding header never makes a caller one from home, and neither does an address that
 * stands for others (one of the hub itself, or its default gateway).
 */
import { isIP } from 'node:net'
import { isLocalOnlyHostname } from '@dominevo/server/system'
import {
  advertisedHubOrigins,
  type HubAddressBook,
  type HubProofVia,
  normalizeOrigin,
} from '@dominevo/types'
import type { AuthNetworkPolicy } from '../../auth/auth-network-policy.js'
import { ipClass } from '../../auth/ip-class.js'
import { type ClientRequest, describeClientNetwork } from '../trpc/client-ip.js'

export type AddressReach = 'home' | 'mesh' | 'public'

/** The names a mesh gives; no other host can have one. */
const MESH_NAME_SUFFIX = '.ts.net'

const MAY_PROVE: Readonly<Record<AddressReach, ReadonlySet<HubProofVia>>> = {
  home: new Set<HubProofVia>(['lan']),
  mesh: new Set<HubProofVia>(['lan', 'vpn']),
  public: new Set<HubProofVia>(['lan', 'vpn', 'proxy', 'other']),
}

/** The addresses that stand for others when a request comes from them. */
export interface HubPlaces {
  /** Of the hub itself. */
  readonly own: ReadonlySet<string>
  /** Of its default gateways. */
  readonly gateways: ReadonlySet<string>
}

export interface Arrival {
  /** `null`: the hub cannot tell. */
  readonly via: HubProofVia | null
  /** The peer stands for others: the gateway, or an address of the hub. */
  readonly sharedBy: 'gateway' | 'hub' | null
}

const UNTOLD: Arrival = { via: null, sharedBy: null }
const direct = (via: HubProofVia): Arrival => ({ via, sharedBy: null })

function nearArrival(ip: string, via: 'lan' | 'vpn', places: HubPlaces | null): Arrival {
  if (places === null) return UNTOLD
  if (places.gateways.has(ip)) return { via: 'other', sharedBy: 'gateway' }
  if (places.own.has(ip)) return { via: 'other', sharedBy: 'hub' }
  return direct(via)
}

/** How the caller arrived. While the `places` are not known (`null`), nobody is near. */
export function arrivalOf(
  request: ClientRequest | undefined,
  places: HubPlaces | null,
  network?: AuthNetworkPolicy,
): Arrival {
  const client = describeClientNetwork(request, network)
  if (client === null || client.ip === null) return UNTOLD
  if (client.via === 'proxy') return direct('proxy')
  switch (client.ipClass) {
    case 'lan':
    case 'vpn':
      return nearArrival(client.ip.toLowerCase(), client.ipClass, places)
    case 'remote':
      return direct('other')
    case 'unknown':
      return UNTOLD
  }
}

function reachOfIp(ip: string): AddressReach {
  const kind = ipClass(ip)
  if (kind === 'vpn') return 'mesh'
  if (kind === 'lan') return 'home'
  // 2000::/3 is the public part of IPv6; every other IPv6 address counts as home.
  return isIP(ip) === 6 && !/^[23]/.test(ip) ? 'home' : 'public'
}

/**
 * What kind of address `origin` is, or `null` when it is not one of the hub's own. Public is only what
 * is reached over https. A name does not say where it leads: it is public only when the hub's own
 * tunnel has it, or when the operator entered it. Whatever is neither public nor of the mesh counts as
 * one of the home.
 */
export function reachOfOwnAddress(book: HubAddressBook, origin: string): AddressReach | null {
  if (!advertisedHubOrigins(book).has(origin)) return null
  const { hostname: host, protocol } = new URL(origin)
  const publicReach = protocol === 'https:' ? 'public' : 'home'
  const ip = host.replace(/^\[|\]$/g, '')
  if (isIP(ip) !== 0) {
    const reach = reachOfIp(ip)
    return reach === 'public' ? publicReach : reach
  }
  const hostname = host.replace(/\.$/, '')
  if (isLocalOnlyHostname(hostname)) return 'home'
  const row = book.rows.find((entry) => normalizeOrigin(entry.baseUrl) === origin)
  if (row?.interfaceKind === 'vpn') return 'mesh'
  if (row?.kind === 'public') return publicReach
  if (hostname.endsWith(MESH_NAME_SUFFIX)) return 'mesh'
  const named = row !== undefined || book.roles.publicEndpoint.resolved === origin
  return named ? publicReach : 'home'
}

export type HubProofVerdict = 'prove' | 'not-my-address' | 'wrong-way-in'

/**
 * Whether the hub proves `origin` to a caller who came by `via`. Only a caller at home learns that an
 * address is not the hub's: to everybody else, one the hub has and one it has not are the same.
 */
export function judgeHubProof(
  book: HubAddressBook,
  origin: string,
  via: HubProofVia,
): HubProofVerdict {
  const reach = reachOfOwnAddress(book, origin)
  if (reach !== null && MAY_PROVE[reach].has(via)) return 'prove'
  return via === 'lan' ? 'not-my-address' : 'wrong-way-in'
}
