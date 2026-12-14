/**
 * The event-fire ledger (D1159): what a device's own events (a button press, a knob
 * turn) leave behind. The `event-emitter` cap has no history series - an enum series
 * is change-only and two `single` presses would be one point - so a fire is a row here.
 *
 * Written from `EventCategory.EventEmitted`, which is telemetry and may be dropped
 * (D8): a fire the bus lost is a row this ledger never has. Nothing reads the ledger
 * back to decide anything, so that loss costs a line of history and no state.
 *
 * The burst rule lives here and runs on WRITE: fires of the same event of the same
 * part of a device are one row (`at`, `lastAt`, `count`) while each ARRIVES less than
 * {@link FIRE_BURST_WINDOW_MS} after the previous one and the row has been open for
 * less than {@link FIRE_BURST_MAX_MS}. Both are measured on this process's clock at
 * receive: the stamp in the payload is the device's own (a Matter node stamps with
 * its clock) and only names the row's `at` / `lastAt`. A stamp older than the row's
 * last one never joins it. The open bursts are in-memory state only (D49): they are
 * never read from the store.
 */
import {
  type DeviceEventFire,
  type EventFire,
  EventFireSchema,
  type IScopedLogger,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import {
  DEVICE_EVENT_FIRES_KIND,
  deviceEventFiresRecordKinds,
} from './device-event-fires-record-kinds.js'
import { sweepKindBefore } from './sweep-kind.js'

/**
 * The burst window: a fire that arrives less than this after the previous fire of its burst
 * joins the row; one at or past it opens a new row.
 */
export const FIRE_BURST_WINDOW_MS = 1_000
/** A burst that never pauses is cut into rows open for less than this. */
export const FIRE_BURST_MAX_MS = 60_000
/** A growing burst is rewritten at most once per this interval. */
export const FIRE_FLUSH_MS = 2_000
/** New rows one device may open per minute; fires past it are refused, counted and logged. */
export const FIRE_ROWS_PER_MINUTE_MAX = 60
/** Writes of one row that may fail before it is given up. */
export const FIRE_WRITE_ATTEMPTS_MAX = 3

const RATE_WINDOW_MS = 60_000
/** One "not a fire" line per this interval; the rest are counted into the next one. */
const INVALID_LOG_INTERVAL_MS = 60_000

export type FlushScheduler = (run: () => void, ms: number) => () => void

export interface EventFiresLedgerDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  /** Arms the flush of grown bursts and answers its cancel; a spec fires it by hand. */
  readonly schedule?: FlushScheduler
  /** Gives the thread back between delete slices. */
  readonly yieldNow?: () => Promise<void>
  /** The receive clock: bursts and the row bound are decided on it, never on a payload stamp. */
  readonly now?: () => number
}

export interface EventFiresQuery {
  readonly deviceId: number
  readonly atFrom?: number | undefined
  readonly atTo?: number | undefined
  readonly limit: number
  readonly cursor?: string | undefined
}

export interface EventFiresPage {
  readonly records: readonly DeviceEventFire[]
  readonly nextCursor: string | null
}

export interface EventFiresStatus {
  /** Rows opened since boot. */
  readonly rows: number
  /** Fires folded into a row that was already open. */
  readonly coalesced: number
  /** Fires not recorded: past the per-minute bound of their device. */
  readonly refused: number
}

interface OpenBurst {
  readonly row: DeviceEventFire
  /** Receive time of the fire that opened the row. */
  readonly openedAt: number
  /** Receive time of its last fire. */
  readonly lastSeenAt: number
  /** Holds something the store does not have yet. */
  readonly dirty: boolean
  /** Failed writes of this row so far. */
  readonly failures: number
}

interface RateWindow {
  readonly startedAt: number
  readonly rows: number
  readonly refused: number
}

interface InvalidWindow {
  readonly loggedAt: number
  readonly suppressed: number
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

const timerSchedule: FlushScheduler = (run, ms) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

/**
 * One open burst per event of a part of a device by one principal, so A, B, A, B is two rows
 * and not four, and two lock users inside one second are never one row.
 */
function burstKey(fire: EventFire): string {
  return JSON.stringify([fire.eventType, fire.sourceId ?? null, fire.principal?.userRef ?? null])
}

/** A clock that went backwards (either one) never continues a burst. */
function continues(open: OpenBurst, fire: EventFire, receivedAt: number): boolean {
  const sinceLast = receivedAt - open.lastSeenAt
  return (
    sinceLast >= 0 &&
    sinceLast < FIRE_BURST_WINDOW_MS &&
    receivedAt - open.openedAt < FIRE_BURST_MAX_MS &&
    fire.timestamp >= open.row.lastAt
  )
}

function quiet(open: OpenBurst, receivedAt: number): boolean {
  const sinceLast = receivedAt - open.lastSeenAt
  return sinceLast < 0 || sinceLast >= FIRE_BURST_WINDOW_MS
}

function rowOf(fire: EventFire): DeviceEventFire {
  return {
    id: `f:${fire.deviceId}:${fire.timestamp}:${fire.seq}:${fire.eventType}`,
    deviceId: fire.deviceId,
    eventType: fire.eventType,
    ...(fire.sourceId !== undefined ? { sourceId: fire.sourceId } : {}),
    at: fire.timestamp,
    lastAt: fire.timestamp,
    count: 1,
    ...(fire.principal !== undefined ? { principal: fire.principal } : {}),
  }
}

export class EventFiresLedger {
  private handle: RecordKindHandle<DeviceEventFire> | null = null
  private readonly bursts = new Map<number, Map<string, OpenBurst>>()
  private readonly rates = new Map<number, RateWindow>()
  /** Devices whose removal is in flight: a fire of one opens nothing. */
  private readonly removing = new Set<number>()
  private invalid: InvalidWindow | null = null
  private tail: Promise<void> = Promise.resolve()
  private cancelFlush: (() => void) | null = null
  private opened = 0
  private coalesced = 0
  private refused = 0

  constructor(private readonly deps: EventFiresLedgerDeps) {}

  /** Declare the kind. */
  async open(): Promise<void> {
    await this.deps.records.declare(deviceEventFiresRecordKinds)
    this.handle = this.deps.records.kind(deviceEventFiresRecordKinds[DEVICE_EVENT_FIRES_KIND])
  }

  private kind(): RecordKindHandle<DeviceEventFire> {
    if (this.handle === null) throw new Error('the event-fire ledger is not open yet')
    return this.handle
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /**
   * Take the payload of one `EventEmitted` event; `sourceDeviceId` is the device the bus
   * names as its source, when it names one. Never throws: the bus is not its error path.
   */
  handleEvent(data: unknown, sourceDeviceId?: number): void {
    const receivedAt = this.now()
    const parsed = EventFireSchema.safeParse(data)
    if (!parsed.success) {
      this.sayInvalid(parsed.error.message, sourceDeviceId, receivedAt)
      return
    }
    this.handleFire(parsed.data, receivedAt)
  }

  /** At most one line per interval: a source that sends garbage at rate must not flood the log. */
  private sayInvalid(error: string, deviceId: number | undefined, receivedAt: number): void {
    const known = this.invalid
    const since = known === null ? null : receivedAt - known.loggedAt
    if (known !== null && since !== null && since >= 0 && since < INVALID_LOG_INTERVAL_MS) {
      this.invalid = { ...known, suppressed: known.suppressed + 1 }
      return
    }
    this.deps.logger.warn('event-fires: an event payload is not a fire - not recorded', {
      ...(deviceId !== undefined ? { tags: { deviceId } } : {}),
      meta: { error, alsoNotRecordedSinceLastLine: known?.suppressed ?? 0 },
    })
    this.invalid = { loggedAt: receivedAt, suppressed: 0 }
  }

  private handleFire(fire: EventFire, receivedAt: number): void {
    if (this.removing.has(fire.deviceId)) {
      this.deps.logger.debug('event-fires: a fire of a device being removed - not recorded', {
        tags: { deviceId: fire.deviceId },
        meta: { eventType: fire.eventType },
      })
      return
    }
    const key = burstKey(fire)
    const ofDevice = this.bursts.get(fire.deviceId) ?? new Map<string, OpenBurst>()
    const open = ofDevice.get(key)
    if (open !== undefined && continues(open, fire, receivedAt)) {
      this.coalesced += 1
      ofDevice.set(key, {
        ...open,
        row: { ...open.row, lastAt: fire.timestamp, count: open.row.count + 1 },
        lastSeenAt: receivedAt,
        dirty: true,
      })
      this.armFlush()
      return
    }
    if (!this.admit(fire, receivedAt)) return
    // The row this one replaces is closed: write what it still holds, then let it go.
    if (open?.dirty === true) this.write(open.row)
    for (const [otherKey, other] of ofDevice) {
      if (!other.dirty && quiet(other, receivedAt)) ofDevice.delete(otherKey)
    }
    const row = rowOf(fire)
    this.opened += 1
    ofDevice.set(key, {
      row,
      openedAt: receivedAt,
      lastSeenAt: receivedAt,
      dirty: true,
      failures: 0,
    })
    this.bursts.set(fire.deviceId, ofDevice)
    this.writeOpen(fire.deviceId, key)
  }

  /** The per-minute bound on the rows one device opens. A refusal is counted and said (D391). */
  private admit(fire: EventFire, receivedAt: number): boolean {
    const known = this.rates.get(fire.deviceId)
    const age = known === undefined ? null : receivedAt - known.startedAt
    const window: RateWindow =
      known === undefined || age === null || age < 0 || age >= RATE_WINDOW_MS
        ? { startedAt: receivedAt, rows: 0, refused: 0 }
        : known
    if (known !== undefined && window !== known && known.refused > 0) {
      this.deps.logger.warn('event-fires: fires not recorded - the device was past its row bound', {
        tags: { deviceId: fire.deviceId },
        meta: {
          fires: known.refused,
          rowsPerMinuteMax: FIRE_ROWS_PER_MINUTE_MAX,
        },
      })
    }
    if (window.rows >= FIRE_ROWS_PER_MINUTE_MAX) {
      this.refused += 1
      this.rates.set(fire.deviceId, { ...window, refused: window.refused + 1 })
      if (window.refused === 0) {
        this.deps.logger.warn(
          'event-fires: a device opens rows faster than its bound - fires are refused until the minute ends',
          {
            tags: { deviceId: fire.deviceId },
            meta: {
              eventType: fire.eventType,
              rowsPerMinuteMax: FIRE_ROWS_PER_MINUTE_MAX,
            },
          },
        )
      }
      return false
    }
    this.rates.set(fire.deviceId, { ...window, rows: window.rows + 1 })
    return true
  }

  /** Queue the write of a row that is closed: nothing will rewrite it, so a failure loses it. */
  private write(row: DeviceEventFire): void {
    this.tail = this.tail.then(async () => {
      const error = await this.put(row)
      if (error !== null) this.sayNotWritten(row, error, false)
    })
  }

  /**
   * Queue the write of the open burst under `key`, as it stands when the queue reaches it.
   * It stays dirty until the store has it: a failed write is retried by the next flush,
   * {@link FIRE_WRITE_ATTEMPTS_MAX} times at most.
   */
  private writeOpen(deviceId: number, key: string): void {
    this.tail = this.tail.then(async () => {
      const burst = this.bursts.get(deviceId)?.get(key)
      if (burst === undefined || !burst.dirty) return
      const error = await this.put(burst.row)
      const ofDevice = this.bursts.get(deviceId)
      const current = ofDevice?.get(key)
      // Replaced or removed while the write ran: the replacer wrote what was left.
      if (ofDevice === undefined || current === undefined || current.row.id !== burst.row.id) {
        if (error !== null) this.sayNotWritten(burst.row, error, false)
        return
      }
      if (error === null) {
        // Grown meanwhile: still dirty, the next flush writes the rest.
        if (current.row.count === burst.row.count)
          ofDevice.set(key, { ...current, dirty: false, failures: 0 })
        return
      }
      const failures = current.failures + 1
      const givenUp = failures >= FIRE_WRITE_ATTEMPTS_MAX
      this.sayNotWritten(current.row, error, !givenUp)
      ofDevice.set(key, { ...current, dirty: !givenUp, failures })
      if (!givenUp) this.armFlush()
    })
  }

  /** `null` when the row landed, else why it did not. */
  private async put(row: DeviceEventFire): Promise<string | null> {
    try {
      await this.kind().put({
        id: row.id,
        deviceId: row.deviceId,
        at: row.at,
        data: row,
      })
    } catch (err: unknown) {
      return err instanceof Error ? err.message : String(err)
    }
    if (row.count > 1) {
      this.deps.logger.debug('event-fires: coalesced a burst of fires into one row', {
        tags: { deviceId: row.deviceId },
        meta: {
          eventType: row.eventType,
          count: row.count,
          at: row.at,
          lastAt: row.lastAt,
        },
      })
    }
    return null
  }

  private sayNotWritten(row: DeviceEventFire, error: string, willRetry: boolean): void {
    this.deps.logger.warn('event-fires: a fire row was not written', {
      tags: { deviceId: row.deviceId },
      meta: { eventType: row.eventType, count: row.count, willRetry, error },
    })
  }

  private armFlush(): void {
    if (this.cancelFlush !== null) return
    const schedule = this.deps.schedule ?? timerSchedule
    this.cancelFlush = schedule(() => {
      this.cancelFlush = null
      this.writeGrown()
    }, FIRE_FLUSH_MS)
  }

  /** Queue every dirty burst, and let go of the clean ones nothing will join any more. */
  private writeGrown(): void {
    const receivedAt = this.now()
    for (const [deviceId, ofDevice] of this.bursts) {
      for (const [key, burst] of ofDevice) {
        if (burst.dirty) this.writeOpen(deviceId, key)
        else if (quiet(burst, receivedAt)) ofDevice.delete(key)
      }
      if (ofDevice.size === 0) this.bursts.delete(deviceId)
    }
  }

  /** Every queued write has landed (or was said to have failed). */
  settled(): Promise<void> {
    return this.tail
  }

  /** Write the bursts that grew since their last write, and wait for them. */
  async flush(): Promise<void> {
    this.writeGrown()
    await this.tail
  }

  async stop(): Promise<void> {
    this.cancelFlush?.()
    this.cancelFlush = null
    await this.flush()
  }

  /** One page of a device's rows, newest first. */
  async page(q: EventFiresQuery): Promise<EventFiresPage> {
    const page = await this.kind().query({
      deviceId: q.deviceId,
      ...(q.atFrom !== undefined ? { atFrom: q.atFrom } : {}),
      ...(q.atTo !== undefined ? { atTo: q.atTo } : {}),
      desc: true,
      limit: q.limit,
      ...(q.cursor !== undefined ? { cursor: q.cursor } : {}),
    })
    return {
      records: page.records.map((r) => r.data),
      nextCursor: page.nextCursor,
    }
  }

  /** Delete every row older than `cutoff`; answers the rows deleted. */
  sweep(cutoff: number): Promise<number> {
    return sweepKindBefore(this.kind(), cutoff, this.deps.yieldNow ?? yieldToEventLoop)
  }

  /**
   * The D865 hook body: how many fire rows the removal deleted. A fire of the device that
   * arrives while this runs is not recorded - it would be a row written after the delete.
   */
  async removeDevice(deviceId: number): Promise<number> {
    this.removing.add(deviceId)
    try {
      this.bursts.delete(deviceId)
      this.rates.delete(deviceId)
      await this.tail
      const counts = await this.deps.records.deleteDevice(deviceId, {
        kinds: [DEVICE_EVENT_FIRES_KIND],
      })
      return counts[DEVICE_EVENT_FIRES_KIND] ?? 0
    } finally {
      this.removing.delete(deviceId)
    }
  }

  /** Rows per device, for the admin clean-up listing. */
  async countByDevice(): Promise<readonly { deviceId: number; count: number }[]> {
    const handle = this.handle
    if (handle === null) return []
    const rows = await handle.aggregate({ op: 'count', groupBy: 'deviceId' })
    const out: { deviceId: number; count: number }[] = []
    for (const row of rows) {
      if (typeof row.group === 'number' && row.value !== null) {
        out.push({ deviceId: row.group, count: row.value })
      }
    }
    return out
  }

  status(): EventFiresStatus {
    return {
      rows: this.opened,
      coalesced: this.coalesced,
      refused: this.refused,
    }
  }
}
