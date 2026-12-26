/**
 * `auth.getHubAddresses` (public): the hub's origins by kind, for a client that
 * has one address and wants to know the others. The kinds come from the SAME
 * derivation the mDNS TXT publishes (`hubOriginsOfBook`), read from the
 * `local-network` roles: never an env var, never a ranking done here.
 *
 * The LAN origins, and with them the hub id and version, are private-network
 * facts: they are answered only to a caller the hub can PROVE is on the LAN
 * (`isLanCaller`), so a caller on the public tunnel learns the public origins
 * and nothing else. Every field the hub does not know is `null` (or empty),
 * never a made-up value (D393).
 */
import { hubOriginsOfBook } from '@dominevo/server/system'
import type { PublicHubAddresses, HubAddressBook, ILocalNetworkProvider } from '@dominevo/types'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { ClientAddress } from '../../auth/client-address.js'
import { ipClass } from '../../auth/ip-class.js'

/**
 * Is the caller provably on the LAN? Only when the address is known, classifies
 * `lan`, and was either the socket peer itself (no proxy in between) or named by
 * a forwarding header of a TRUSTED proxy. A trusted proxy that forwarded nothing,
 * and any proxy the hub does not know, resolves to its own (LAN/loopback) address:
 * that says nothing about the real caller, so it is refused. So is a chain with any hop that is
 * not a LAN address. A `vpn` address (Tailscale) is not LAN.
 */
export function isLanCaller(address: ClientAddress): boolean {
  if (address.ip === null || ipClass(address.ip) !== 'lan') return false
  return !address.viaProxy || (address.ip !== address.peer && address.lanHops)
}

export interface HubIdentity {
  readonly hubId: string | null
  readonly version: string | null
}

export interface HubAddressesDeps {
  readonly localNetwork: () => Pick<ILocalNetworkProvider, 'getAddresses'> | null
  readonly identity: () => HubIdentity
  readonly logger?: IScopedLogger
}

const NOTHING_KNOWN: PublicHubAddresses = {
  hubId: null,
  version: null,
  lanHttps: null,
  lanHttp: null,
  public: null,
  publicOthers: [],
}

/** The address book, or null when `local-network` is not up or its read failed (logged). */
async function readBook(deps: HubAddressesDeps): Promise<HubAddressBook | null> {
  const provider = deps.localNetwork()
  if (provider === null) return null
  try {
    return await provider.getAddresses({ scheme: 'https' })
  } catch (err: unknown) {
    deps.logger?.warn('hub addresses: local-network answered with an error', {
      meta: { error: errMsg(err) },
    })
    return null
  }
}

/** `fromLan`: the request came from a private/LAN address (never assumed when unknown). */
export async function readHubAddresses(
  deps: HubAddressesDeps,
  fromLan: boolean,
): Promise<PublicHubAddresses> {
  const identity = fromLan ? deps.identity() : { hubId: null, version: null }
  const book = await readBook(deps)
  if (book === null) return { ...NOTHING_KNOWN, ...identity }
  const origins = hubOriginsOfBook(book)
  return {
    ...identity,
    lanHttps: fromLan ? origins.lanHttps : null,
    lanHttp: fromLan ? origins.lanHttp : null,
    public: origins.public,
    publicOthers: [...origins.publicOthers],
  }
}
