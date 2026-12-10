/**
 * The event-fire ledger (D1159): what a device's own events (a button press, a knob
 * turn) leave behind. The `event-emitter` cap has no history series - an enum series
 * is change-only and two `single` presses would be one point - so a fire is a row here.
 *
 * Written from `EventCategory.EventEmitted`, which is telemetry and may be dropped
 * (D8): a fire the bus lost is a row this ledger never has. Nothing reads the ledger
 * back to decide anything, so that loss costs a line of history and no state.
 *
 * The burst rule lives here and runs on WRITE: consecutive fires of the same event
 * of the same part of a device are one row (`at`, `lastAt`, `count`) while each comes
 * less than {@link FIRE_BURST_WINDOW_MS} after the previous one and the row is under
 * {@link FIRE_BURST_MAX_MS} long. The open burst is in-memory state only (D49): it is never read from the store.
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
 * The burst window: a fire less than this after the previous fire of its burst joins the row;
 * one at or past it opens a new row.
 */
export const FIRE_BURST_WINDOW_MS = 1_000
/** A burst that never pauses is cut into rows this long. */
export const FIRE_BURST_MAX_MS = 60_000
/** A growing burst is rewritten at most once per this interval. */
export const FIRE_FLUSH_MS = 2_000
/** New rows one device may open per minute; fires past it are refused, counted and logged. */
export const FIRE_ROWS_PER_MINUTE_MAX = 60

const RATE_WINDOW_MS = 60_000

export type FlushScheduler = (run: () => void, ms: number) => () => void

export interface EventFiresLedgerDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  /** Arms the flush of grown bursts and answers its cancel; a spec fires it by hand. */
  readonly schedule?: FlushScheduler
  /** Gives the thread back between delete slices. */
  readonly yieldNow?: () => Promise<void>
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
  /** Grown since it was last written. */
  readonly dirty: boolean
}

interface RateWindow {
  readonly startedAt: number
  readonly rows: number
  readonly refused: number
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

const timerSchedule: FlushScheduler = (run, ms) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

function continues(open: DeviceEventFire, fire: EventFire): boolean {
  return (
    open.eventType === fire.eventType &&
    open.sourceId === fire.sourceId &&
    fire.timestamp - open.lastAt < FIRE_BURST_WINDOW_MS &&
    fire.timestamp - open.at <= FIRE_BURST_MAX_MS
  )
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
  }
}

export class EventFiresLedger {
  private handle: RecordKindHandle<DeviceEventFire> | null = null
  private readonly bursts = new Map<number, OpenBurst>()
  private readonly rates = new Map<number, RateWindow>()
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

  /** Take the payload of one `EventEmitted` event. Never throws: the bus is not its error path. */
  handleEvent(data: unknown): void {
    const parsed = EventFireSchema.safeParse(data)
    if (!parsed.success) {
      this.deps.logger.warn('event-fires: an event payload is not a fire - not recorded', {
        meta: { error: parsed.error.message },
      })
      return
    }
    this.handleFire(parsed.data)
  }

  private handleFire(fire: EventFire): void {
    const open = this.bursts.get(fire.deviceId)
    if (open !== undefined && continues(open.row, fire)) {
      this.coalesced += 1
      this.bursts.set(fire.deviceId, {
        row: {
          ...open.row,
          lastAt: Math.max(open.row.lastAt, fire.timestamp),
          count: open.row.count + 1,
        },
        dirty: true,
      })
      this.armFlush()
      return
    }
    if (!this.admit(fire)) return
    if (open?.dirty === true) this.write(open.row)
    const row = rowOf(fire)
    this.opened += 1
    this.bursts.set(fire.deviceId, { row, dirty: false })
    this.write(row)
  }

  /** The per-minute bound on the rows one device opens. A refusal is counted and said (D391). */
  private admit(fire: EventFire): boolean {
    const known = this.rates.get(fire.deviceId)
    const window: RateWindow =
      known === undefined || fire.timestamp - known.startedAt >= RATE_WINDOW_MS
        ? { startedAt: fire.timestamp, rows: 0, refused: 0 }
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

  /** Queue one row write. A failed write is said with its device and loses that row only. */
  private write(row: DeviceEventFire): void {
    this.tail = this.tail.then(async () => {
      try {
        await this.kind().put({
          id: row.id,
          deviceId: row.deviceId,
          at: row.at,
          data: row,
        })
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
      } catch (err: unknown) {
        this.deps.logger.warn('event-fires: a fire row was not written', {
          tags: { deviceId: row.deviceId },
          meta: {
            eventType: row.eventType,
            count: row.count,
            error: err instanceof Error ? err.message : String(err),
          },
        })
      }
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

  private writeGrown(): void {
    for (const [deviceId, burst] of this.bursts) {
      if (!burst.dirty) continue
      this.bursts.set(deviceId, { row: burst.row, dirty: false })
      this.write(burst.row)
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

  /** The D865 hook body: how many fire rows the removal deleted. */
  async removeDevice(deviceId: number): Promise<number> {
    this.bursts.delete(deviceId)
    this.rates.delete(deviceId)
    await this.tail
    const counts = await this.deps.records.deleteDevice(deviceId, {
      kinds: [DEVICE_EVENT_FIRES_KIND],
    })
    return counts[DEVICE_EVENT_FIRES_KIND] ?? 0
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
