/**
 * The session store of the watch live-image plane (planning#1282 P3b).
 *
 * A session is one watcher's claim on one camera picture: `(owner, device, client)` with a width,
 * a rate and a slot. Opening it takes ONE reference on the shared JPEG producer
 * (`acquireJpegFrames`, one ffmpeg child per `(device, slot, width, fps)` however many sessions),
 * and closing it releases that reference — by `DELETE`, by a newer session of the same client,
 * by a renegotiation, or by the idle TTL, which is the real close (a watch that goes to sleep
 * never says goodbye).
 *
 * Rules held here, so the HTTP edge stays a thin parser:
 *   - a sid is bound to its OWNER (the principal the hub authenticated) and to its camera: another
 *     principal or another camera presenting it is told the session is gone, as for an unknown sid;
 *   - a newer session of the same `(owner, device, client)` supersedes the older one, and a newer
 *     poll on one sid supersedes the parked one;
 *   - a sleeping battery camera is woken only by `intent: 'play'` (the admission lives in the
 *     broker; here `liveIntent` is the intent, and nothing else can set it);
 *   - capacity is bounded per camera, per owner and per node and refuses by name; a slot is
 *     RESERVED before the producer is awaited, so parallel opens cannot overshoot a bound;
 *   - the calls that replace a session's lease (renegotiate, reacquire) run one at a time per
 *     session, and a lease acquired for a session that closed meanwhile is released at once.
 */
import { randomBytes } from 'node:crypto'
import type {
  IScopedLogger,
  WatchLiveRenegotiation,
  WatchLiveSessionRequest,
} from '@dominevo/types'
import {
  type CamProfile,
  errMsg,
  snapWatchLiveFps,
  snapWatchLiveWidth,
  WATCH_LIVE_KEEPALIVE_MS,
} from '@dominevo/types'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../stream-broker/egress-transcode-manager.js'
import { JpegLiveRefusedError } from './jpeg-live-errors.js'
import {
  WATCH_LIVE_MAX_SESSIONS_PER_DEVICE,
  WATCH_LIVE_MAX_SESSIONS_PER_NODE,
  WATCH_LIVE_MAX_SESSIONS_PER_OWNER,
} from './jpeg-live-limits.js'

/** Why a poll was cut from outside: the handler answers each differently. */
export type PollCut = 'superseded-poll' | 'session-closed'

export type SessionCloseReason =
  | 'deleted'
  | 'idle'
  | 'superseded-session'
  | 'renegotiate-failed'
  | 'shutdown'

export interface WatchSession {
  readonly sid: string
  readonly deviceId: number
  readonly owner: string
  readonly client: string
  readonly intent: WatchLiveSessionRequest['intent']
  width: number
  fps: number
  slot: CamProfile
  lease: JpegFrameHandle
  readonly openedAt: number
  lastTouchAt: number
  /** The parked poll, if any. */
  poll: AbortController | null
  /** The tail of the calls that replace this session's lease: they never overlap. */
  busy: Promise<void>
}

export interface WatchLiveSessionsDeps {
  readonly logger: IScopedLogger
  readonly acquire: (request: JpegFrameRequest) => Promise<JpegFrameHandle>
  readonly release: (pipelineKey: string) => Promise<unknown>
  readonly now?: () => number
  /** A session untouched this long is closed. Defaults to the wire's `keepaliveMs`. */
  readonly idleMs?: number
  /** How often idle sessions are looked for. */
  readonly sweepMs?: number
  readonly maxPerDevice?: number
  readonly maxPerNode?: number
  readonly maxPerOwner?: number
  /** Told once when a session ends, whatever the reason (the audio token dies with it). */
  readonly onClosed?: (session: WatchSession) => void
}

export interface WatchLiveSessions {
  open(input: {
    readonly deviceId: number
    readonly owner: string
    readonly request: WatchLiveSessionRequest
  }): Promise<WatchSession>
  /** The live session `sid` of `owner` on `deviceId`, touched; `null` when there is none (idle-expired included). */
  get(sid: string, deviceId: number, owner: string): WatchSession | null
  /**
   * Whether `sid` is a live session of `deviceId`, WITHOUT counting the call as a keepalive: the
   * public audio plane reads it, and only a gated request (which the hub re-authorises) may
   * extend a session.
   */
  alive(sid: string, deviceId: number): boolean
  renegotiate(session: WatchSession, patch: WatchLiveRenegotiation): Promise<WatchSession>
  /** Replace a lease whose producer ended. Throws a refusal when the camera cannot be had. */
  reacquire(session: WatchSession): Promise<void>
  /** Park a poll on the session; a poll already parked is cut as superseded. */
  beginPoll(session: WatchSession): AbortController
  endPoll(session: WatchSession, poll: AbortController): void
  close(sid: string, why: SessionCloseReason): Promise<boolean>
  /** Sessions per camera, for the live-viewer roll-up. */
  deviceIds(): readonly number[]
  /** The open sessions of one camera, for the per-camera consumer list. */
  ofDevice(deviceId: number): readonly WatchSession[]
  size(): number
  dispose(): Promise<void>
}

function newSid(): string {
  return randomBytes(16).toString('hex')
}

export function createWatchLiveSessions(deps: WatchLiveSessionsDeps): WatchLiveSessions {
  const now = deps.now ?? Date.now
  const idleMs = deps.idleMs ?? WATCH_LIVE_KEEPALIVE_MS
  const sweepMs = deps.sweepMs ?? 5_000
  const maxPerDevice = deps.maxPerDevice ?? WATCH_LIVE_MAX_SESSIONS_PER_DEVICE
  const maxPerNode = deps.maxPerNode ?? WATCH_LIVE_MAX_SESSIONS_PER_NODE
  const maxPerOwner = deps.maxPerOwner ?? WATCH_LIVE_MAX_SESSIONS_PER_OWNER
  const sessions = new Map<string, WatchSession>()
  /** Slots an open has taken and is still awaiting the producer for. */
  const reserved = new Set<{ readonly deviceId: number; readonly owner: string }>()

  const serial = <T>(session: WatchSession, fn: () => Promise<T>): Promise<T> => {
    const run = session.busy.then(fn)
    session.busy = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const frameRequest = (
    deviceId: number,
    slot: CamProfile,
    width: number,
    fps: number,
    intent: WatchLiveSessionRequest['intent'],
  ): JpegFrameRequest => ({ deviceId, slot, width, fps, liveIntent: intent === 'play' })

  const releaseLease = async (deviceId: number, lease: JpegFrameHandle): Promise<void> => {
    try {
      await deps.release(lease.pipelineKey)
    } catch (err) {
      deps.logger.warn('watch live: releasing a lease failed', {
        tags: { deviceId },
        meta: { pipelineKey: lease.pipelineKey, error: errMsg(err) },
      })
    }
  }

  const close = async (sid: string, why: SessionCloseReason): Promise<boolean> => {
    const session = sessions.get(sid)
    if (session === undefined) return false
    sessions.delete(sid)
    session.poll?.abort('session-closed' satisfies PollCut)
    session.poll = null
    try {
      deps.onClosed?.(session)
    } catch (err) {
      deps.logger.warn('watch live: a session close hook failed', {
        tags: { deviceId: session.deviceId },
        meta: { sid, error: errMsg(err) },
      })
    }
    deps.logger.info('watch live: session closed', {
      tags: { deviceId: session.deviceId },
      meta: {
        sid,
        why,
        client: session.client,
        pipelineKey: session.lease.pipelineKey,
        openForMs: now() - session.openedAt,
      },
    })
    await releaseLease(session.deviceId, session.lease)
    return true
  }

  const sweep = (): void => {
    const cutoff = now() - idleMs
    for (const session of [...sessions.values()]) {
      // A parked poll is demand, however long ago it arrived.
      if (session.poll === null && session.lastTouchAt <= cutoff) void close(session.sid, 'idle')
    }
  }
  const timer = setInterval(sweep, sweepMs)
  timer.unref?.()

  const refuseCapacity = (deviceId: number, detail: string): JpegLiveRefusedError => {
    deps.logger.warn('watch live: refused — capacity', {
      tags: { deviceId },
      meta: { detail, sessions: sessions.size },
    })
    return new JpegLiveRefusedError(deviceId, 'capacity', detail)
  }

  return {
    async open({ deviceId, owner, request }) {
      const width = snapWatchLiveWidth(request.w)
      const fps = snapWatchLiveFps(request.fps)
      const live = [...sessions.values()]
      const sameClient = live.filter(
        (s) => s.deviceId === deviceId && s.owner === owner && s.client === request.client,
      )
      const held = [...reserved]
      const onDevice = live.filter((s) => s.deviceId === deviceId).length
      const onOwner = live.filter((s) => s.owner === owner).length
      const reservedOnDevice = held.filter((r) => r.deviceId === deviceId).length
      const reservedOnOwner = held.filter((r) => r.owner === owner).length
      // The sessions this one supersedes do not count against the bounds: they are about to go.
      if (onDevice + reservedOnDevice - sameClient.length >= maxPerDevice) {
        throw refuseCapacity(deviceId, `${String(maxPerDevice)} sessions on this camera`)
      }
      if (onOwner + reservedOnOwner - sameClient.length >= maxPerOwner) {
        throw refuseCapacity(deviceId, `${String(maxPerOwner)} sessions for this caller`)
      }
      if (live.length + held.length - sameClient.length >= maxPerNode) {
        throw refuseCapacity(deviceId, `${String(maxPerNode)} sessions on this node`)
      }
      const slot = { deviceId, owner }
      reserved.add(slot)
      let lease: JpegFrameHandle
      try {
        // Acquire BEFORE closing the older session of the same client, so a reconnect that lands
        // on the same key joins the running child instead of restarting it.
        lease = await deps.acquire(frameRequest(deviceId, request.slot, width, fps, request.intent))
      } finally {
        reserved.delete(slot)
      }
      const session: WatchSession = {
        sid: newSid(),
        deviceId,
        owner,
        client: request.client,
        intent: request.intent,
        width,
        fps,
        slot: request.slot,
        lease,
        openedAt: now(),
        lastTouchAt: now(),
        poll: null,
        busy: Promise.resolve(),
      }
      sessions.set(session.sid, session)
      deps.logger.info('watch live: session opened', {
        tags: { deviceId },
        meta: {
          sid: session.sid,
          client: request.client,
          intent: request.intent,
          width,
          fps,
          slot: request.slot,
          pipelineKey: lease.pipelineKey,
          supersedes: sameClient.length,
        },
      })
      for (const older of sameClient) await close(older.sid, 'superseded-session')
      return session
    },

    get(sid, deviceId, owner) {
      const session = sessions.get(sid)
      if (session === undefined || session.deviceId !== deviceId || session.owner !== owner) {
        return null
      }
      if (session.poll === null && now() - session.lastTouchAt > idleMs) {
        void close(sid, 'idle')
        return null
      }
      session.lastTouchAt = now()
      return session
    },

    alive(sid, deviceId) {
      const session = sessions.get(sid)
      if (session === undefined || session.deviceId !== deviceId) return false
      if (session.poll === null && now() - session.lastTouchAt > idleMs) {
        void close(sid, 'idle')
        return false
      }
      return true
    },

    renegotiate(session, patch) {
      return serial(session, async () => {
        const width = patch.w === undefined ? session.width : snapWatchLiveWidth(patch.w)
        const fps = patch.fps === undefined ? session.fps : snapWatchLiveFps(patch.fps)
        const slot = patch.slot ?? session.slot
        if (width === session.width && fps === session.fps && slot === session.slot) return session
        const next = await deps.acquire(
          frameRequest(session.deviceId, slot, width, fps, session.intent),
        )
        if (sessions.get(session.sid) !== session) {
          // Closed while the producer was awaited: its lease was released with it.
          await releaseLease(session.deviceId, next)
          return session
        }
        const previous = session.lease
        session.width = width
        session.fps = fps
        session.slot = slot
        session.lease = next
        deps.logger.info('watch live: session renegotiated', {
          tags: { deviceId: session.deviceId },
          meta: { sid: session.sid, width, fps, slot, pipelineKey: next.pipelineKey },
        })
        await releaseLease(session.deviceId, previous)
        return session
      })
    },

    reacquire(session) {
      return serial(session, async () => {
        const dead = session.lease
        // A call ahead of this one already replaced the producer: nothing left to do.
        if (dead.plane.ended === null) return
        const next = await deps.acquire(
          frameRequest(session.deviceId, session.slot, session.width, session.fps, session.intent),
        )
        if (sessions.get(session.sid) !== session) {
          await releaseLease(session.deviceId, next)
          return
        }
        session.lease = next
        deps.logger.info('watch live: producer replaced', {
          tags: { deviceId: session.deviceId },
          meta: { sid: session.sid, pipelineKey: next.pipelineKey, ended: dead.plane.ended },
        })
        await releaseLease(session.deviceId, dead)
      })
    },

    beginPoll(session) {
      session.poll?.abort('superseded-poll' satisfies PollCut)
      const poll = new AbortController()
      session.poll = poll
      return poll
    },

    endPoll(session, poll) {
      if (session.poll === poll) session.poll = null
      session.lastTouchAt = now()
    },

    close,

    deviceIds: () => [...sessions.values()].map((s) => s.deviceId),
    ofDevice: (deviceId) => [...sessions.values()].filter((s) => s.deviceId === deviceId),
    size: () => sessions.size,

    async dispose() {
      clearInterval(timer)
      await Promise.all([...sessions.keys()].map((sid) => close(sid, 'shutdown')))
    },
  }
}
