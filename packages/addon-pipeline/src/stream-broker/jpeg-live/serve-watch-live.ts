/**
 * Brings the watch live-image plane up: the session store, the gated `live` data plane and the
 * per-camera viewer tally the manager rolls up.
 *
 * The plane is `viewer` access with `deviceExtension: true` and `deviceGate: 'live-media'`: the
 * hub runs the WebRTC live-view check for the camera in the path on EVERY request, so a revoked
 * session, grant or device binding ends the watch at its next poll. Kept out of `addon.ts` so
 * the wiring is a function a spec can drive with a fake data plane; a failure here is one logged
 * line and no plane, never a stream-broker that does not start.
 */
import type { AddonDataPlane, IScopedLogger } from '@dominevo/types'
import { WATCH_LIVE_PLANE_PREFIX, errMsg } from '@dominevo/types'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../stream-broker/egress-transcode-manager.js'
import { watchSessionViewerCounts } from '../live-viewers.js'
import type { ViewerCounts } from '../live-viewers.js'
import { createWatchLiveHandler } from './watch-live-handler.js'
import { createWatchLiveSessions, type WatchLiveSessions } from './watch-live-sessions.js'

/** What the plane needs from the broker manager. */
export interface WatchLiveManagerPort {
  /** The picture, produced here or relayed from the node that holds the camera's source. */
  acquireWatchFrames(request: JpegFrameRequest): Promise<JpegFrameHandle>
  releaseWatchFrames(pipelineKey: string): Promise<unknown>
  setWatchViewerCounts(counts: (() => ViewerCounts) | null): void
}

export interface ServeWatchLiveInput {
  readonly logger: IScopedLogger
  readonly dataPlane: Pick<AddonDataPlane, 'serve'> | undefined
  /** The bare addon id: the plane is reachable at `/addon/<id>/live`. */
  readonly addonId: string
  readonly manager: WatchLiveManagerPort
}

export async function serveWatchLive(
  input: ServeWatchLiveInput,
): Promise<WatchLiveSessions | null> {
  const { logger, dataPlane, manager } = input
  if (dataPlane === undefined) {
    logger.warn('watch live: this host has no data plane — the live plane is not served')
    return null
  }
  const sessions = createWatchLiveSessions({
    logger: logger.child('watch-live'),
    acquire: (request) => manager.acquireWatchFrames(request),
    release: (pipelineKey) => manager.releaseWatchFrames(pipelineKey),
  })
  try {
    await dataPlane.serve({
      prefix: WATCH_LIVE_PLANE_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      deviceGate: 'live-media',
      handler: createWatchLiveHandler({ logger: logger.child('watch-live'), sessions }),
    })
    manager.setWatchViewerCounts(() => watchSessionViewerCounts(sessions.deviceIds()))
    logger.info('watch live: plane served', {
      meta: { prefix: `/addon/${input.addonId}/${WATCH_LIVE_PLANE_PREFIX}` },
    })
    return sessions
  } catch (err) {
    logger.warn('watch live: plane failed to serve', { meta: { error: errMsg(err) } })
    manager.setWatchViewerCounts(null)
    await sessions.dispose()
    return null
  }
}
