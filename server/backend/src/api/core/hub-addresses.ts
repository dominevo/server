/**
 * `auth.getHubAddresses` (public): the hub's origins by kind, for a client that
 * has one address and wants to know the others. The kinds come from the SAME
 * derivation the mDNS TXT publishes (`hubOriginsOfBook`), read from the
 * `local-network` roles: never an env var, never a ranking done here.
 *
 * The LAN origins are private-network facts: they are answered only when the
 * request itself came from a private/LAN address, so a caller on the public
 * tunnel learns the public origins and nothing about the LAN. Every field the
 * hub does not know is `null` (or empty), never a made-up value (D393).
 */
import { hubOriginsOfBook } from '@dominevo/server/system'
import type { PublicHubAddresses, HubAddressBook, ILocalNetworkProvider } from '@dominevo/types'
import { errMsg, type IScopedLogger } from '@dominevo/types'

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
  const identity = deps.identity()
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
