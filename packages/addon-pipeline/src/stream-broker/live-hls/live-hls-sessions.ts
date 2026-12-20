/**
 * The session store of the LL-HLS planes (planning#1359 P3).
 *
 * A session is one viewer's claim on one camera's remux: `(owner, device, client)` with a stream
 * profile and an intent. Opening it takes ONE lease on the shared producer
 * (`live-hls-producers.ts`, one ffmpeg copy-remux per camera x profile however many sessions);
 * closing it releases that lease, and the producer stops `idleStopMs` after the last one.
 *
 * The token that authorises the PUBLIC media plane lives here, and only here:
 *   - 192 random bits, bound to the sid and the camera;
 *   - it dies with the session (delete, idle expiry, supersede, shutdown): there is no second
 *     table to forget to clean;
 *   - {@link LiveHlsSessions.byToken} only READS that the session is alive. The media plane is
 *     public, so nothing it serves may extend a session: only {@link LiveHlsSessions.get} (the
 *     gated `PATCH`, which the hub re-authorises on every call) is a keepalive. A viewer whose
 *     access was revoked stops sending it, and the token dies `keepaliveMs` later.
 *
 * Capacity is bounded per camera, per owner and per node and refuses by name; a slot is RESERVED
 * before the producer is awaited, so parallel opens cannot overshoot a bound.
 */
import { randomBytes } from 'node:crypto'
import type {
  CamProfile,
  IScopedLogger,
  LiveHlsIntent,
  LiveHlsSessionRequest,
} from '@dominevo/types'
import { errMsg, LIVE_HLS_DEFAULT_PROFILE, LIVE_HLS_KEEPALIVE_MS } from '@dominevo/types'

import { JpegLiveRefusedError } from '../jpeg-live/jpeg-live-errors.js'
import {
  WATCH_LIVE_MAX_SESSIONS_PER_DEVICE,
  WATCH_LIVE_MAX_SESSIONS_PER_NODE,
  WATCH_LIVE_MAX_SESSIONS_PER_OWNER,
} from '../jpeg-live/jpeg-live-limits.js'
import type { LiveHlsLease, LiveHlsProducers } from './live-hls-producers.js'

export type LiveHlsCloseReason = 'deleted' | 'idle' | 'superseded-session' | 'shutdown'

export interface LiveHlsViewerSession {
  readonly sid: string
  /** The credential of the media plane. Never logged. */
  readonly token: string
  readonly deviceId: number
  readonly owner: string
  readonly client: string
  readonly intent: LiveHlsIntent
  readonly profile: CamProfile
  readonly lease: LiveHlsLease
  readonly openedAt: number
  lastTouchAt: number
}

export interface LiveHlsSessionsDeps {
  readonly logger: IScopedLogger
  readonly producers: Pick<LiveHlsProducers, 'acquire'>
  readonly now?: () => number
  /** A session not kept alive this long is closed. Defaults to the wire's `keepaliveMs`. */
  readonly idleMs?: number
  readonly sweepMs?: number
  readonly maxPerDevice?: number
  readonly maxPerOwner?: number
  readonly maxPerNode?: number
}

export interface LiveHlsSessions {
  open(input: {
    readonly deviceId: number
    readonly owner: string
    /** `profile` absent = {@link LIVE_HLS_DEFAULT_PROFILE}. */
    readonly request: LiveHlsSessionRequest
  }): Promise<LiveHlsViewerSession>
  /** The live session `sid` of `owner` on `deviceId`, touched (the keepalive); `null` when there is none. */
  get(sid: string, deviceId: number, owner: string): LiveHlsViewerSession | null
  /** The session a media token belongs to, WITHOUT touching it; `null` once it has died. */
  byToken(token: string, deviceId: number): LiveHlsViewerSession | null
  close(sid: string, why: LiveHlsCloseReason): Promise<boolean>
  size(): number
  dispose(): Promise<void>
}

export const LIVE_HLS_MAX_SESSIONS_PER_DEVICE = WATCH_LIVE_MAX_SESSIONS_PER_DEVICE
export const LIVE_HLS_MAX_SESSIONS_PER_OWNER = WATCH_LIVE_MAX_SESSIONS_PER_OWNER
export const LIVE_HLS_MAX_SESSIONS_PER_NODE = WATCH_LIVE_MAX_SESSIONS_PER_NODE

export function createLiveHlsSessions(deps: LiveHlsSessionsDeps): LiveHlsSessions {
  const now = deps.now ?? Date.now
  const idleMs = deps.idleMs ?? LIVE_HLS_KEEPALIVE_MS
  const maxPerDevice = deps.maxPerDevice ?? LIVE_HLS_MAX_SESSIONS_PER_DEVICE
  const maxPerOwner = deps.maxPerOwner ?? LIVE_HLS_MAX_SESSIONS_PER_OWNER
  const maxPerNode = deps.maxPerNode ?? LIVE_HLS_MAX_SESSIONS_PER_NODE
  const bySid = new Map<string, LiveHlsViewerSession>()
  const byTokenIndex = new Map<string, LiveHlsViewerSession>()
  const reserved = new Set<{ readonly deviceId: number; readonly owner: string }>()

  const close = async (sid: string, why: LiveHlsCloseReason): Promise<boolean> => {
    const session = bySid.get(sid)
    if (session === undefined) return false
    bySid.delete(sid)
    byTokenIndex.delete(session.token)
    deps.logger.info('live hls: session closed', {
      tags: { deviceId: session.deviceId },
      meta: { sid, why, client: session.client, openForMs: now() - session.openedAt },
    })
    try {
      session.lease.release()
    } catch (err) {
      deps.logger.warn('live hls: releasing a lease failed', {
        tags: { deviceId: session.deviceId },
        meta: { sid, error: errMsg(err) },
      })
    }
    return true
  }

  const expired = (session: LiveHlsViewerSession): boolean => now() - session.lastTouchAt > idleMs

  const sweep = (): void => {
    for (const session of [...bySid.values()]) {
      if (expired(session)) void close(session.sid, 'idle')
    }
  }
  const timer = setInterval(sweep, deps.sweepMs ?? 5_000)
  timer.unref?.()

  const refuseCapacity = (deviceId: number, detail: string): JpegLiveRefusedError => {
    deps.logger.warn('live hls: refused — capacity', {
      tags: { deviceId },
      meta: { detail, sessions: bySid.size },
    })
    return new JpegLiveRefusedError(deviceId, 'capacity', detail)
  }

  let disposed = false

  const refuseShuttingDown = (deviceId: number): JpegLiveRefusedError => {
    deps.logger.warn('live hls: refused — shutting down', { tags: { deviceId } })
    return new JpegLiveRefusedError(deviceId, 'source-unavailable', 'live hls is shutting down')
  }

  return {
    async open({ deviceId, owner, request }) {
      if (disposed) throw refuseShuttingDown(deviceId)
      const profile = request.profile ?? LIVE_HLS_DEFAULT_PROFILE
      const live = [...bySid.values()]
      const sameClient = live.filter(
        (s) => s.deviceId === deviceId && s.owner === owner && s.client === request.client,
      )
      const held = [...reserved]
      const onDevice = live.filter((s) => s.deviceId === deviceId).length
      const onOwner = live.filter((s) => s.owner === owner).length
      const heldOnDevice = held.filter((r) => r.deviceId === deviceId).length
      const heldOnOwner = held.filter((r) => r.owner === owner).length
      // The sessions this one supersedes do not count against the bounds: they are about to go.
      if (onDevice + heldOnDevice - sameClient.length >= maxPerDevice) {
        throw refuseCapacity(deviceId, `${String(maxPerDevice)} sessions on this camera`)
      }
      if (onOwner + heldOnOwner - sameClient.length >= maxPerOwner) {
        throw refuseCapacity(deviceId, `${String(maxPerOwner)} sessions for this caller`)
      }
      if (live.length + held.length - sameClient.length >= maxPerNode) {
        throw refuseCapacity(deviceId, `${String(maxPerNode)} sessions on this node`)
      }
      const slot = { deviceId, owner }
      reserved.add(slot)
      let lease: LiveHlsLease
      try {
        // Acquire BEFORE closing the older session of the same client, so a reconnect lands on
        // the running remux instead of restarting it.
        lease = await deps.producers.acquire(deviceId, profile, request.intent)
      } finally {
        reserved.delete(slot)
      }
      if (disposed) {
        // dispose() ran while the producer was starting: nothing owns this lease any more.
        lease.release()
        throw refuseShuttingDown(deviceId)
      }
      const session: LiveHlsViewerSession = {
        sid: randomBytes(16).toString('hex'),
        token: randomBytes(24).toString('base64url'),
        deviceId,
        owner,
        client: request.client,
        intent: request.intent,
        profile,
        lease,
        openedAt: now(),
        lastTouchAt: now(),
      }
      bySid.set(session.sid, session)
      byTokenIndex.set(session.token, session)
      deps.logger.info('live hls: session opened', {
        tags: { deviceId },
        meta: {
          sid: session.sid,
          client: request.client,
          intent: request.intent,
          profile,
          supersedes: sameClient.length,
        },
      })
      for (const older of sameClient) await close(older.sid, 'superseded-session')
      return session
    },

    get(sid, deviceId, owner) {
      const session = bySid.get(sid)
      if (session === undefined || session.deviceId !== deviceId || session.owner !== owner) {
        return null
      }
      if (expired(session)) {
        void close(sid, 'idle')
        return null
      }
      session.lastTouchAt = now()
      return session
    },

    byToken(token, deviceId) {
      const session = byTokenIndex.get(token)
      if (session === undefined || session.deviceId !== deviceId) return null
      if (expired(session)) {
        void close(session.sid, 'idle')
        return null
      }
      return session
    },

    close,
    size: () => bySid.size,

    async dispose() {
      disposed = true
      clearInterval(timer)
      await Promise.all([...bySid.keys()].map((sid) => close(sid, 'shutdown')))
    },
  }
}
