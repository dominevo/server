/**
 * Artifacts — the protected artifact store (planning#1259, `docs/architecture/artifacts.md`).
 *
 * Hub-only, in its own runner. Keeps immutable image bodies under its data dir
 * (`<addon data dir>/bytes/<id>`) and one row per body in the settings database
 * through `ctx.records`; serves the one read route and the upload route on the hub's data plane.
 */
import { join } from 'node:path'
import {
  type AddonInitResult,
  ARTIFACT_PLANE_PREFIX,
  artifactsCapability,
  BaseAddon,
  errMsg,
} from '@dominevo/types'
import { createArtifactPlaneHandler } from './artifact-plane.js'
import { createArtifactsProvider } from './artifact-provider.js'
import { artifactRecordKinds } from './artifact-records.js'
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
    const service = new ArtifactService({
      files: new ArtifactFiles(join(this.ctx.dataDir, 'bytes')),
      rows: records.kind(artifactRecordKinds.artifacts),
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
      await dataPlane.serve({
        prefix: ARTIFACT_PLANE_PREFIX,
        access: 'viewer',
        // A phone's notification extension fetches an artifact with its device credential
        // (planning#1285); the plane reads for it and refuses its upload.
        deviceExtension: true,
        handler: createArtifactPlaneHandler({ service, tickets, logger: logger.child('plane') }),
      })
    }
    const provider = createArtifactsProvider({
      service,
      tickets,
      logger: logger.child('artifacts'),
      peerBytes: this.ctx.peerBytes,
    })
    logger.info('artifacts started')
    return { providers: [{ capability: artifactsCapability, provider }] }
  }
}

export default ArtifactsAddon
