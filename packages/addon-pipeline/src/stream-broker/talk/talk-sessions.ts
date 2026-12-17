/**
 * The watch talk sessions of the stream-broker (planning#1282 P3e-1; wire in `@dominevo/types`
 * `watch-talk-protocol`).
 *
 * One session is one watch talking through one camera's speaker. It holds the camera's talk lease
 * (`talk-lease.ts`) from open to end, opens the camera's talk session through the intercom cap
 * and pushes each audio chunk in seq order. It ends exactly once, by DELETE, by the 60 s hard
 * stop, by 5 s without audio or by shutdown, and every end calls `endTalkSession` once.
 *
 * Audio chunks may arrive out of order (two POSTs in flight): a chunk AHEAD of the next expected
 * seq waits `reorderHoldMs` for the gap, then everything held is pushed in seq order. A seq not
 * above the highest already pushed is dropped (and does not reset the idle timer).
 * The first chunk of a session goes straight out, whatever its seq. Every provider await
 * is bounded (`providerTimeoutMs`) and the lease is released in a `finally`, so a hung camera
 * cannot hold it forever.
 */
import { randomBytes } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import {
  WATCH_TALK_IDLE_MS,
  WATCH_TALK_MAX_MS,
  WATCH_TALK_REORDER_HOLD_MS,
  WATCH_TALK_SAMPLE_RATE,
  errMsg,
} from '@dominevo/types'

import { decodeUlawToS16le } from './g711-ulaw.js'
import { TALK_BUSY_DEFAULT_RETRY_S, type TalkLeases } from './talk-lease.js'

/** The slice of `ctx.api.intercom` the plane drives. */
export interface TalkIntercomStatus {
  readonly talking: boolean
  readonly ability: { readonly codecs: readonly string[] } | null
}

export interface TalkPushFrame {
  readonly deviceId: number
  readonly audioBase64: string
  readonly codec: 'g711ulaw' | 's16le'
  readonly sampleRate: number
  readonly channels: 1
  readonly sequenceNumber: number
}

export interface TalkIntercomPort {
  /** Does the camera have an `intercom` binding at all (D13)? Throws when that cannot be read. */
  hasIntercom(deviceId: number): Promise<boolean>
  /** `null` when the camera has no readable intercom status; throws when the provider is down. */
  getStatus(deviceId: number): Promise<TalkIntercomStatus | null>
  startTalkSession(deviceId: number): Promise<void>
  pushTalkAudio(frame: TalkPushFrame): Promise<{ accepted: boolean }>
  endTalkSession(deviceId: number): Promise<void>
}

export type TalkRefusalReason = 'busy' | 'talk-unsupported' | 'source-unavailable'

export class TalkOpenRefusedError extends Error {
  constructor(
    readonly reason: TalkRefusalReason,
    readonly retryAfterS: number | undefined,
    detail: string,
  ) {
    super(detail)
    this.name = 'TalkOpenRefusedError'
  }
}

export type TalkEndReason = 'deleted' | 'hard-stop' | 'idle' | 'shutdown'

export type TalkAudioOutcome = 'queued' | 'held' | 'stale'

export interface TalkSession {
  readonly sid: string
  readonly deviceId: number
  readonly owner: string
  readonly startedAt: number
  /** `g711ulaw` when the camera accepts it, else the broker decodes to `s16le`. */
  readonly wireCodec: 'g711ulaw' | 's16le'
}

export interface TalkSessionsDeps {
  readonly logger: IScopedLogger
  readonly intercom: TalkIntercomPort
  readonly leases: TalkLeases
  readonly now?: () => number
  readonly maxMs?: number
  readonly idleMs?: number
  readonly reorderHoldMs?: number
  /** The bound on every provider await (default 5 s). */
  readonly providerTimeoutMs?: number
  /** How long a camera may report `talking` before the report is called latched (default: the hard stop plus 30 s). */
  readonly latchedTalkingMs?: number
}

/** A camera's own `talking` flag lags the end we just sent; a report this soon after is ours. */
const TALKING_SETTLE_MS = 5_000
const DEFAULT_PROVIDER_TIMEOUT_MS = 5_000
/** Longer than the 60 s hard stop: a flag still up after that is not a talk of ours. */
const DEFAULT_LATCHED_TALKING_MS = WATCH_TALK_MAX_MS + 30_000

interface Live extends TalkSession {
  readonly hardTimer: NodeJS.Timeout
  idleTimer: NodeJS.Timeout | null
  holdTimer: NodeJS.Timeout | null
  /** The highest seq queued for the camera, -1 until the first flush. */
  highest: number
  readonly pending: Map<number, Buffer>
  /** The camera pushes, one after another. */
  chain: Promise<void>
  pushed: number
  dropped: number
  ended: boolean
}

export interface TalkSessions {
  open(input: {
    readonly deviceId: number
    readonly owner: string
    readonly sid: string | null
  }): Promise<TalkSession>
  /** The live session `sid` of `owner` on `deviceId`, or `null` (unknown, ended, someone else's). */
  find(deviceId: number, sid: string, owner: string): TalkSession | null
  audio(session: TalkSession, seq: number, body: Buffer): TalkAudioOutcome
  close(session: TalkSession, reason: TalkEndReason): Promise<void>
  dispose(): Promise<void>
}

export function createTalkSessions(deps: TalkSessionsDeps): TalkSessions {
  const now = deps.now ?? Date.now
  const maxMs = deps.maxMs ?? WATCH_TALK_MAX_MS
  const idleMs = deps.idleMs ?? WATCH_TALK_IDLE_MS
  const holdMs = deps.reorderHoldMs ?? WATCH_TALK_REORDER_HOLD_MS
  const providerTimeoutMs = deps.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS
  const latchedMs = deps.latchedTalkingMs ?? DEFAULT_LATCHED_TALKING_MS
  const { logger, intercom, leases } = deps
  const sessions = new Map<number, Live>()
  /** When a camera was first seen `talking` in an unbroken run of reports. */
  const talkingSince = new Map<number, number>()
  /** When our own session on a camera last ended. */
  const endedAt = new Map<number, number>()
  const opening = new Set<Promise<unknown>>()
  let disposed = false

  /** A provider call that cannot hold a lease forever: rejects after `providerTimeoutMs`. */
  const bounded = <T>(call: Promise<T>, what: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${what} timed out after ${providerTimeoutMs} ms`)),
        providerTimeoutMs,
      )
      timer.unref?.()
      call.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (err: unknown) => {
          clearTimeout(timer)
          reject(err)
        },
      )
    })

  const pushOne = (live: Live, seq: number, chunk: Buffer): Promise<void> => {
    live.chain = live.chain.then(async () => {
      if (live.ended) {
        live.dropped += 1
        return
      }
      const wire = live.wireCodec === 'g711ulaw' ? chunk : decodeUlawToS16le(chunk)
      try {
        const result = await bounded(
          intercom.pushTalkAudio({
            deviceId: live.deviceId,
            audioBase64: wire.toString('base64'),
            codec: live.wireCodec,
            sampleRate: WATCH_TALK_SAMPLE_RATE,
            channels: 1,
            sequenceNumber: seq,
          }),
          'pushTalkAudio',
        )
        if (result.accepted) {
          live.pushed += 1
        } else {
          live.dropped += 1
          logger.debug('watch talk: the camera did not accept a chunk', {
            tags: { deviceId: live.deviceId },
            meta: { sid: live.sid, seq },
          })
        }
      } catch (err) {
        live.dropped += 1
        logger.warn('watch talk: pushTalkAudio failed — chunk dropped', {
          tags: { deviceId: live.deviceId },
          meta: { sid: live.sid, seq, error: errMsg(err) },
        })
      }
    })
    return live.chain
  }

  /** Queues everything held, in seq order, and moves `highest` to the last. */
  const flushPending = (live: Live): void => {
    if (live.holdTimer !== null) {
      clearTimeout(live.holdTimer)
      live.holdTimer = null
    }
    const seqs = [...live.pending.keys()].sort((a, b) => a - b)
    for (const seq of seqs) {
      const chunk = live.pending.get(seq)
      live.pending.delete(seq)
      if (chunk === undefined) continue
      live.highest = seq
      void pushOne(live, seq, chunk)
    }
  }

  const armHold = (live: Live): void => {
    if (live.holdTimer !== null || live.pending.size === 0) return
    live.holdTimer = setTimeout(() => {
      live.holdTimer = null
      if (live.ended) return
      logger.debug('watch talk: a gap in the chunk sequence did not fill — pushing what is held', {
        tags: { deviceId: live.deviceId },
        meta: { sid: live.sid, held: live.pending.size },
      })
      flushPending(live)
    }, holdMs)
    live.holdTimer.unref?.()
  }

  const drainContiguous = (live: Live): void => {
    for (;;) {
      const next = live.highest + 1
      const chunk = live.pending.get(next)
      if (chunk === undefined) break
      live.pending.delete(next)
      live.highest = next
      void pushOne(live, next, chunk)
    }
    if (live.pending.size === 0 && live.holdTimer !== null) {
      clearTimeout(live.holdTimer)
      live.holdTimer = null
    } else {
      armHold(live)
    }
  }

  const end = async (live: Live, reason: TalkEndReason): Promise<void> => {
    if (live.ended) return
    live.ended = true
    clearTimeout(live.hardTimer)
    if (live.idleTimer !== null) clearTimeout(live.idleTimer)
    if (live.holdTimer !== null) clearTimeout(live.holdTimer)
    if (sessions.get(live.deviceId) === live) sessions.delete(live.deviceId)
    const heldDropped = live.pending.size
    live.pending.clear()
    live.dropped += heldDropped
    try {
      await bounded(live.chain, 'pending pushes').catch(() => undefined)
      try {
        await bounded(intercom.endTalkSession(live.deviceId), 'endTalkSession')
      } catch (err) {
        logger.warn('watch talk: endTalkSession failed', {
          tags: { deviceId: live.deviceId },
          meta: { sid: live.sid, error: errMsg(err) },
        })
      }
    } finally {
      endedAt.set(live.deviceId, now())
      leases.release(live.deviceId, 'watch')
    }
    logger.info('watch talk: session ended', {
      tags: { deviceId: live.deviceId },
      meta: {
        sid: live.sid,
        reason,
        durationMs: now() - live.startedAt,
        pushed: live.pushed,
        dropped: live.dropped,
        heldDropped,
      },
    })
  }

  const armIdle = (live: Live): NodeJS.Timeout => {
    const timer = setTimeout(() => void end(live, 'idle'), idleMs)
    timer.unref?.()
    return timer
  }

  /** Reads the camera's talk state; throws a refusal when it must not be opened. */
  const checkCamera = async (
    deviceId: number,
  ): Promise<{ readonly wireCodec: 'g711ulaw' | 's16le' }> => {
    let bound: boolean
    try {
      bound = await bounded(intercom.hasIntercom(deviceId), 'hasIntercom')
    } catch (err) {
      logger.warn('watch talk: the intercom binding could not be read', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      throw new TalkOpenRefusedError('source-unavailable', 5, 'intercom binding unreadable')
    }
    if (!bound) {
      logger.info('watch talk: the camera has no intercom binding', { tags: { deviceId } })
      throw new TalkOpenRefusedError('talk-unsupported', undefined, 'no intercom binding')
    }
    let status: TalkIntercomStatus | null
    try {
      status = await bounded(intercom.getStatus(deviceId), 'getStatus')
    } catch (err) {
      logger.warn('watch talk: the intercom status could not be read', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      throw new TalkOpenRefusedError('source-unavailable', 5, 'intercom status unavailable')
    }
    if (status?.talking === true) {
      const at = now()
      const since = talkingSince.get(deviceId) ?? at
      talkingSince.set(deviceId, since)
      const ours = at - (endedAt.get(deviceId) ?? Number.NEGATIVE_INFINITY) < TALKING_SETTLE_MS
      if (ours) {
        logger.debug('watch talk: talking still reported right after our own end — ignored', {
          tags: { deviceId },
        })
      } else if (at - since > latchedMs) {
        logger.warn(
          'watch talk: the camera has reported talking for too long — taking it as latched',
          {
            tags: { deviceId },
            meta: { reportedForMs: at - since },
          },
        )
      } else {
        logger.info('watch talk: refused, the camera reports talking', { tags: { deviceId } })
        throw new TalkOpenRefusedError('busy', TALK_BUSY_DEFAULT_RETRY_S, 'camera is talking')
      }
    } else if (status !== null) {
      talkingSince.delete(deviceId)
    }
    return {
      wireCodec: status?.ability?.codecs.includes('g711ulaw') === true ? 'g711ulaw' : 's16le',
    }
  }

  const endCameraBestEffort = async (deviceId: number): Promise<void> => {
    try {
      await bounded(intercom.endTalkSession(deviceId), 'endTalkSession')
    } catch (err) {
      logger.warn('watch talk: endTalkSession failed after an open that did not finish', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
    }
  }

  const openSession = async (deviceId: number, owner: string, startedAt: number): Promise<Live> => {
    const { wireCodec } = await checkCamera(deviceId)
    try {
      await bounded(intercom.startTalkSession(deviceId), 'startTalkSession')
    } catch (err) {
      logger.warn('watch talk: startTalkSession failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      // A timed-out start may still land at the camera: end it so the speaker is not left open.
      await endCameraBestEffort(deviceId)
      throw new TalkOpenRefusedError('source-unavailable', 5, 'startTalkSession failed')
    }
    if (disposed) {
      await endCameraBestEffort(deviceId)
      throw new TalkOpenRefusedError('source-unavailable', 5, 'the broker is shutting down')
    }
    const newSid = randomBytes(12).toString('base64url')
    const live: Live = {
      sid: newSid,
      deviceId,
      owner,
      startedAt,
      wireCodec,
      hardTimer: setTimeout(() => void end(live, 'hard-stop'), maxMs),
      idleTimer: null,
      holdTimer: null,
      highest: -1,
      pending: new Map(),
      chain: Promise.resolve(),
      pushed: 0,
      dropped: 0,
      ended: false,
    }
    live.hardTimer.unref?.()
    live.idleTimer = armIdle(live)
    sessions.set(deviceId, live)
    logger.info('watch talk: session opened', {
      tags: { deviceId },
      meta: { sid: newSid, wireCodec, maxMs, idleMs },
    })
    return live
  }

  return {
    async open({ deviceId, owner, sid }) {
      const existing = sessions.get(deviceId)
      // The same owner asking again (a lost 201) gets its session back; another owner is refused below.
      if (
        existing !== undefined &&
        existing.owner === owner &&
        (sid === null || existing.sid === sid)
      ) {
        return existing
      }
      if (disposed) {
        throw new TalkOpenRefusedError('source-unavailable', 5, 'the broker is shutting down')
      }
      const startedAt = now()
      const verdict = leases.tryAcquire(deviceId, 'watch', startedAt + maxMs)
      if (!verdict.ok) {
        logger.info('watch talk: refused, another talker holds the camera', {
          tags: { deviceId },
          meta: { holder: verdict.holder, retryAfterS: verdict.retryAfterS },
        })
        throw new TalkOpenRefusedError('busy', verdict.retryAfterS, `held by ${verdict.holder}`)
      }
      const run = openSession(deviceId, owner, startedAt)
      opening.add(run)
      try {
        return await run
      } catch (err) {
        leases.release(deviceId, 'watch')
        throw err
      } finally {
        opening.delete(run)
      }
    },

    find(deviceId, sid, owner) {
      const live = sessions.get(deviceId)
      if (live === undefined || live.ended || live.sid !== sid || live.owner !== owner) return null
      return live
    },

    audio(session, seq, body) {
      const live = sessions.get(session.deviceId)
      if (live === undefined || live !== session || live.ended) return 'stale'
      if (seq <= live.highest || live.pending.has(seq)) {
        live.dropped += 1
        logger.debug('watch talk: a stale or duplicate chunk was dropped', {
          tags: { deviceId: live.deviceId },
          meta: { sid: live.sid, seq, highest: live.highest },
        })
        return 'stale'
      }
      if (live.idleTimer !== null) clearTimeout(live.idleTimer)
      live.idleTimer = armIdle(live)
      // The first chunk of a session, and the next in sequence, go straight out: no hold.
      if (live.highest < 0 || seq === live.highest + 1) {
        live.highest = seq
        void pushOne(live, seq, body)
        drainContiguous(live)
        return 'queued'
      }
      live.pending.set(seq, body)
      armHold(live)
      return 'held'
    },

    async close(session, reason) {
      const live = sessions.get(session.deviceId)
      if (live === undefined || live !== session) return
      await end(live, reason)
    },

    async dispose() {
      disposed = true
      await Promise.all([...sessions.values()].map((live) => end(live, 'shutdown')))
      await Promise.allSettled([...opening])
    },
  }
}
