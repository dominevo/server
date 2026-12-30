/**
 * The watch talk sessions of the stream-broker (planning#1282 P3e-1; wire in `@dominevo/types`
 * `watch-talk-protocol`), and of the live protocol (planning#1368).
 *
 * One session is one watch talking through one camera's speaker. It holds the camera's talk lease
 * (`talk-lease.ts`) from open to end, opens the camera's talk session through the intercom cap
 * and pushes each audio chunk in seq order. It ends exactly once, and every end calls
 * `endTalkSession` once (`TalkEndReason`): by DELETE, by the 10 min hard stop, by 5 s without audio, by
 * shutdown, by `camera-lost` (25 chunks in a row that the camera did not take), and with a stream as the
 * voice also by `not-renewed` and by the ends of that stream (`VoiceEnd`).
 *
 * Audio chunks may arrive out of order (two POSTs in flight): a chunk AHEAD of the next expected
 * seq waits `reorderHoldMs` for the gap, then everything held is pushed in seq order. A seq not
 * above the highest already pushed is dropped (and does not reset the idle timer).
 * The first chunk of a session goes straight out, whatever its seq. Every provider await
 * is bounded (`providerTimeoutMs`) and the lease is released in a `finally`, so a hung camera
 * cannot hold it forever. The lease is given back after the camera's own end, so that the end of one
 * talker never reaches the next; who asks meanwhile is `busy` for a second, not for the rest of the talk.
 *
 * A stream of the live protocol of the same login can take the place of the POSTs (`attach`): then
 * its frames are the voice. Such a session goes on only while its gated request is repeated, because
 * nothing else of it passes the hub's check of the right to talk.
 */
import { randomBytes } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import {
  TALK_REFUSED_IN_A_ROW_MAX,
  WATCH_TALK_IDLE_MS,
  WATCH_TALK_MAX_MS,
  WATCH_TALK_REORDER_HOLD_MS,
  WATCH_TALK_SAMPLE_RATE,
  errMsg,
  isSpeakerBusy,
} from '@dominevo/types'

import { decodeUlawToS16le } from './g711-ulaw.js'
import { TALK_BUSY_DEFAULT_RETRY_S, type TalkLeases } from './talk-lease.js'

/** The slice of `ctx.api.intercom` the plane drives. */
export interface TalkIntercomStatus {
  readonly ability: { readonly codecs: readonly string[] } | null
}

export interface TalkPushFrame {
  readonly sessionId: string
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
  /** Answers the camera's talk session. Refused while somebody else talks (`isSpeakerBusy`). */
  startTalkSession(deviceId: number): Promise<string>
  pushTalkAudio(frame: TalkPushFrame): Promise<{ accepted: boolean }>
  endTalkSession(deviceId: number, sessionId: string): Promise<void>
}

export type TalkRefusalReason = 'busy' | 'session-gone' | 'talk-unsupported' | 'source-unavailable'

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

export type TalkEndReason =
  | 'deleted'
  | 'hard-stop'
  | 'idle'
  | 'shutdown'
  /** The gated request of a session that a stream feeds was not repeated in time. */
  | 'not-renewed'
  /** The camera took none of `TALK_REFUSED_IN_A_ROW_MAX` chunks in a row. */
  | 'camera-lost'
  | VoiceEnd

/** Why the stream that feeds a session ends it. */
export type VoiceEnd = 'stopped' | 'access-changed' | 'connection-lost' | 'failed'

/** The voice of a session, from a stream of the live protocol. */
export interface VoiceFeed {
  /** @param tooLate asked when it is this chunk's turn, which on a slow camera is not at once. */
  push(chunk: Buffer, tooLate: () => boolean): void
  end(reason: VoiceEnd): void
}

export interface VoiceSource {
  readonly deviceId: number
  readonly sid: string
  /** The login of the connection, as {@link TalkSession.owner}. */
  readonly owner: string
  /** Called once, whatever ends the session; not when the feed itself ended it. */
  readonly ended: (reason: TalkEndReason) => void
}

/** A session a stream feeds ends this long after its last gated request. */
export const TALK_RENEW_WITHIN_MS = 30_000

export type TalkAudioOutcome = 'queued' | 'held' | 'stale'

export interface TalkSession {
  readonly sid: string
  readonly deviceId: number
  /** The hub's key of the login that opened it. */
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
}

const DEFAULT_PROVIDER_TIMEOUT_MS = 5_000

interface Live extends TalkSession {
  /** The talk session at the camera. */
  readonly cameraSession: string
  /** Tells the lease that only the camera's own end is waited for. */
  readonly lettingGo: () => void
  /** The stream that is the voice now; without one the POSTs are. */
  source: VoiceSource | null
  renewTimer: NodeJS.Timeout | null
  gatedAt: number
  refusedInARow: number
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
  /**
   * A new session, or the one `owner` has on this camera already (a lost answer). With a `sid` it only
   * goes on with that session: over, unknown or of another owner, it is refused `session-gone`.
   */
  open(input: {
    readonly deviceId: number
    readonly owner: string
    readonly sid: string | null
  }): Promise<TalkSession>
  /**
   * Makes a stream the voice of a session. `session-gone` for every session that is not this
   * login's on this camera, whether there is one or not; `busy` when another stream is its voice.
   */
  attach(source: VoiceSource): VoiceFeed | 'session-gone' | 'busy'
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
  const { logger, intercom, leases } = deps
  const sessions = new Map<number, Live>()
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

  const refusedByCamera = (live: Live): void => {
    live.dropped += 1
    live.refusedInARow += 1
    if (live.refusedInARow >= TALK_REFUSED_IN_A_ROW_MAX) {
      void end(live, 'camera-lost')
    }
  }

  const pushOne = (
    live: Live,
    seq: number,
    chunk: Buffer,
    tooLate: () => boolean = () => false,
  ): Promise<void> => {
    live.chain = live.chain.then(async () => {
      if (live.ended || tooLate()) {
        live.dropped += 1
        return
      }
      const wire = live.wireCodec === 'g711ulaw' ? chunk : decodeUlawToS16le(chunk)
      try {
        const result = await bounded(
          intercom.pushTalkAudio({
            deviceId: live.deviceId,
            sessionId: live.cameraSession,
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
          live.refusedInARow = 0
        } else {
          refusedByCamera(live)
          logger.debug('watch talk: the camera did not accept a chunk', {
            tags: { deviceId: live.deviceId },
            meta: { seq },
          })
        }
      } catch (err) {
        refusedByCamera(live)
        logger.warn('watch talk: pushTalkAudio failed — chunk dropped', {
          tags: { deviceId: live.deviceId },
          meta: { seq, error: errMsg(err) },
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
        meta: { held: live.pending.size },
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
    live.lettingGo()
    clearTimeout(live.hardTimer)
    if (live.idleTimer !== null) clearTimeout(live.idleTimer)
    if (live.holdTimer !== null) clearTimeout(live.holdTimer)
    if (live.renewTimer !== null) clearTimeout(live.renewTimer)
    if (sessions.get(live.deviceId) === live) sessions.delete(live.deviceId)
    const heldDropped = live.pending.size
    live.pending.clear()
    live.dropped += heldDropped
    live.source?.ended(reason)
    live.source = null
    try {
      await bounded(live.chain, 'pending pushes').catch(() => undefined)
      try {
        await bounded(intercom.endTalkSession(live.deviceId, live.cameraSession), 'endTalkSession')
      } catch (err) {
        logger.warn('watch talk: endTalkSession failed', {
          tags: { deviceId: live.deviceId },
          meta: { error: errMsg(err) },
        })
      }
    } finally {
      leases.release(live.deviceId, 'watch')
    }
    logger.info('watch talk: session ended', {
      tags: { deviceId: live.deviceId },
      meta: {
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

  /** A session a stream feeds lives on its gated requests. */
  const armRenewal = (live: Live): void => {
    if (live.renewTimer !== null) clearTimeout(live.renewTimer)
    const left = live.gatedAt + TALK_RENEW_WITHIN_MS - now()
    live.renewTimer = setTimeout(() => void end(live, 'not-renewed'), Math.max(0, left))
    live.renewTimer.unref?.()
  }

  /**
   * Can the camera be talked to, and in which codec? Whether somebody talks through it is not asked
   * here: the provider decides that when it is asked to start (D1326), its status only reports it.
   */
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
    return {
      wireCodec: status?.ability?.codecs.includes('g711ulaw') === true ? 'g711ulaw' : 's16le',
    }
  }

  const endCameraBestEffort = async (deviceId: number, session: string): Promise<void> => {
    try {
      await bounded(intercom.endTalkSession(deviceId, session), 'endTalkSession')
    } catch (err) {
      logger.warn('watch talk: endTalkSession failed after an open that did not finish', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
    }
  }

  const openSession = async (
    { deviceId, owner }: Pick<TalkSession, 'deviceId' | 'owner'>,
    startedAt: number,
    lettingGo: () => void,
  ): Promise<Live> => {
    const { wireCodec } = await checkCamera(deviceId)
    const starting = intercom.startTalkSession(deviceId)
    let cameraSession: string
    try {
      cameraSession = await bounded(starting, 'startTalkSession')
    } catch (err) {
      if (isSpeakerBusy(err)) {
        logger.info('watch talk: refused, somebody talks through the camera by another way', {
          tags: { deviceId },
        })
        throw new TalkOpenRefusedError('busy', TALK_BUSY_DEFAULT_RETRY_S, 'speaker is taken')
      }
      logger.warn('watch talk: startTalkSession failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      // A start that took too long may still land at the camera: then it is ended, by its own name.
      void starting.then(
        (late) => endCameraBestEffort(deviceId, late),
        () => {},
      )
      throw new TalkOpenRefusedError('source-unavailable', 5, 'startTalkSession failed')
    }
    if (disposed) {
      await endCameraBestEffort(deviceId, cameraSession)
      throw new TalkOpenRefusedError('source-unavailable', 5, 'the broker is shutting down')
    }
    const newSid = randomBytes(12).toString('base64url')
    const live: Live = {
      sid: newSid,
      deviceId,
      owner,
      cameraSession,
      lettingGo,
      source: null,
      renewTimer: null,
      gatedAt: startedAt,
      refusedInARow: 0,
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
      meta: { wireCodec, maxMs, idleMs },
    })
    return live
  }

  return {
    async open({ deviceId, owner, sid }) {
      const existing = sessions.get(deviceId)
      if (existing?.owner === owner && (sid === null || existing.sid === sid)) {
        existing.gatedAt = now()
        if (existing.source !== null) armRenewal(existing)
        return existing
      }
      if (sid !== null) {
        logger.info('watch talk: refused, the session to go on with is over', {
          tags: { deviceId },
        })
        throw new TalkOpenRefusedError('session-gone', undefined, 'no such session')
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
      const run = openSession({ deviceId, owner }, startedAt, verdict.lettingGo)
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

    attach(source) {
      const live = sessions.get(source.deviceId)
      if (
        live === undefined ||
        live.ended ||
        live.sid !== source.sid ||
        live.owner !== source.owner
      ) {
        return 'session-gone'
      }
      if (live.source !== null) return 'busy'
      live.source = source
      // What was posted and waits for a gap is not part of what the stream says.
      flushPending(live)
      armRenewal(live)
      const isOn = (): boolean => live.source === source && !live.ended
      return {
        push: (chunk, tooLate) => {
          if (!isOn()) return
          if (live.idleTimer !== null) clearTimeout(live.idleTimer)
          live.idleTimer = armIdle(live)
          live.highest += 1
          void pushOne(live, live.highest, chunk, tooLate)
        },
        end: (reason) => {
          if (!isOn()) return
          live.source = null
          void end(live, reason)
        },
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
      // A stream is the voice of this session: one voice at a time.
      if (live.source !== null || seq <= live.highest || live.pending.has(seq)) {
        live.dropped += 1
        logger.debug('watch talk: a stale or duplicate chunk was dropped', {
          tags: { deviceId: live.deviceId },
          meta: { seq, highest: live.highest },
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
