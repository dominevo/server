/**
 * Artifacts — the protected artifact store (planning#1259, `docs/architecture/artifacts.md`).
 *
 * Hub-only, in its own runner. Keeps immutable `config` image bodies under its data dir
 * (`<addon data dir>/bytes/<id>`), `media` bodies on the `artifacts` storage class
 * (`<root>/<deviceId>/store/<id>`), and one row per body in the settings database
 * through `ctx.records`; serves the one read route and the upload route on the hub's data plane.
 */
import { join } from 'node:path'
import {
  type AddonInitResult,
  ARTIFACT_LINK_PLANE_PREFIX,
  ARTIFACT_PLANE_PREFIX,
  artifactsCapability,
  BaseAddon,
  deviceRemovalHookCapability,
  errMsg,
} from '@dominevo/types'
import { ArtifactMediaFiles } from './artifact-media-files.js'
import { createArtifactPlane } from './artifact-plane.js'
import { createArtifactsProvider } from './artifact-provider.js'
import { artifactRecordKinds } from './artifact-records.js'
import { armArtifactRemovalReconcile, createArtifactRemovalHook } from './artifact-removal-hook.js'
import { ArtifactService } from './artifact-service.js'
import { ArtifactFiles } from './artifact-store.js'
import { ArtifactUploadTickets } from './artifact-tickets.js'

/** How often the store looks for staged bodies nobody committed. */
const SWEEP_INTERVAL_MS = 10 * 60 * 1000

export class ArtifactsAddon extends BaseAddon<Record<string, unknown>> {
  readonly id: string = 'artifacts'

  private timer: ReturnType<typeof setInterval> | null = null

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const { records, logger, dataPlane } = this.ctx
    if (records === undefined) throw new Error('artifacts needs ctx.records on the hub')
    await records.declare(artifactRecordKinds)
    // The `media` bodies live on the hub's `artifacts` storage class, resolved through the storage
    // capability on every use (the root differs per node and may be repointed); never the data dir.
    const api = this.ctx.api
    const media = new ArtifactMediaFiles({
      resolveRoot: () => api.storage.resolve.query({ location: 'artifacts', relativePath: '' }),
    })
    const service = new ArtifactService({
      files: new ArtifactFiles(join(this.ctx.dataDir, 'bytes')),
      media,
      rows: records.kind(artifactRecordKinds.artifacts),
      links: records.kind(artifactRecordKinds['artifact-links']),
      reservations: records.kind(artifactRecordKinds['artifact-reservations']),
      now: () => Date.now(),
      logger: logger.child('artifacts'),
    })
    const tickets = new ArtifactUploadTickets(() => Date.now())
    const pass = (): void => {
      void service.sweepStaged().catch((err: unknown) => {
        logger.warn('artifacts: staged sweep failed', { meta: { error: errMsg(err) } })
      })
    }
    pass()
    this.timer = setInterval(pass, SWEEP_INTERVAL_MS)
    this.timer.unref?.()
    this.ctx.addDisposer(async () => {
      if (this.timer !== null) clearInterval(this.timer)
      this.timer = null
    })

    if (dataPlane === undefined) {
      logger.warn('artifacts: no data plane, artifacts cannot be read or uploaded over HTTP')
    } else {
      const plane = createArtifactPlane({ service, tickets, logger: logger.child('plane') })
      await dataPlane.serve({
        prefix: ARTIFACT_PLANE_PREFIX,
        access: 'viewer',
        // A phone's notification extension fetches an artifact with its device credential
        // (planning#1285); the plane reads for it and refuses its upload.
        deviceExtension: true,
        handler: plane.handler,
      })
      // A minted link: the ticket is the credential, there is no session (planning#1404).
      await dataPlane.serve({
        prefix: ARTIFACT_LINK_PLANE_PREFIX,
        access: 'public',
        handler: plane.linkHandler,
      })
    }
    const provider = createArtifactsProvider({
      service,
      tickets,
      logger: logger.child('artifacts'),
      peerBytes: this.ctx.peerBytes,
      media,
      publicOrigin: async () =>
        (await api.localNetwork.getAddresses.query()).roles.publicEndpoint.resolved,
      isDeviceDeleted: async (deviceId) => {
        try {
          const gone = await api.deviceManager.listDeletedSince.query({ sinceMs: 0 })
          return gone.some((tombstone) => tombstone.deviceId === deviceId)
        } catch (err: unknown) {
          logger.warn('artifact media import: tombstones unreadable, the import proceeds', {
            tags: { deviceId },
            meta: { error: err instanceof Error ? err.message : String(err) },
          })
          return false
        }
      },
    })
    const removalHook = createArtifactRemovalHook(service)
    this.ctx.addDisposer(armArtifactRemovalReconcile(api, logger, removalHook))
    logger.info('artifacts started')
    return {
      providers: [
        { capability: artifactsCapability, provider },
        { capability: deviceRemovalHookCapability, provider: removalHook },
      ],
    }
  }
}

export default ArtifactsAddon
