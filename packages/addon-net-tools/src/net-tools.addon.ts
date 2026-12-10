import { randomUUID } from 'node:crypto'
import {
  BaseAddon,
  type NetHost,
  NetHostSchema,
  type NetKnownHost,
  NetKnownHostSchema,
  netFilesCapability,
  netHostsCapability,
  netReachCapability,
  type ProviderRegistration,
} from '@dominevo/types'
import { z } from 'zod'
import { createHostRegistry } from './hosts/host-registry.js'
import {
  createIdentityVault,
  IDENTITIES_STATE_KEY,
  IDENTITY_SECRET_PATHS,
  type StoredIdentity,
  StoredIdentitySchema,
} from './hosts/identity-vault.js'
import { createTrustLedger } from './hosts/trust-ledger.js'
import { createFilesProvider } from './hub/files-provider.js'
import { createHostsProvider } from './hub/hosts-provider.js'
import { createReachProvider } from './reach/reach-provider.js'
import { createReachPort } from './reach-port.js'

type NetToolsConfig = Readonly<Record<string, never>>

const HOSTS_STATE_KEY = 'hosts'
const KNOWN_HOSTS_STATE_KEY = 'knownHosts'

const NO_HOSTS: readonly NetHost[] = []
const NO_KNOWN_HOSTS: readonly NetKnownHost[] = []
const NO_IDENTITIES: readonly StoredIdentity[] = []

/**
 * Net tools (planning#966, D1155). Runs on every node: each registers the
 * `net-reach` connector, and the hub alone also keeps the registry (`net-hosts`)
 * and serves browsing (`net-files`). An agent stores nothing.
 */
export class NetToolsAddon extends BaseAddon<NetToolsConfig> {
  /** Identity secrets live in the keychain; the state rows hold markers (D787). */
  protected override readonly secretStatePaths = IDENTITY_SECRET_PATHS

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const ctx = this.ctx
    const logger = ctx.logger
    const raw = ctx.kernel?.localNodeId ?? ctx.id
    const ownNodeId = raw.includes('/') ? (raw.split('/')[0] ?? raw) : raw

    const registrations: ProviderRegistration[] = [
      {
        capability: netReachCapability,
        provider: createReachProvider({
          logger: logger.child('net-reach'),
          peerBytes: ctx.peerBytes,
        }),
      },
    ]
    if (ownNodeId !== 'hub') return registrations

    const registry = createHostRegistry({
      hosts: this.state(HOSTS_STATE_KEY, z.array(NetHostSchema).readonly(), NO_HOSTS),
      now: Date.now,
      newId: randomUUID,
    })
    const vault = createIdentityVault({
      identities: this.state(
        IDENTITIES_STATE_KEY,
        z.array(StoredIdentitySchema).readonly(),
        NO_IDENTITIES,
      ),
      newId: randomUUID,
    })
    const ledger = createTrustLedger({
      knownHosts: this.state(
        KNOWN_HOSTS_STATE_KEY,
        z.array(NetKnownHostSchema).readonly(),
        NO_KNOWN_HOSTS,
      ),
      now: Date.now,
    })
    const reach = createReachPort(ctx.api)
    registrations.push(
      {
        capability: netHostsCapability,
        provider: createHostsProvider({
          registry,
          vault,
          ledger,
          reach,
          logger: logger.child('net-hosts'),
        }),
      },
      {
        capability: netFilesCapability,
        provider: createFilesProvider({
          registry,
          vault,
          ledger,
          reach,
          logger: logger.child('net-files'),
        }),
      },
    )
    return registrations
  }
}

export default NetToolsAddon
