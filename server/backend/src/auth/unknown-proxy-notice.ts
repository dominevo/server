/**
 * Says ONCE per peer that requests arrive through a proxy the hub does not know
 * (D1276), and what to configure. The same facts per request would be a flood,
 * and silence would leave an operator whose own proxy is not listed wondering
 * why the second factor is asked at home.
 *
 * Bounded: any host that can reach the port can write a forwarding header. A
 * private address has its own allowance, so strangers on public addresses never
 * use up the line about a proxy on the home network.
 *
 * One of the hub's own addresses is a tunnel or a proxy on this machine, never
 * an address to list: a tunnel addon that forwards to loopback is what it needs.
 */
import type { IScopedLogger } from '@dominevo/types'
import { readOwnAddresses } from './client-address.js'
import { ipClass } from './ip-class.js'

export const MAX_NOTICED_PEERS = 64

export type UnknownProxyNotice = (peer: string) => void

function unknownProxyText(peer: string): string {
  return (
    `Requests from ${peer} carry a forwarding header, but ${peer} is not a reverse proxy this ` +
    'hub knows. They are treated as coming from outside the home network: a trusted network ' +
    'does not skip the second factor for them, and their real client address is not known. ' +
    `If ${peer} is your own reverse proxy, add it to "Trusted reverse proxies" on the ` +
    'Authentication page and have it send X-Forwarded-For. Do not add it if devices ' +
    'that connect directly show the same address (the gateway of a container network does ' +
    'that), or if you do not recognise it. This is said once per address.'
  )
}

function ownAddressText(peer: string): string {
  return (
    `Requests carry a forwarding header and come from ${peer}, but ${peer} is one of this hub's ` +
    'own addresses: a tunnel or a proxy on this machine relays them. They are treated as coming ' +
    'from outside the home network. Update the tunnel addon: the current one reaches the hub on ' +
    '127.0.0.1, which the hub knows. A proxy of your own on this machine should do the same. ' +
    'Do not add this address to "Trusted reverse proxies". This is said once per address.'
  )
}

export function createUnknownProxyNotice(
  logger: Pick<IScopedLogger, 'warn'>,
  ownAddresses: () => ReadonlySet<string> = readOwnAddresses,
): UnknownProxyNotice {
  const noticed = { near: new Set<string>(), far: new Set<string>() }
  return (peer) => {
    const seen = ipClass(peer) === 'remote' ? noticed.far : noticed.near
    if (seen.has(peer) || seen.size >= MAX_NOTICED_PEERS) return
    seen.add(peer)
    if (ownAddresses().has(peer)) logger.warn(ownAddressText(peer), { meta: { peer } })
    else logger.warn(unknownProxyText(peer), { meta: { peer, setting: 'auth.trustedProxies' } })
    if (seen.size === MAX_NOTICED_PEERS) {
      logger.warn('Too many unknown proxies: further addresses of this kind are not named', {
        meta: { limit: MAX_NOTICED_PEERS, lastPeer: peer },
      })
    }
  }
}
