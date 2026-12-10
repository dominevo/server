import { randomUUID } from 'node:crypto'
import {
  BaseAddon,
  type AddonDataPlaneHandle,
  type AddonPageDeclaration,
  addonPagesSourceCapability,
  type IAddonPageProvider,
  NET_TOOLS_BROWSE_FEATURE,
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
import {
  createDownloadHandler,
  createUploadHandler,
  DOWNLOAD_PREFIX,
  UPLOAD_PREFIX,
} from './hub/files-data-plane.js'
import { createFilesProvider } from './hub/files-provider.js'
import { createHostsProvider } from './hub/hosts-provider.js'
import { createReachProvider } from './reach/reach-provider.js'
import { createReachPort } from './reach-port.js'

type NetToolsConfig = Readonly<Record<string, never>>

const HOSTS_STATE_KEY = 'hosts'
const KNOWN_HOSTS_STATE_KEY = 'knownHosts'

/** The admin page (Module Federation remote); mirrors `dominevo.addons[].pages` in package.json. */
const NET_TOOLS_PAGES: readonly AddonPageDeclaration[] = [
  {
    id: 'net-tools',
    label: 'Net tools',
    icon: 'network',
    path: '/addon/net-tools',
    remoteName: 'addon_net_tools_page',
    bundle: 'remoteEntry.js',
    section: 'connections',
  },
]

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

  private planes: readonly AddonDataPlaneHandle[] = []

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
    const files = createFilesProvider({
      registry,
      vault,
      ledger,
      reach,
      logger: logger.child('net-files'),
    })
    if (ctx.dataPlane) {
      const planeDeps = {
        files,
        peerBytes: ctx.peerBytes,
        ownNodeId,
        logger: logger.child('net-files'),
      }
      this.planes = [
        // Browsing is a feature a viewer may hold; writing is admin only.
        await ctx.dataPlane.serve({
          prefix: DOWNLOAD_PREFIX,
          access: 'authenticated',
          feature: NET_TOOLS_BROWSE_FEATURE,
          handler: createDownloadHandler(planeDeps),
        }),
        await ctx.dataPlane.serve({
          prefix: UPLOAD_PREFIX,
          access: 'admin',
          handler: createUploadHandler(planeDeps),
        }),
      ]
    } else {
      logger.warn('net-tools: no data plane available, downloads and uploads are disabled')
    }
    const pagesProvider: IAddonPageProvider = { id: 'net-tools', listPages: () => NET_TOOLS_PAGES }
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
        provider: files,
      },
      { capability: addonPagesSourceCapability, provider: pagesProvider },
    )
    return registrations
  }

  protected override async onShutdown(): Promise<void> {
    for (const plane of this.planes) {
      try {
        await plane.dispose()
      } catch (err) {
        this.ctx.logger.warn('net-tools: a data plane did not close cleanly', {
          meta: { detail: err instanceof Error ? err.message : String(err) },
        })
      }
    }
    this.planes = []
  }
}

export default NetToolsAddon
