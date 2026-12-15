import { randomUUID } from 'node:crypto'
import type { IScopedLogger, RemoteSendResult } from '@dominevo/types'

/**
 * Hub-side hold of a remote key (planning#1273). A real remote held on an arrow
 * or the volume re-sends its frame at the protocol period (~108 ms for a
 * 32-bit NEC-family frame); a viewer loop that pays a round trip per send
 * reads as discrete taps to the TV. The hub repeats the binding itself.
 *
 * One send is in flight at a time: a tick that finds the previous send still
 * running is SKIPPED, never queued, so a slow transmitter builds no backlog.
 * A hold ends on `stop`, on a lease the client stopped renewing, at a hard
 * maximum, after consecutive failed sends, or when a newer hold replaces it.
 */

/** The roles that repeat while held; mirrors the viewer's list (remote-hold-repeat.ts). */
export const REMOTE_HOLD_ROLES: ReadonlySet<string> = new Set([
  'up',
  'down',
  'left',
  'right',
  'volume_up',
  'volume_down',
  'channel_up',
  'channel_down',
  'rewind',
  'fast_forward',
])

/** The period of a physical remote's repeat frame, unless a binding says otherwise. */
export const REMOTE_HOLD_DEFAULT_PERIOD_MS = 108
/** A hold lives this long without a renewal. */
export const REMOTE_HOLD_LEASE_MS = 1500
/** No hold outlasts this, renewed or not. */
export const REMOTE_HOLD_MAX_MS = 20_000
/** Consecutive failed sends that end a hold. */
export const REMOTE_HOLD_MAX_FAILURES = 3

/** A scheduled timer; `cancel` is idempotent. */
export interface HoldTimerHandle {
  cancel(): void
}

export interface HoldTimers {
  every(fn: () => void, ms: number): HoldTimerHandle
  after(fn: () => void, ms: number): HoldTimerHandle
}

export const realHoldTimers: HoldTimers = {
  every: (fn, ms) => {
    const t = setInterval(fn, ms)
    return { cancel: () => clearInterval(t) }
  },
  after: (fn, ms) => {
    const t = setTimeout(fn, ms)
    return { cancel: () => clearTimeout(t) }
  },
}

export type HoldStopReason =
  | 'released'
  | 'lease-expired'
  | 'max-duration'
  | 'send-failures'
  | 'replaced'
  | 'superseded'
  | 'config-changed'
  | 'device-removed'
  | 'shutdown'

/** Ends where nothing is left to refresh or write: the device or the service is going away. */
const QUIET_REASONS: ReadonlySet<HoldStopReason> = new Set(['device-removed', 'shutdown'])

interface ActiveHold {
  readonly holdId: string
  readonly deviceId: number
  readonly role: string
  readonly periodMs: number
  readonly send: () => Promise<RemoteSendResult>
  readonly interval: HoldTimerHandle
  readonly maxTimer: HoldTimerHandle
  leaseTimer: HoldTimerHandle
  inFlight: boolean
  sent: number
  skipped: number
  failures: number
}

export interface RemoteHoldsDeps {
  readonly logger: IScopedLogger
  readonly timers?: HoldTimers
  /** A hold of the device ended (never for a removed device or a shutdown): the slice catches up once. */
  readonly onEnd?: (deviceId: number) => void
}

export interface HoldStartInput {
  readonly deviceId: number
  readonly role: string
  readonly periodMs: number
  /** One send of the binding. */
  readonly send: () => Promise<RemoteSendResult>
}

export class RemoteHolds {
  private readonly timers: HoldTimers
  private readonly byDevice = new Map<number, ActiveHold>()
  private readonly byId = new Map<string, ActiveHold>()

  constructor(private readonly deps: RemoteHoldsDeps) {
    this.timers = deps.timers ?? realHoldTimers
  }

  static repeatable(role: string): boolean {
    return REMOTE_HOLD_ROLES.has(role)
  }

  start(input: HoldStartInput): { readonly holdId: string; readonly leaseMs: number } {
    const previous = this.byDevice.get(input.deviceId)
    if (previous !== undefined) this.end(previous, 'replaced')
    const holdId = randomUUID()
    const hold: ActiveHold = {
      holdId,
      deviceId: input.deviceId,
      role: input.role,
      periodMs: input.periodMs,
      send: input.send,
      interval: this.timers.every(() => this.tick(holdId), input.periodMs),
      maxTimer: this.timers.after(() => this.endById(holdId, 'max-duration'), REMOTE_HOLD_MAX_MS),
      leaseTimer: this.timers.after(
        () => this.endById(holdId, 'lease-expired'),
        REMOTE_HOLD_LEASE_MS,
      ),
      inFlight: false,
      sent: 0,
      skipped: 0,
      failures: 0,
    }
    this.byDevice.set(hold.deviceId, hold)
    this.byId.set(holdId, hold)
    this.deps.logger.info('remote: hold started', {
      tags: { deviceId: hold.deviceId },
      meta: { holdId, role: hold.role, periodMs: hold.periodMs },
    })
    this.tick(holdId)
    return { holdId, leaseMs: REMOTE_HOLD_LEASE_MS }
  }

  /** Extends the lease; false when the hold is gone (released, expired or replaced). */
  renew(holdId: string): boolean {
    const hold = this.byId.get(holdId)
    if (hold === undefined) return false
    hold.leaseTimer.cancel()
    hold.leaseTimer = this.timers.after(
      () => this.endById(holdId, 'lease-expired'),
      REMOTE_HOLD_LEASE_MS,
    )
    return true
  }

  /** Ends a hold; false when it was already gone. */
  stop(holdId: string): boolean {
    return this.endById(holdId, 'released')
  }

  /** Ends the device's hold, if any. */
  stopDevice(deviceId: number, reason: HoldStopReason): void {
    const hold = this.byDevice.get(deviceId)
    if (hold !== undefined) this.end(hold, reason)
  }

  /** Ends every hold: no timer is left. */
  stopAll(reason: HoldStopReason): void {
    for (const hold of [...this.byId.values()]) this.end(hold, reason)
  }

  private tick(holdId: string): void {
    const hold = this.byId.get(holdId)
    if (hold === undefined) return
    if (hold.inFlight) {
      hold.skipped += 1
      return
    }
    hold.inFlight = true
    hold.send().then(
      (result) => this.settle(hold, result.status !== 'refused'),
      () => this.settle(hold, false),
    )
  }

  private settle(hold: ActiveHold, ok: boolean): void {
    hold.inFlight = false
    if (this.byId.get(hold.holdId) !== hold) return
    if (ok) {
      hold.sent += 1
      hold.failures = 0
      return
    }
    hold.failures += 1
    if (hold.failures >= REMOTE_HOLD_MAX_FAILURES) this.end(hold, 'send-failures')
  }

  private endById(holdId: string, reason: HoldStopReason): boolean {
    const hold = this.byId.get(holdId)
    if (hold === undefined) return false
    this.end(hold, reason)
    return true
  }

  private end(hold: ActiveHold, reason: HoldStopReason): void {
    hold.interval.cancel()
    hold.maxTimer.cancel()
    hold.leaseTimer.cancel()
    this.byId.delete(hold.holdId)
    if (this.byDevice.get(hold.deviceId) === hold) this.byDevice.delete(hold.deviceId)
    this.deps.logger.info('remote: hold stopped', {
      tags: { deviceId: hold.deviceId },
      meta: {
        holdId: hold.holdId,
        role: hold.role,
        reason,
        sent: hold.sent,
        skipped: hold.skipped,
      },
    })
    if (!QUIET_REASONS.has(reason)) this.deps.onEnd?.(hold.deviceId)
  }
}
