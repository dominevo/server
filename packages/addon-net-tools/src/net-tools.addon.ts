import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  type AddonDataPlaneHandle,
  type AddonPageDeclaration,
  addonPagesSourceCapability,
  appSourceCapability,
  BaseAddon,
  type IAddonPageProvider,
  type IAppSourceProvider,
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
import { buildApp } from './app-source.js'
import { createHostRegistry } from './hosts/host-registry.js'
import {
  createIdentityVault,
  IDENTITIES_STATE_KEY,
  IDENTITY_SECRET_PATHS,
  type StoredIdentity,
  StoredIdentitySchema,
} from './hosts/identity-vault.js'
import { createTrustLedger } from './hosts/trust-ledger.js'
import { serveFilePlanes } from './hub/files-data-plane.js'
import { createFilesProvider } from './hub/files-provider.js'
import { createHostsProvider } from './hub/hosts-provider.js'
import { serveTerminalPlane, type TerminalService } from './hub/terminal.js'
import { createReachProvider } from './reach/reach-provider.js'
import { createReachPort } from './reach-port.js'
import { readPluginVersion } from './rn-app/plugin-version.js'

/** The package root (`dist/..`). The build is ESM (`"type": "module"`), where `__dirname` does not exist. */
const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url))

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
 * Net tools (planning#966, D1156). Runs on every node: each registers the
 * `net-reach` connector, and the hub alone also keeps the registry (`net-hosts`)
 * and serves browsing (`net-files`). An agent stores nothing.
 */
export class NetToolsAddon extends BaseAddon<NetToolsConfig> {
  /** Identity secrets live in the keychain; the state rows hold markers (D787). */
  protected override readonly secretStatePaths = IDENTITY_SECRET_PATHS

  private planes: readonly AddonDataPlaneHandle[] = []
  private terminals: TerminalService | null = null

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
      this.planes = await serveFilePlanes(ctx.dataPlane, {
        files,
        peerBytes: ctx.peerBytes,
        ownNodeId,
        logger: logger.child('net-files'),
      })
      const terminal = await serveTerminalPlane(ctx.dataPlane, {
        registry,
        vault,
        ledger,
        ownNodeId,
        logger: logger.child('net-terminal'),
      })
      this.terminals = terminal.service
      this.planes = [...this.planes, terminal.handle]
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
      { capability: appSourceCapability, provider: this.buildAppsProvider() },
    )
    return registrations
  }

  /** The Net tools app in the shell drawer: declared only when the plugin bundle is built. */
  private buildAppsProvider(): IAppSourceProvider {
    return {
      listApps: async () => buildApp(readPluginVersion(PACKAGE_DIR)),
    }
  }

  protected override async onShutdown(): Promise<void> {
    this.terminals?.closeAll()
    this.terminals = null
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
