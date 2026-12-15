/**
 * Brings the JPEG live plane up: the signing secret, the public `jpeg` data
 * plane, and the grant minter the `getJpegLiveGrant` cap method answers with.
 *
 * Kept out of `addon.ts` so the wiring is a function a spec can drive with a
 * fake data plane, and so a failure here is ONE logged line and a refused
 * grant — never a stream-broker that does not start.
 */
import { randomUUID } from 'node:crypto'
import type { AddonDataPlane, DataPlaneHandler, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type { JpegLiveGrant, JpegLiveGrantRequest } from '@dominevo/types'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../stream-broker/egress-transcode-manager.js'
import { createJpegLiveGrantMinter } from './jpeg-live-grant.js'
import { createJpegLiveHandler, type JpegLiveHandler } from './jpeg-live-handler.js'

/** The addon's durable state handle for the secret. */
export interface JpegSecretState {
  get(): Promise<string>
  set(value: string): Promise<void>
}

/** What the plane needs from the broker manager. */
export interface JpegLiveManagerPort {
  acquireJpegFrames(request: JpegFrameRequest): Promise<JpegFrameHandle>
  releaseEgressTranscode(input: { pipelineKey: string }): Promise<unknown>
  setJpegLiveGrantMinter(
    mint: ((input: JpegLiveGrantRequest) => Promise<JpegLiveGrant>) | null,
  ): void
}

export interface ServeJpegLiveInput {
  readonly logger: IScopedLogger
  readonly dataPlane: Pick<AddonDataPlane, 'serve'> | undefined
  /** The bare addon id: the plane is reachable at `/addon/<id>/jpeg`. */
  readonly addonId: string
  readonly secretState: JpegSecretState
  readonly manager: JpegLiveManagerPort
}

export const JPEG_LIVE_PLANE_PREFIX = 'jpeg'

/**
 * Mint-once-and-persist the signing secret. `null` when it cannot be
 * ESTABLISHED: a secret held only in memory would invalidate every outstanding
 * link on restart, so no plane is better than one whose links die unpredictably.
 * A `null` is never cached — the next call tries again.
 */
export function createJpegSecretProvider(
  state: JpegSecretState,
  logger: IScopedLogger,
): () => Promise<string | null> {
  let cached: string | null = null
  let inflight: Promise<string | null> | null = null

  const establish = async (): Promise<string | null> => {
    try {
      const stored = await state.get()
      if (stored !== '') return stored
      const minted = randomUUID().replace(/-/g, '')
      await state.set(minted)
      // The read-back is the gate: a store that did not take the write must not
      // be signed with.
      const confirmed = await state.get()
      if (confirmed !== minted) {
        logger.warn('jpeg live: signing secret did not persist — the plane is deferred', {
          meta: { confirmedEmpty: confirmed === '' },
        })
        return null
      }
      return minted
    } catch (err) {
      logger.warn('jpeg live: could not establish the signing secret', {
        meta: { error: errMsg(err) },
      })
      return null
    }
  }

  return async () => {
    if (cached !== null) return cached
    // Single-flight: concurrent first calls share ONE mint, or two of them
    // would each write a secret and sign with the loser's.
    inflight ??= establish().finally(() => {
      inflight = null
    })
    const secret = await inflight
    if (secret !== null) cached = secret
    return secret
  }
}

export async function serveJpegLive(input: ServeJpegLiveInput): Promise<JpegLiveHandler | null> {
  const { logger, dataPlane, manager } = input
  if (dataPlane === undefined) {
    logger.warn('jpeg live: this host has no data plane — grants will be refused')
    return null
  }
  try {
    const secret = createJpegSecretProvider(input.secretState, logger)
    const live = createJpegLiveHandler({
      logger: logger.child('jpeg-live'),
      secret,
      acquire: (request) => manager.acquireJpegFrames(request),
      release: (pipelineKey) => manager.releaseEgressTranscode({ pipelineKey }),
    })
    const handler: DataPlaneHandler = live.handler
    // `public`: the link's signature is the authorisation, so a watch or a
    // notification extension holds no session. Nothing but the signed claims
    // is read from the query, and a link cannot name a battery wake it was not
    // minted with.
    await dataPlane.serve({ prefix: JPEG_LIVE_PLANE_PREFIX, access: 'public', handler })
    manager.setJpegLiveGrantMinter(
      createJpegLiveGrantMinter({
        secret,
        routePrefix: `/addon/${input.addonId}/${JPEG_LIVE_PLANE_PREFIX}`,
      }),
    )
    logger.info('jpeg live: plane served', {
      meta: { prefix: `/addon/${input.addonId}/${JPEG_LIVE_PLANE_PREFIX}` },
    })
    return live
  } catch (err) {
    logger.warn('jpeg live: plane failed to serve — grants will be refused', {
      meta: { error: errMsg(err) },
    })
    manager.setJpegLiveGrantMinter(null)
    return null
  }
}
