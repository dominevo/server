/**
 * One camera, one replay at a time — declared here, never learned from a 500.
 *
 * ## The fact this module owns
 *
 * **This firmware serves ONE playback session per camera.** It is measured
 * (D605, and again on 1436 on 2026-09-23) and it is not negotiable: while a
 * replay is open, every other `SETUP` on that camera answers **500** while
 * `ContentMgmt/search` keeps answering normally. A 500 therefore says nothing
 * about whether the clip exists, and a surface that reads it as "this clip is
 * broken" has been told a lie by the wire.
 *
 * D611/D315's rule is that a fact like this belongs to the provider and is
 * DECLARED, not discovered. So the provider holds the slot itself: a second
 * ask does not reach the camera at all. It waits briefly, and then it is
 * refused BY NAME — `replay-busy`, with what held the slot and for how long —
 * which is a sentence a surface can show beside a clip that is still there.
 *
 * ## Why it waits at all, and why not for long
 *
 * The commonest overlap on this fleet is not two operators; it is ONE operator
 * moving from clip A to clip B. The broker tears A's stream down and dials B
 * in the same breath, and A's `TEARDOWN` is on the wire while B's `SETUP` is
 * being written. Refusing B outright would turn every second tap into an
 * error for want of a few hundred milliseconds.
 *
 * So the wait is bounded by {@link REPLAY_LANE_WAIT_MS}, which is the bound of
 * a replay that is given up plus a margin — long enough for a slot that is BEING released,
 * far too short to queue behind a replay that is still playing. A Hikvision
 * replay arrives at 1×, so queueing behind a live one would mean waiting the
 * whole length of somebody else's clip: that is not a lane, it is a hostage.
 *
 * ## What it is not
 *
 * Not a retry, not a backoff, not a queue with a depth. A lease is held for
 * exactly as long as its holder holds the camera's socket — which is why the
 * holder releases only after {@link RtspReplaySession.close} has resolved, and
 * why that method resolves on the SOCKET closing rather than on the run
 * returning. "The run returned" is not the same fact as "the slot is free",
 * and shipping the first for the second is how this bug is re-introduced.
 */
import type { IScopedLogger } from '@dominevo/types'

import { RTSP_GIVE_UP_MS } from './rtsp/rtsp-replay-session.js'

/**
 * How long an ask may wait for a slot that is being released.
 *
 * {@link RTSP_GIVE_UP_MS} plus half a second of margin: a holder that is given
 * up while it opens frees the slot inside that bound, and anything longer than
 * that is a holder that is still playing.
 */
export const REPLAY_LANE_WAIT_MS = RTSP_GIVE_UP_MS + 500

/**
 * What a lease was taken for, and whether anybody is WAITING on it.
 *
 * `stream` and `file` are an operator who has already tapped. `still` is a
 * tile being filled, and it is SPECULATIVE: nobody is looking at it yet, and
 * it may be abandoned at any moment without anyone noticing.
 *
 * This distinction was removed once, when a still cost a whole-clip fetch and
 * the right answer was simply never to touch the camera. It is back because
 * the cost changed: a first-frame mint holds the slot for **433–528 ms**
 * (measured on 1436, 2026-09-23 — handshake ~190 ms, first keyframe ~310–390
 * ms, TEARDOWN 40–82 ms), against the 20 000–150 000 ms a whole-clip fetch
 * costs. Half a second of speculative work IS worth doing and IS worth
 * cancelling; twenty seconds of it was neither.
 */
export type ReplayPurpose = 'stream' | 'file' | 'still'

/** Work nobody is waiting on, which an operator's tap may evict. */
const SPECULATIVE: ReadonlySet<ReplayPurpose> = new Set<ReplayPurpose>(['still'])

export interface ReplayLeaseHeld {
  readonly kind: 'held'
  /** Idempotent. Called only once the camera's socket is really gone. */
  release(): void
}

export interface ReplayLeaseBusy {
  readonly kind: 'busy'
  /** What is holding the camera's one slot. */
  readonly holder: ReplayPurpose
  /** How long that holder has had it. */
  readonly heldForMs: number
  /** How long this ask waited before giving up. */
  readonly waitedMs: number
  /** The sentence a surface may show. */
  readonly detail: string
}

/** Whoever asked is gone: the camera was not taken for it, and nothing is to be released. */
export interface ReplayLeaseAbandoned {
  readonly kind: 'abandoned'
  readonly detail: string
}

const ABANDONED: ReplayLeaseAbandoned = {
  kind: 'abandoned',
  detail: 'whoever asked for the replay is gone',
}

export type ReplayLease = ReplayLeaseHeld | ReplayLeaseBusy | ReplayLeaseAbandoned

export interface ReplayLane {
  /**
   * `yieldNow` is how a SPECULATIVE holder gives the slot back early: it is
   * called at most once, by an ask that is not speculative, and the holder is
   * expected to abandon its work and release. The ask then waits the ordinary
   * wait for that to happen — which for a first-frame mint is milliseconds.
   *
   * `signal` ends the wait of an ask nobody waits for any more. A page that
   * jumps three times leaves two asks behind, and the camera is opened for
   * the third only (planning#1751).
   */
  acquire(
    deviceId: number,
    purpose: ReplayPurpose,
    yieldNow?: () => void,
    signal?: AbortSignal,
  ): Promise<ReplayLease>
  /** For a cheap question that must not wait (D54). */
  held(deviceId: number): boolean
  /**
   * No ask gets a camera any more, those that wait included. Resolves when
   * every slot is given back, which is for the holders to do.
   */
  stop(): Promise<void>
  /** The cameras whose slot is held. */
  heldDevices(): readonly number[]
}

export interface ReplayLaneDeps {
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly waitMs?: number
}

interface Holding {
  readonly purpose: ReplayPurpose
  readonly sinceMs: number
  readonly yieldNow: (() => void) | null
  yielded: boolean
}

/** One ask in the queue of a camera. */
interface Waiter {
  readonly purpose: ReplayPurpose
  giveUp(): void
  /**
   * Takes the slot for this ask at once, inside the release of the one before
   * it: woken to take it later, it would race with whoever asks in between.
   */
  grant(): void
}

export function createReplayLane(deps: ReplayLaneDeps): ReplayLane {
  const now = deps.now ?? ((): number => Date.now())
  const waitMs = deps.waitMs ?? REPLAY_LANE_WAIT_MS
  const holding = new Map<number, Holding>()
  const queues = new Map<number, readonly Waiter[]>()
  let isStopped = false
  let whenIdle: (() => void)[] = []

  const sayIdle = (): void => {
    if (holding.size > 0) return
    const told = whenIdle
    whenIdle = []
    for (const tell of told) tell()
  }

  const leave = (deviceId: number, waiter: Waiter): void => {
    const rest = (queues.get(deviceId) ?? []).filter((other) => other !== waiter)
    if (rest.length === 0) queues.delete(deviceId)
    else queues.set(deviceId, rest)
  }

  /** What somebody waits for goes before what nobody does. */
  const queue = (deviceId: number, waiter: Waiter): void => {
    const waiting = queues.get(deviceId) ?? []
    const firstIdle = waiting.findIndex(({ purpose }) => SPECULATIVE.has(purpose))
    const at = SPECULATIVE.has(waiter.purpose) || firstIdle === -1 ? waiting.length : firstIdle
    queues.set(deviceId, waiting.toSpliced(at, 0, waiter))
  }

  const take = (
    deviceId: number,
    purpose: ReplayPurpose,
    yieldNow: (() => void) | null,
  ): ReplayLeaseHeld => {
    const entry: Holding = { purpose, sinceMs: now(), yieldNow, yielded: false }
    holding.set(deviceId, entry)
    let released = false
    return {
      kind: 'held',
      release: () => {
        if (released) return
        released = true
        if (holding.get(deviceId) !== entry) return
        holding.delete(deviceId)
        const next = queues.get(deviceId)?.[0]
        if (next === undefined) return sayIdle()
        leave(deviceId, next)
        next.grant()
      },
    }
  }

  const askToYield = (deviceId: number, purpose: ReplayPurpose, current: Holding): void => {
    if (SPECULATIVE.has(purpose) || !SPECULATIVE.has(current.purpose)) return
    if (current.yieldNow === null || current.yielded) return
    current.yielded = true
    deps.logger.debug('videoclips: asking a speculative replay to give the slot back', {
      tags: { deviceId },
      meta: { branch: 'replay-yield', asked: purpose, holder: current.purpose },
    })
    current.yieldNow()
  }

  const waitFor = (
    deviceId: number,
    purpose: ReplayPurpose,
    yieldNow: (() => void) | null,
    signal: AbortSignal | undefined,
  ): Promise<ReplayLeaseHeld | ReplayLeaseAbandoned | 'timeout'> =>
    new Promise((resolve) => {
      const settle = (outcome: ReplayLeaseHeld | ReplayLeaseAbandoned | 'timeout'): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        leave(deviceId, waiter)
        resolve(outcome)
      }
      const waiter: Waiter = {
        purpose,
        giveUp: () => settle(ABANDONED),
        grant: () => settle(take(deviceId, purpose, yieldNow)),
      }
      const onAbort = (): void => settle(ABANDONED)
      const timer = setTimeout(() => settle('timeout'), waitMs)
      signal?.addEventListener('abort', onAbort, { once: true })
      queue(deviceId, waiter)
    })

  return {
    held: (deviceId) => holding.has(deviceId),
    heldDevices: () => [...holding.keys()],
    stop: () => {
      isStopped = true
      for (const waiter of [...queues.values()].flat()) waiter.giveUp()
      return new Promise((resolve) => {
        whenIdle = [...whenIdle, resolve]
        sayIdle()
      })
    },
    acquire: async (deviceId, purpose, yieldNow, signal) => {
      const askedAt = now()
      if (isStopped || signal?.aborted === true) return ABANDONED
      const current = holding.get(deviceId)
      if (current === undefined) return take(deviceId, purpose, yieldNow ?? null)
      const waiting = waitFor(deviceId, purpose, yieldNow ?? null, signal)
      askToYield(deviceId, purpose, current)
      const outcome = await waiting
      if (outcome !== 'timeout') return outcome
      const after = holding.get(deviceId) ?? current
      const heldForMs = now() - after.sinceMs
      const waitedMs = now() - askedAt
      const detail =
        `replay-busy: this camera serves one playback session at a time and its ` +
        `${after.purpose} has held it for ${String(heldForMs)} ms — nothing about ` +
        'this clip, and nothing a retry against the camera would change'
      // A refusal we issue OURSELVES still gets a line: without it the only
      // evidence an operator has that a clip did not play is silence, which
      // reads as "never happened" (D391).
      deps.logger.warn('videoclips: a replay was refused — the camera’s slot is held', {
        tags: { deviceId },
        meta: {
          branch: 'replay-busy',
          asked: purpose,
          holder: after.purpose,
          heldForMs,
          waitedMs,
        },
      })
      return { kind: 'busy', holder: after.purpose, heldForMs, waitedMs, detail }
    },
  }
}
