/**
 * "Turn on", with its "Turn off" option (D1315): the shape of the option, and
 * the hold of a device that is turned off when an AREA is empty.
 *
 * A `command` step carries `onFor`. Absent is "never". `{ seconds }` is "after
 * a time": the step asks the hub's `timed-run` ({@link timedTurnOnCall}), which
 * stores the deadline and owes the off, whoever asked. `{ seconds, whenAreaEmpty }`
 * is "when the area is empty": only the automation knows who started it, so it
 * keeps the hold itself, in {@link OnForHolds}, OUTSIDE any run: the run mode, a
 * restart of the run and the end of the run do not touch it (D1092, D1312).
 *
 * The rules of a hold (`timed-run.turnOnFor` has its own, in its capability):
 *  - the device is read at the event. Off: it is turned on and a hold is
 *    taken. On, with no hold: nothing is sent and nothing is taken — what was
 *    on before stays on after;
 *  - a new event while a hold runs moves its deadline (and turns the device
 *    back on if it went off meanwhile);
 *  - at the deadline the device is turned off, only because the hold is ours;
 *  - a report that the device went off ends the hold: the operator switched it;
 *  - a new event while the device has not yet reported our own on (ON_FOR_SETTLE_MS)
 *    extends the hold and sends nothing: one command, not one per source event;
 *  - a state that cannot be read starts no hold (D49); inside a hold the command is sent;
 *  - on with an off pending in the hub's `timed-run`: the hold takes that off over ({@link TimedOff});
 *  - with `whenAreaEmpty` the deadline is the most the device may be held on for, and
 *    `area-presence.ts` ends the hold ({@link OnForHolds.endNow}) before it.
 *
 * The holds are persisted through `persist` (the hub's runs ledger row of the
 * block) with their deadline — BEFORE the device is turned on, and rolled back
 * when the send fails —  and given back to {@link OnForHolds.restore} when
 * the block starts: a deadline that passed while the block was down is honoured
 * at once.
 */
import { z } from 'zod'
import type { VocabCall } from '../device/cap-vocabulary/action-index.js'
import {
  type NumericInput,
  numericCeiling,
  numericInput,
  type NumericRule,
  type NumericVarReader,
  resolveNumericInput,
  WAIT_UNITS,
  type WaitUnit,
  waitUnitSeconds,
} from './numeric-input.js'

/** The longest a device is held on: one day. */
export const ON_FOR_MAX_SECONDS = 86_400

const OnForSpecBaseSchema = z.object({
  /** How many `unit`s, or the variable holding them (an Action declares it). */
  seconds: numericInput(z.number().int().min(1).max(ON_FOR_MAX_SECONDS)),
  /** Absent is seconds, which is what the editors write; a bound variable names the unit it is in. */
  unit: z.enum(WAIT_UNITS).optional(),
  /**
   * When an area of a camera started it: off `seconds` after that area is EMPTY, not after the
   * event (`area-presence.ts`). A start that names no area holds for the fixed time.
   */
  whenAreaEmpty: z.boolean().optional(),
})

function onForRule(unit: WaitUnit | undefined): NumericRule {
  const per = waitUnitSeconds(unit)
  return {
    label: 'turn off after',
    min: 1 / per,
    max: ON_FOR_MAX_SECONDS / per,
    integer: false,
  }
}

interface OnForTime {
  readonly seconds: NumericInput
  readonly unit?: WaitUnit | undefined
}

/** The most seconds this option can come to: the time as written, a bound one at its bound. */
export function onForCeilingSeconds(onFor: OnForTime): number {
  return numericCeiling(onFor.seconds, onForRule(onFor.unit)) * waitUnitSeconds(onFor.unit)
}

/** The seconds this option comes to in THIS run; a variable that holds no usable time throws. */
export function onForSeconds(onFor: OnForTime, read: NumericVarReader): number {
  return (
    resolveNumericInput(onFor.seconds, onForRule(onFor.unit), read) * waitUnitSeconds(onFor.unit)
  )
}

export const OnForSpecSchema = OnForSpecBaseSchema.superRefine((onFor, ctx) => {
  if (onForCeilingSeconds(onFor) > ON_FOR_MAX_SECONDS) {
    ctx.addIssue({
      code: 'custom',
      message: `a device is turned off after at most ${ON_FOR_MAX_SECONDS} seconds`,
      path: ['seconds'],
    })
  }
  if (onFor.whenAreaEmpty === true && typeof onFor.seconds !== 'number') {
    ctx.addIssue({
      code: 'custom',
      message: 'the time after an area is empty is a number, not a variable',
      path: ['seconds'],
    })
  }
})
export type OnForSpec = z.infer<typeof OnForSpecSchema>

/** "Turn on, off after `seconds`" as the device call every runner makes: the hub keeps the deadline. */
export function timedTurnOnCall(seconds: number): VocabCall {
  return { cap: 'timed-run', method: 'turnOnFor', args: { seconds } }
}

/** One device this block turned on and owes an off. */
export const OnForHoldSchema = z.object({
  deviceId: z.number().int().nonnegative(),
  cap: z.string().min(1),
  /** When the device is turned off (ms epoch). */
  deadline: z.number(),
})
export type OnForHold = z.infer<typeof OnForHoldSchema>

/** How many devices one block holds on at once. */
export const ON_FOR_HOLDS_MAX = 64
export const OnForHoldsSchema = z.array(OnForHoldSchema).max(ON_FOR_HOLDS_MAX)

/** What "on for" needs to know about an `on` action: where its state is and how to undo it. */
export interface OnForAction {
  readonly cap: string
  /** The boolean field of the cap's state that says the device is on. */
  readonly fieldPath: string
  readonly offActionId: string
}

const ON_FOR_ACTIONS: Readonly<Record<string, OnForAction>> = {
  'switch.on': { cap: 'switch', fieldPath: 'on', offActionId: 'switch.off' },
  'petFountain.pumpOn': {
    cap: 'pet-fountain',
    fieldPath: 'pumpRunning',
    offActionId: 'petFountain.pumpOff',
  },
}

/**
 * The way back of an `on` action, or null when it has none: a cover, a lock, a gate or a door is
 * not in the table, so nothing here ever commands one.
 */
export function onForActionOf(actionId: string): OnForAction | null {
  return ON_FOR_ACTIONS[actionId] ?? null
}

/** The actions a device call with a time stands for ({@link timedTurnOnCall}); empty for any other. */
export function timedTurnOnActionIds(cap: string, method: string): readonly string[] {
  return cap === 'timed-run' && method === 'turnOnFor' ? Object.keys(ON_FOR_ACTIONS) : []
}

/** The same, for a hold already taken: it stores the cap. */
export function onForActionOfCap(cap: string): OnForAction | null {
  return Object.values(ON_FOR_ACTIONS).find((a) => a.cap === cap) ?? null
}

export type OnForOutcome =
  | 'turned-on'
  | 'taken-over'
  | 'extended'
  | 'already-on'
  | 'in-flight'
  | 'unknown'
  | 'not-holdable'
  | 'failed'

export interface OnForTimers<H> {
  readonly set: (fn: () => void, ms: number) => H
  readonly clear: (handle: H) => void
  readonly now: () => number
}

export interface TimedOff {
  /** Is an off pending for the device? */
  readonly pending: (deviceId: number) => Promise<boolean>
  /** Forget it, the device staying as it is; false when it was no longer pending. */
  readonly release: (deviceId: number) => Promise<boolean>
}

export interface OnForDeps<H> {
  readonly timers: OnForTimers<H>
  /** Is the device on NOW? null when the read failed. */
  readonly readOn: (deviceId: number, action: OnForAction) => Promise<boolean | null>
  readonly send: (deviceId: number, actionId: string) => Promise<void>
  /** The whole list, every time it changes. A rejection is reported through `onError`; the hold is still kept in memory. */
  readonly persist: (holds: readonly OnForHold[]) => Promise<void>
  /** A send or a persist that failed, for the log (it carries the device). */
  readonly onError?: (deviceId: number, what: string, err: unknown) => void
  /**
   * The most seconds this device may be held on (`switchRunLimitOf`), or null when
   * it cannot be told. A hold above it - asked now or already stored - is cut to it.
   */
  readonly limitSecondsOf?: (deviceId: number) => Promise<number | null>
  /** The limit of a device could not be told (fail-open): the hold stays as asked, and this says so. */
  readonly onLimitUnknown?: (deviceId: number) => void
  /** A hold cut to the device's limit: what was asked for, and what it was cut to (ms). */
  readonly onClamped?: (deviceId: number, askedMs: number, limitMs: number) => void
  /**
   * The off the hub's own timer owes a device (`timed-run`). A hold that starts takes it over, so
   * the device goes off when the hold ends and not before. Absent: there is no such timer.
   */
  readonly timedOff?: TimedOff
  /** A hold given up without its off having been sent. */
  readonly onDropped?: (hold: OnForHold, reason: string) => void
}

/**
 * How long after our own on a device that still reads "off" is taken to be catching up,
 * not to have refused it. Inside this window a new event extends the hold and sends
 * nothing; after it, or once a report has shown the device on, "off" means off.
 */
export const ON_FOR_SETTLE_MS = 10_000

/** How long after a failed off the next try is made, and how many are made. */
export const ON_FOR_RETRY_MS = 60_000
export const ON_FOR_RETRY_MAX = 5

interface Entry<H> {
  hold: OnForHold
  handle: H | undefined
  /** A report said "on" since we turned it on: an "off" after that is the operator's. */
  seenOn: boolean
  retries: number
  /** When our last on was sent (ms epoch); undefined for a restored hold. */
  sentAt?: number
  /**
   * Set while the hub's timer is asked for its off: what the device reported since. It is judged
   * with the answer, never alone: that "off" is as likely the timer's as a person's.
   */
  taking?: 'quiet' | 'off' | 'on-again'
  /** Until then the next "off" is the report of the timer's own off, sent before our on. */
  echoUntil?: number
  /** The device is off as far as we know: an "on" up to then is still ours, one after it is not. */
  offUntil?: number
}

export class OnForHolds<H> {
  private readonly entries = new Map<number, Entry<H>>()
  private disposed = false
  private work: Promise<void> = Promise.resolve()

  constructor(private readonly deps: OnForDeps<H>) {}

  list(): readonly OnForHold[] {
    return [...this.entries.values()].map((e) => e.hold)
  }

  /** Resolves when every expiry started so far has finished. */
  idle(): Promise<void> {
    return this.work
  }

  /**
   * The holds the ledger kept: each is armed for what is left of it, at most `mostMs`. A hold that
   * waited for an area stored a deadline far off; the block that restores it may no longer wait.
   */
  restore(holds: readonly OnForHold[], mostMs = Number.POSITIVE_INFINITY): void {
    const latest = this.deps.timers.now() + mostMs
    for (const stored of holds) {
      const hold = { ...stored, deadline: Math.min(stored.deadline, latest) }
      if (onForActionOfCap(hold.cap) === null) continue
      // a hold taken since the block started is newer than the stored one
      if (this.entries.has(hold.deviceId)) continue
      // a hold that survived a restart was on long enough for its report to have been seen
      const entry: Entry<H> = { hold, handle: undefined, seenOn: true, retries: 0 }
      this.entries.set(hold.deviceId, entry)
      this.arm(entry)
      this.clampStored(entry)
    }
  }

  /** A stored hold over the device's limit (saved before the limit existed) is cut to it. */
  private clampStored(entry: Entry<H>): void {
    const limitOf = this.deps.limitSecondsOf
    if (limitOf === undefined) return
    const deviceId = entry.hold.deviceId
    this.work = this.work
      .then(async () => {
        const limit = await limitOf(deviceId).catch(() => null)
        if (limit === null) this.deps.onLimitUnknown?.(deviceId)
        if (limit === null || this.disposed || this.entries.get(deviceId) !== entry) return
        const now = this.deps.timers.now()
        const left = entry.hold.deadline - now
        if (left <= limit * 1000) return
        this.deps.onClamped?.(deviceId, left, limit * 1000)
        entry.hold = { ...entry.hold, deadline: now + limit * 1000 }
        this.arm(entry)
        await this.changed(deviceId)
      })
      .catch(() => undefined)
  }

  /** The reason for this hold is gone: its off is sent now. */
  endNow(deviceId: number): void {
    const entry = this.entries.get(deviceId)
    if (entry === undefined || this.disposed) return
    entry.hold = { ...entry.hold, deadline: this.deps.timers.now() }
    entry.retries = 0
    this.arm(entry)
  }

  /** `ms` cut to what the device may be held on for. */
  private async clamp(deviceId: number, ms: number): Promise<number> {
    const limitOf = this.deps.limitSecondsOf
    if (limitOf === undefined) return ms
    const limit = await limitOf(deviceId).catch(() => null)
    if (limit === null) this.deps.onLimitUnknown?.(deviceId)
    if (limit === null || ms <= limit * 1000) return ms
    this.deps.onClamped?.(deviceId, ms, limit * 1000)
    return limit * 1000
  }

  /** The step ran for `deviceId`. Events are taken one at a time, so two cannot both find it off. */
  trigger(deviceId: number, actionId: string, ms: number): Promise<OnForOutcome> {
    const run = this.work.then(() => this.take(deviceId, actionId, ms))
    this.work = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async take(deviceId: number, actionId: string, ms: number): Promise<OnForOutcome> {
    const action = onForActionOf(actionId)
    if (action === null) return 'not-holdable'
    const on = await this.deps.readOn(deviceId, action)
    if (this.disposed) return 'unknown'
    const held = await this.clamp(deviceId, ms)
    if (this.disposed) return 'unknown'
    const deadline = this.deps.timers.now() + held
    const existing = this.entries.get(deviceId)
    if (existing !== undefined) {
      // the device has not yet reported the on we just sent: it is catching up, not refusing
      const settling =
        on === false &&
        !existing.seenOn &&
        existing.sentAt !== undefined &&
        this.deps.timers.now() - existing.sentAt < ON_FOR_SETTLE_MS
      // an unreadable state is never trusted as "on": the command is sent (D49)
      const back = !settling && on !== true
      if (back) {
        // the deadline only moves with a successful send: a failure keeps the old one and its timer
        try {
          await this.deps.send(deviceId, actionId)
        } catch (err: unknown) {
          this.fail(deviceId, 'could not turn the device back on', err)
          return 'failed'
        }
        if (this.disposed || this.entries.get(deviceId) !== existing) return 'unknown'
        existing.seenOn = false
        existing.sentAt = this.deps.timers.now()
        existing.offUntil = undefined
      }
      existing.hold = { ...existing.hold, deadline }
      existing.retries = 0
      this.arm(existing)
      await this.changed(deviceId)
      if (settling) return 'in-flight'
      return back ? 'turned-on' : 'extended'
    }
    // on for a time of the hub's: it is not a person's, and from now on this hold owes its off
    const timed = await this.timedOffPending(deviceId)
    if (this.disposed) return 'unknown'
    if (on === null && !timed) return 'unknown'
    if (on === true && !timed) return 'already-on'
    // the hold is durable BEFORE the device is touched: a crash between the two must not leave it on with no hold
    const entry: Entry<H> = {
      hold: { deviceId, cap: action.cap, deadline },
      handle: undefined,
      seenOn: on === true,
      retries: 0,
      ...(timed ? { taking: 'quiet' as const } : {}),
    }
    this.entries.set(deviceId, entry)
    const stored = await this.changed(deviceId)
    if (on !== true) {
      try {
        await this.deps.send(deviceId, actionId)
      } catch (err: unknown) {
        this.release(entry)
        await this.changed(deviceId)
        this.fail(deviceId, 'could not turn the device on', err)
        return 'failed'
      }
      entry.sentAt = this.deps.timers.now()
    }
    const kept = !timed || (await this.takeOver(entry, actionId, stored))
    const outcome = timed ? 'taken-over' : 'turned-on'
    if (this.disposed) return outcome
    if (!kept) {
      this.release(entry)
      await this.changed(deviceId)
      return 'already-on'
    }
    // a report may have ended the hold while the on was being sent
    if (this.entries.get(deviceId) === entry) this.arm(entry)
    return outcome
  }

  private async timedOffPending(deviceId: number): Promise<boolean> {
    try {
      return (await this.deps.timedOff?.pending(deviceId)) ?? false
    } catch (err: unknown) {
      this.fail(deviceId, 'whether a timed off is pending could not be read', err)
      return false
    }
  }

  /**
   * The hub's timer gives its off up, only once this hold is stored: were it the other way round, a
   * crash between the two would leave the device on for ever. A timer that will not give it up
   * keeps it, and the device goes off at the earlier of the two.
   *
   * The timer can fire while it is asked. The hold stays, and stays stored, all along: every way
   * out of here that can leave the device on leaves the hold too. False: the device is a person's.
   */
  private async takeOver(entry: Entry<H>, actionId: string, stored: boolean): Promise<boolean> {
    const { deviceId } = entry.hold
    const released = stored ? await this.releaseTimedOff(deviceId) : null
    const reported = entry.taking
    entry.taking = undefined
    if (this.disposed) return true
    const now = this.deps.timers.now()
    if (released !== false) {
      // off, and perhaps on its way on again for the time that was just taken over
      if (reported === 'off') this.lastKnownOff(entry, now)
      return true
    }
    // the timer fired, and somebody has turned the device on since
    if (reported === 'on-again') return false
    // it fired: what it turned off is turned on again. Set before the send, a report can overtake it
    entry.seenOn = false
    entry.sentAt = now
    if (reported !== 'off') entry.echoUntil = now + ON_FOR_SETTLE_MS
    try {
      await this.deps.send(deviceId, actionId)
    } catch (err: unknown) {
      // the command may still have reached the device
      this.lastKnownOff(entry, this.deps.timers.now())
      this.fail(deviceId, 'the device could not be turned on again after its timed off', err)
    }
    return true
  }

  private lastKnownOff(entry: Entry<H>, now: number): void {
    entry.seenOn = false
    entry.sentAt = undefined
    entry.offUntil = now + ON_FOR_SETTLE_MS
  }

  /** Whether the timer gave a pending off up; null when it could not be told. */
  private async releaseTimedOff(deviceId: number): Promise<boolean | null> {
    try {
      return (await this.deps.timedOff?.release(deviceId)) ?? null
    } catch (err: unknown) {
      this.fail(deviceId, 'the timed off could not be taken over', err)
      return null
    }
  }

  /** The device reported its state. */
  observe(deviceId: number, cap: string, on: boolean): void {
    const entry = this.entries.get(deviceId)
    if (entry === undefined || entry.hold.cap !== cap) return
    if (entry.taking !== undefined) {
      if (!on && entry.seenOn) entry.taking = 'off'
      if (on) entry.taking = entry.taking === 'quiet' ? 'quiet' : 'on-again'
      if (on) entry.seenOn = true
      return
    }
    const now = this.deps.timers.now()
    if (on) {
      const ours = entry.offUntil === undefined || now < entry.offUntil
      entry.offUntil = undefined
      entry.seenOn = true
      if (ours) return
    } else if (entry.echoUntil !== undefined && now < entry.echoUntil) {
      entry.echoUntil = undefined
      entry.seenOn = false
      return
    } else if (!entry.seenOn) return
    this.release(entry)
    void this.changed(deviceId)
  }

  /** Stop the timers. What was persisted stays: the next start picks it up. */
  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) this.disarm(entry)
  }

  private disarm(entry: Entry<H>): void {
    if (entry.handle !== undefined) this.deps.timers.clear(entry.handle)
    entry.handle = undefined
  }

  private arm(entry: Entry<H>, after?: number): void {
    this.disarm(entry)
    const ms = after ?? Math.max(0, entry.hold.deadline - this.deps.timers.now())
    entry.handle = this.deps.timers.set(() => {
      entry.handle = undefined
      this.work = this.work.then(() => this.expire(entry)).catch(() => undefined)
    }, ms)
  }

  private release(entry: Entry<H>): void {
    this.disarm(entry)
    if (this.entries.get(entry.hold.deviceId) === entry) this.entries.delete(entry.hold.deviceId)
  }

  /** Whether the holds are stored as they are now. */
  private async changed(deviceId?: number): Promise<boolean> {
    if (this.disposed) return false
    try {
      await this.deps.persist(this.list())
      return true
    } catch (err: unknown) {
      this.fail(deviceId ?? -1, 'could not store the holds', err)
      return false
    }
  }

  private fail(deviceId: number, what: string, err: unknown): void {
    this.deps.onError?.(deviceId, what, err)
  }

  private async expire(entry: Entry<H>): Promise<void> {
    if (this.disposed || this.entries.get(entry.hold.deviceId) !== entry) return
    // a new event moved the deadline while this expiry waited its turn
    if (entry.hold.deadline > this.deps.timers.now() && entry.retries === 0) {
      this.arm(entry)
      return
    }
    const action = onForActionOfCap(entry.hold.cap)
    if (action === null) {
      this.release(entry)
      void this.changed(entry.hold.deviceId)
      return
    }
    const on = await this.deps.readOn(entry.hold.deviceId, action)
    if (this.disposed || this.entries.get(entry.hold.deviceId) !== entry) return
    if (on !== false) {
      try {
        await this.deps.send(entry.hold.deviceId, action.offActionId)
      } catch {
        if (this.disposed) return
        entry.retries += 1
        if (entry.retries > ON_FOR_RETRY_MAX) {
          this.release(entry)
          void this.changed(entry.hold.deviceId)
          this.deps.onDropped?.(entry.hold, 'the device could not be turned off')
          return
        }
        this.arm(entry, ON_FOR_RETRY_MS)
        return
      }
    }
    this.release(entry)
    void this.changed(entry.hold.deviceId)
  }
}
