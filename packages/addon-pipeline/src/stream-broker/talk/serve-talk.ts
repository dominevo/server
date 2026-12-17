/**
 * Brings the watch talk plane up: the session store and the gated `talk` data plane.
 *
 * `viewer` access, `deviceExtension: true`, `deviceGate: 'talk'`: the hub asks `intercom` create
 * for the camera in the path on EVERY request, so a revoked grant or binding ends the talk at
 * its next chunk. A failure here is one logged line and no plane, never a broker that does not
 * start (as `serve-watch-live.ts`).
 */
import type { AddonDataPlane, IScopedLogger } from '@dominevo/types'
import { WATCH_TALK_PLANE_PREFIX, errMsg } from '@dominevo/types'

import { createTalkHandler } from './talk-handler.js'
import type { TalkLeases } from './talk-lease.js'
import { createTalkSessions, type TalkIntercomPort, type TalkSessions } from './talk-sessions.js'

export interface ServeTalkInput {
  readonly logger: IScopedLogger
  readonly dataPlane: Pick<AddonDataPlane, 'serve'> | undefined
  /** The bare addon id: the plane is reachable at `/addon/<id>/talk`. */
  readonly addonId: string
  readonly intercom: TalkIntercomPort
  readonly leases: TalkLeases
}

export async function serveTalk(input: ServeTalkInput): Promise<TalkSessions | null> {
  const { logger, dataPlane } = input
  if (dataPlane === undefined) {
    logger.warn('watch talk: this host has no data plane — the talk plane is not served')
    return null
  }
  const sessions = createTalkSessions({
    logger: logger.child('watch-talk'),
    intercom: input.intercom,
    leases: input.leases,
  })
  try {
    await dataPlane.serve({
      prefix: WATCH_TALK_PLANE_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      deviceGate: 'talk',
      handler: createTalkHandler({
        logger: logger.child('watch-talk'),
        sessions,
      }),
    })
    logger.info('watch talk: plane served', {
      meta: { prefix: `/addon/${input.addonId}/${WATCH_TALK_PLANE_PREFIX}` },
    })
    return sessions
  } catch (err) {
    logger.warn('watch talk: plane failed to serve', {
      meta: { error: errMsg(err) },
    })
    await sessions.dispose()
    return null
  }
}
