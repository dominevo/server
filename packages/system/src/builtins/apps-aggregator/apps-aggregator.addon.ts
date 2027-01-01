/**
 * Apps Aggregator — hub-local builtin that owns the singleton `apps` cap (D1096).
 *
 * Walks every `app-source` (collection) provider, stamps each app with the
 * provider's addon id and the digests of its files (D1297), and filters by the
 * caller's role. The shell reads it; no app id is spelled anywhere else.
 */
import { readFile } from 'node:fs/promises'
import {
  type ArtifactImageRef,
  BaseAddon,
  appsCapability,
  auditSourceCapability,
  type AppDeclaration,
  type AppInfo,
  type AppNavBadge,
  type IAppsAggregatorProvider,
  type IAuditSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { installedCatalogLookup, nodeAppBuildVerifier } from '@dominevo/types/node'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'
import { aggregateApps, appSourcesOf, APPS_PER_SOURCE_TIMEOUT_MS } from './aggregate-apps.js'
import { AppAssetStamper } from './app-asset-stamper.js'
import { AppFaces } from './app-face.js'
import { renderAppFaceImage } from './app-face-image.js'
import { AuthorKeyMemory, type AuthorKeyStoreRead } from './author-key-memory.js'

interface RosterEntry {
  readonly name: string
  readonly version: string
  readonly color: string | undefined
}

export class AppsAggregatorAddon extends BaseAddon {
  readonly id = 'apps-aggregator'

  /** Last good declarations per source, the fallback for a transient failure. */
  private readonly lastGood = new Map<string, readonly AppDeclaration[]>()

  constructor() {
    super({})
  }

  /** What the hub's addon roster says of each addon; empty when it cannot be read. */
  private async roster(): Promise<ReadonlyMap<string, RosterEntry>> {
    try {
      const roster = await this.ctx.api.addons.list.query({})
      return new Map(
        roster.map(({ manifest }) => [
          manifest.id,
          {
            name: manifest.packageName,
            version: manifest.packageVersion,
            color: manifest.color,
          },
        ]),
      )
    } catch (error) {
      this.ctx.logger.warn('addon roster unavailable, apps carry no package name or version', {
        meta: {
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return new Map()
    }
  }

  /** The apps one addon declares itself: its live answer, else its last good one. */
  private async appsOf(addonId: string): Promise<readonly AppDeclaration[]> {
    const sources = appSourcesOf(this.capabilities).filter((source) => source.id === addonId)
    const settled = await settleSourcesWithTimeout<AppDeclaration>(
      sources.map((source) => [source.id, () => Promise.resolve(source.listApps())] as const),
      APPS_PER_SOURCE_TIMEOUT_MS,
    )
    for (const [, result] of settled) if (result.ok) return result.value
    return this.lastGood.get(addonId) ?? []
  }

  /** Store the picture of an app as the only one of its record; the same picture keeps its id. */
  private async keepFace(record: string, png: Buffer): Promise<ArtifactImageRef> {
    const { peerBytes, api } = this.ctx
    if (peerBytes === undefined) throw new Error('no peer bytes on this host')
    const owner = { addonId: this.id, kind: 'app-face', recordId: record }
    const offered = await peerBytes.offerBuffer({
      bytes: png,
      contentType: 'image/png',
      label: 'app face',
    })
    if (offered.kind !== 'ticket') throw new Error(`offer refused: ${offered.code}`)
    const stored = await api.artifacts.importTicket.mutate({
      owner,
      read: { kind: 'signed-in' },
      createdBy: this.id,
      ticket: offered.ticket,
    })
    if (!stored.ok) throw new Error(`not stored: ${stored.reason}`)
    const { id, sha256 } = stored.artifact
    const before = (await api.artifacts.listOwned.query({ owner })).find(
      (row) => row.state === 'committed' && row.sha256 === sha256,
    )
    // A phone keeps the picture by its id: the same one after a restart is not fetched again.
    const artifactId = before?.id ?? id
    await api.artifacts.setOwned.mutate({ owner, ids: [artifactId] })
    return { artifactId }
  }

  /** One key of this addon's store, three-way: a failed read is never an empty memory (D651). */
  private async readStoreKey(key: string): Promise<AuthorKeyStoreRead> {
    const read = await this.readStoredGlobalKey(key)
    if (read.kind !== 'unreadable') return read
    return { kind: 'unreadable', reason: read.error ?? read.reason }
  }

  private async readAsset(addonId: string, asset: string): Promise<Buffer | null> {
    const file = this.ctx.kernel.addonAssetFile?.(addonId, asset) ?? null
    return file === null ? null : readFile(file)
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const faces = new AppFaces({
      logger: this.ctx.logger,
      appsOf: (addonId) => this.appsOf(addonId),
      colorOf: async (addonId) => (await this.roster()).get(addonId)?.color,
      lookup: (language) => installedCatalogLookup(language),
      readAsset: (addonId, asset) => this.readAsset(addonId, asset),
      render: renderAppFaceImage,
      keep: (record, png) => this.keepFace(record, png),
    })
    const { addonAssetFile, addonAssetDigest } = this.ctx.kernel
    const assets = new AppAssetStamper({
      logger: this.ctx.logger,
      fileOf: (addonId, asset) => addonAssetFile?.(addonId, asset) ?? null,
      digestOf: async (file) => {
        if (addonAssetDigest === undefined) throw new Error('no asset digests on this host')
        return addonAssetDigest(file)
      },
    })
    const authorKeys = new AuthorKeyMemory({
      logger: this.ctx.logger,
      verifier: nodeAppBuildVerifier,
      read: (key) => this.readStoreKey(key),
      write: async (patch) => {
        const { settings } = this.ctx
        if (settings === undefined) throw new Error('no settings store on this host')
        await settings.writeAddonStore({ ...patch })
      },
    })
    /** The cap admits administrators only; the memory is not changed for anybody else. */
    const administrator = (caller: {
      readonly userId: string
      readonly isAdmin: boolean
    }): string => {
      if (!caller.isAdmin) throw new Error('only an administrator changes an author key')
      return caller.userId
    }
    const provider: IAppsAggregatorProvider = {
      listApps: async (input): Promise<readonly AppInfo[]> => {
        const sources = appSourcesOf(this.capabilities)
        const roster = await this.roster()
        let declared: readonly AppInfo[] = []
        const apps = await aggregateApps(
          sources,
          input.caller,
          this.ctx.logger,
          this.lastGood,
          (addonId) => roster.get(addonId),
          (all) => {
            declared = all
          },
        )
        // After `lastGood`: a snapshot must never bring back the digest of an older file.
        // The author's key is judged on those digests, so it comes after them.
        // The memory reads every declaration, so what waits does not depend on who asks.
        return authorKeys.stamp(await assets.stamp(apps), await assets.stamp(declared))
      },
      listAuthorKeys: () => authorKeys.list(),
      acceptAuthorKey: ({ packageName, fingerprint, caller }) =>
        authorKeys.accept({ packageName, fingerprint, userId: administrator(caller) }),
      forgetAuthorKey: ({ packageName, caller }) =>
        authorKeys.forget({ packageName, userId: administrator(caller) }),
      faceOf: (query) => faces.faceOf(query),
      // Badges follow after the shell lands (D1096); an honest empty answer.
      getNavBadges: async (): Promise<Record<string, AppNavBadge>> => ({}),
    }
    this.ctx.logger.info('Initialized — aggregating app-source providers')
    const auditSource: IAuditSourceProvider = {
      listAudit: (query) => authorKeys.listAudit(query),
    }
    return [
      { capability: appsCapability, provider },
      { capability: auditSourceCapability, provider: auditSource },
    ]
  }
}

export default AppsAggregatorAddon
