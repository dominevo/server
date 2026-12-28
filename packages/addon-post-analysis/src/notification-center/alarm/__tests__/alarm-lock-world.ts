/** A few locks, a panel phase and a clock: what the lock keeper's specs drive (D1296). */
import type { AlarmArmMode, IScopedLogger, LockState } from '@dominevo/types'
import { vi } from 'vitest'
import {
  type NcAlarmCoveredDevice,
  NcAlarmLockKeeper,
  type NcAlarmLockPhase,
} from '../alarm-lock-keeper.js'
import type {
  NcAlarmLockRead,
  NcAlarmLockReading,
  NcAlarmLockSighting,
} from '../alarm-lock-reading.js'
import type { NcAlarmLockFailure, NcAlarmLockVerdict } from '../alarm-lock-words.js'

export interface LockWorldLine {
  readonly level: string
  readonly message: string
  readonly deviceId: number | undefined
  readonly meta: Readonly<Record<string, unknown>>
}

export interface LockWorld {
  keeper: NcAlarmLockKeeper
  phase: NcAlarmLockPhase
  covered: NcAlarmCoveredDevice[]
  optedOut: number[]
  readonly minutes: Map<number, number>
  /** What each lock reads as: `unlocked` at the start, or the alarm would leave it alone. */
  readonly reads: Map<number, NcAlarmLockRead | null>
  /** What the call answers: `ok`, an error text, or `hang`. */
  readonly answers: Map<number, string>
  readonly sent: { readonly deviceId: number; readonly at: number }[]
  readonly told: NcAlarmLockFailure[]
  /** Every outcome, told to anybody or not. */
  readonly verdicts: { readonly deviceId: number; readonly verdict: NcAlarmLockVerdict }[]
  /** Each time a lock was seen locked, with no command of ours running. */
  readonly seenLocked: number[]
  readonly lines: LockWorldLine[]
  saved: readonly unknown[]
  sentTo(deviceId: number): number
  /** Is this word of the lock, now, held as the alarm's own move? */
  isOwn(deviceId: number, state: LockState, at?: number): boolean
  /** Arm now, in this mode. */
  arm(mode?: AlarmArmMode): void
  disarm(): void
  /** The lock changed state by itself: its slice and its event, together. */
  moves(deviceId: number, state: LockState, extra?: Partial<NcAlarmLockReading>): void
  /** The contact on the same device. */
  contact(deviceId: number, open: boolean): void
  /** A new process over the same persisted records. */
  restart(): void
}

export function reading(
  state: LockState | null,
  extra: Partial<NcAlarmLockReading> = {},
): NcAlarmLockReading {
  return { state, contactOpen: null, changedAt: 1, operation: null, ...extra }
}

/** The last known state of a lock that does not answer. */
export const silent = (state: LockState): NcAlarmLockSighting => ({
  ...reading(state),
  silent: true,
})

export const seconds = (n: number): Promise<unknown> => vi.advanceTimersByTimeAsync(n * 1000)

export function lockWorld(ids: readonly number[]): LockWorld {
  const lines: LockWorldLine[] = []
  const record =
    (level: string): IScopedLogger['info'] =>
    (message, ctx) =>
      void lines.push({ level, message, deviceId: ctx?.tags?.deviceId, meta: ctx?.meta ?? {} })
  const logger: IScopedLogger = {
    info: record('info'),
    warn: record('warn'),
    debug: record('debug'),
    error: record('error'),
    child: () => logger,
    withTags: () => logger,
  }
  const build = (): NcAlarmLockKeeper =>
    new NcAlarmLockKeeper({
      panelDeviceId: 1,
      logger,
      phase: () => world.phase,
      covered: () => world.covered,
      optedOut: () => world.optedOut,
      minutes: (_mode, id) => world.minutes.get(id) ?? null,
      read: async (id) => world.reads.get(id) ?? null,
      lock: (id) => {
        world.sent.push({ deviceId: id, at: Date.now() })
        const answer = world.answers.get(id) ?? 'ok'
        if (answer === 'hang') return new Promise(() => {})
        return answer === 'ok' ? Promise.resolve() : Promise.reject(new Error(answer))
      },
      announce: (failure) => void world.told.push(failure),
      judged: (deviceId, verdict) => void world.verdicts.push({ deviceId, verdict }),
      readsLocked: (deviceId) => void world.seenLocked.push(deviceId),
      persist: (records) => {
        world.saved = JSON.parse(JSON.stringify(records))
      },
    })
  const world: LockWorld = {
    phase: { mode: null, hold: false },
    covered: ids.map((deviceId) => ({ deviceId, kind: 'lock' })),
    optedOut: [],
    minutes: new Map(),
    reads: new Map(ids.map((id) => [id, reading('unlocked')])),
    answers: new Map(),
    sent: [],
    told: [],
    verdicts: [],
    seenLocked: [],
    lines,
    saved: [],
    keeper: new NcAlarmLockKeeper({
      panelDeviceId: 1,
      logger,
      phase: () => ({ mode: null, hold: false }),
      covered: () => [],
      optedOut: () => [],
      minutes: () => null,
      read: async () => null,
      lock: async () => {},
      announce: () => {},
      judged: () => {},
      readsLocked: () => {},
      persist: () => {},
    }),
    isOwn: (id, state, at = Date.now()) => world.keeper.isOwnMove(id, { kind: 'lock', state, at }),
    sentTo: (id) => world.sent.filter((s) => s.deviceId === id).length,
    arm: (mode = 'night') => {
      world.phase = { mode, hold: false }
      world.keeper.arm(mode, [], Date.now())
    },
    disarm: () => {
      world.phase = { mode: null, hold: false }
      world.keeper.sync(Date.now())
    },
    moves: (id, state, extra = {}) => {
      const held = world.reads.get(id)
      const before = held === undefined || held === null || held === 'not-a-lock' ? {} : held
      const next = reading(state, { ...before, changedAt: Date.now(), ...extra, state })
      world.reads.set(id, next)
      world.keeper.observe(
        id,
        { state, changedAt: next.changedAt, operation: next.operation },
        Date.now(),
      )
    },
    contact: (id, open) => {
      const held = world.reads.get(id)
      if (held !== undefined && held !== null && held !== 'not-a-lock') {
        world.reads.set(id, { ...held, contactOpen: open })
      }
      world.keeper.observe(id, { contactOpen: open }, Date.now())
    },
    restart: () => {
      world.keeper.stop()
      world.keeper = build()
      world.keeper.restore(world.saved, Date.now())
      world.keeper.sync(Date.now())
    },
  }
  world.keeper = build()
  return world
}
