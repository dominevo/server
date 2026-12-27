import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type AddonDataPlaneHandle,
  type AddonPageDeclaration,
  addonPagesSourceCapability,
  appSourceCapability,
  BaseAddon,
  EventCategory,
  type IAddonPageProvider,
  type IAppSourceProvider,
  netFilesCapability,
  netHostsCapability,
  netReachCapability,
  type ProviderRegistration,
} from '@dominevo/types'
import { z } from 'zod'
import { buildApp, PLUGIN_HOST_API } from './app-source.js'
import { createHostRegistry } from './hosts/host-registry.js'
import {
  createIdentityVault,
  IDENTITIES_STATE_KEY,
  IDENTITY_SECRET_PATHS,
  type StoredIdentity,
  StoredIdentitySchema,
} from './hosts/identity-vault.js'
import {
  chooseMigrationOwner,
  claimUnownedRecords,
  countUnowned,
  ownedView,
  type OwnershipCells,
  StoredHostSchema,
  type StoredHost,
  StoredKnownHostSchema,
  type StoredKnownHost,
} from './hosts/ownership-migration.js'
import { createTrustLedger } from './hosts/trust-ledger.js'
import { serveFilePlanes } from './hub/files-data-plane.js'
import { createFilesProvider, createRouteResolver } from './hub/files-provider.js'
import { createHostsProvider } from './hub/hosts-provider.js'
import { serveTerminalPlane, type TerminalService } from './hub/terminal.js'
import { createReachProvider } from './reach/reach-provider.js'
import { createShareBackendRegistry, sftpShareBackend } from './reach/share-backend.js'
import { createSmbShareBackend } from './reach/smb.js'
import {
  SMB_WORKER_SCRIPT,
  createSmbRuntime,
  resolveSmbPythonDir,
  runPythonProcess,
} from './reach/smb-prepare.js'
import { createSmbWorker } from './reach/smb-worker.js'
import { createReachPort } from './reach-port.js'
import { netToolsRecordKinds } from './transfers/record-kinds.js'
import { createTransferEngine, type TransferEngine } from './transfers/transfer-engine.js'
import { createTransferStore } from './transfers/transfer-store.js'
import { readAppEntry } from '@dominevo/types/node'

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

const NO_HOSTS: readonly StoredHost[] = []
const NO_KNOWN_HOSTS: readonly StoredKnownHost[] = []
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
  private transfers: TransferEngine | null = null

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const ctx = this.ctx
    const logger = ctx.logger
    const raw = ctx.kernel?.localNodeId ?? ctx.id
    const ownNodeId = raw.includes('/') ? (raw.split('/')[0] ?? raw) : raw

    // The SMB client is prepared off the init path: a pip failure is an `unavailable` advert
    // with its cause, never a runner that does not start. The backend joins the registry only
    // once it is ready, so an unserved SMB share is refused by name until then.
    const backends = createShareBackendRegistry([sftpShareBackend])
    const pythonDir = resolveSmbPythonDir()
    const smb = createSmbRuntime({
      prepare: {
        deps: ctx.deps,
        logger: logger.child('net-smb'),
        pythonDir,
        runPython: runPythonProcess,
      },
      onReady: (python) => {
        if (python === null || pythonDir === null) backends.unregister('smb')
        else
          backends.register(
            createSmbShareBackend(
              createSmbWorker({
                pythonPath: python,
                scriptPath: join(pythonDir, SMB_WORKER_SCRIPT),
              }),
            ),
          )
      },
    })
    void smb.start()
    const registrations: ProviderRegistration[] = [
      {
        capability: netReachCapability,
        provider: createReachProvider({
          logger: logger.child('net-reach'),
          peerBytes: ctx.peerBytes,
          nodeId: ownNodeId,
          nodeStreams: ctx.nodeStreams,
          backends,
          backendStates: () => [
            { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' },
            smb.advert(),
          ],
          retryBackend: async (protocol) => {
            if (protocol === 'smb') void smb.retry()
          },
        }),
      },
    ]
    if (ownNodeId !== 'hub') return registrations

    // Read with the tolerant (pre-ownership) shapes, served through an owned-only view.
    const cells: OwnershipCells = {
      hosts: this.state(HOSTS_STATE_KEY, z.array(StoredHostSchema).readonly(), NO_HOSTS),
      identities: this.state(
        IDENTITIES_STATE_KEY,
        z.array(StoredIdentitySchema).readonly(),
        NO_IDENTITIES,
      ),
      knownHosts: this.state(
        KNOWN_HOSTS_STATE_KEY,
        z.array(StoredKnownHostSchema).readonly(),
        NO_KNOWN_HOSTS,
      ),
    }
    await this.claimLegacyRecords(cells)
    const registry = createHostRegistry({
      hosts: ownedView(cells.hosts),
      now: Date.now,
      newId: randomUUID,
    })
    const vault = createIdentityVault({
      identities: ownedView(cells.identities),
      newId: randomUUID,
    })
    const ledger = createTrustLedger({
      knownHosts: ownedView(cells.knownHosts),
      now: Date.now,
    })
    const reach = createReachPort(ctx.api, logger.child('net-reach'))
    const records = ctx.records
    if (records === undefined) throw new Error('net-tools needs ctx.records on the hub')
    await records.declare(netToolsRecordKinds)
    const router = createRouteResolver({ registry, vault, ledger })
    const transferLogger = logger.child('net-transfer')
    const engine = createTransferEngine({
      store: createTransferStore(records),
      router,
      reach,
      pipe: {
        reach,
        peerBytes: ctx.peerBytes,
        nodeStreams: ctx.nodeStreams,
        ownNodeId,
        logger: transferLogger,
      },
      nodeOf: async (owner, hostId) => (await registry.get(owner, hostId))?.reachNodeId ?? null,
      logger: transferLogger,
      emitChanged: (jobId, rev) => {
        ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'addon', id: ctx.id },
          category: EventCategory.NetTransferChanged,
          data: { jobId, rev },
        })
      },
    })
    this.transfers = engine
    await engine.reconcile()
    const files = createFilesProvider({
      registry,
      vault,
      ledger,
      reach,
      router,
      transfers: engine,
      logger: logger.child('net-files'),
    })
    let shells: TerminalService | undefined
    if (ctx.dataPlane) {
      this.planes = await serveFilePlanes(ctx.dataPlane, {
        files,
        peerBytes: ctx.peerBytes,
        nodeStreams: ctx.nodeStreams,
        ownNodeId,
        logger: logger.child('net-files'),
      })
      const terminal = await serveTerminalPlane(ctx.dataPlane, {
        registry,
        vault,
        ledger,
        ownNodeId,
        reach,
        nodeStreams: ctx.nodeStreams,
        logger: logger.child('net-terminal'),
      })
      this.terminals = terminal.service
      shells = terminal.service
      this.planes = [...this.planes, terminal.handle]
    } else {
      logger.warn('net-tools: no data plane available, downloads and uploads are disabled')
    }
    const pagesProvider: IAddonPageProvider = {
      id: 'net-tools',
      listPages: () => NET_TOOLS_PAGES,
    }
    registrations.push(
      {
        capability: netHostsCapability,
        provider: createHostsProvider({
          ...(shells !== undefined ? { shells } : {}),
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

  /**
   * Every record created before ownership becomes the break-glass (else earliest) administrator's
   * (D1170). Runs only when a row has no owner; a failure leaves the rows invisible (fail closed)
   * and is retried at the next start.
   */
  private async claimLegacyRecords(cells: OwnershipCells): Promise<void> {
    const logger = this.ctx.logger
    if ((await countUnowned(cells)) === 0) return
    try {
      const users = await this.ctx.api.userManagement.listUsers.query()
      const owner = chooseMigrationOwner(users)
      if (owner === null) {
        logger.warn(
          'net-tools: records without an owner stay hidden, no enabled administrator exists',
        )
        return
      }
      await claimUnownedRecords(cells, owner, logger)
    } catch (err) {
      logger.warn(
        'net-tools: ownership migration did not run, records without an owner stay hidden',
        {
          meta: { detail: err instanceof Error ? err.message : String(err) },
        },
      )
    }
  }

  /** The Net tools app in the shell drawer: declared only when the plugin bundle is built. */
  private buildAppsProvider(): IAppSourceProvider {
    return {
      listApps: async () => buildApp(readAppEntry(PACKAGE_DIR, 'dist/rn-app', PLUGIN_HOST_API)),
    }
  }

  protected override async onShutdown(): Promise<void> {
    this.transfers?.dispose()
    this.transfers = null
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
