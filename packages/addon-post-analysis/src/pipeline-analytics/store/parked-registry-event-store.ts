/**
 * ParkedRegistryEventStore — the durable record of what the parked-object
 * registry decided (D1210, the D409 ledger family).
 *
 * Collection name: pipeline-analytics:parked-registry-events
 *
 * Why a table: the registry's retirements, promotions and strikes were log
 * lines only, and the log ring holds under an hour of fleet traffic. An audit of
 * why a zone read free overnight needs them the next morning.
 *
 * Write rate: retirements are tens a day per camera, promotions and absorbed
 * promotions are per parked object, the strike summary is one row per camera per
 * sweep that had strike activity, and `strike-armed` / `confirmation-look` are
 * coalesced to one row per entry and kind per {@link PARKED_REGISTRY_EVENT_COALESCE_MS}
 * (a flickering detector re-arms a strike every few frames). Never per frame.
 *
 * MEASUREMENT ONLY: nothing gates on it, and an append never throws.
 *
 * What a reader may trust: the ledger also keeps device-less MARKER rows
 * (`deviceId` 0, never returned as events, never trimmed): one `ledger-open`
 * per boot of the writing runner, one `append-failed` per episode of dropped
 * appends (written on the next successful write; kept in memory meanwhile),
 * and one `ledger-trimmed` watermark row naming the newest `at` the ceiling
 * ever deleted. {@link ParkedRegistryEventStore.window} reads them, so a window
 * is `complete` only when the ledger demonstrably covered all of it, and says
 * why when it is not.
 *
 * @durable class=ledger owner=pipeline-analytics database=events
 *   write="one row per registry decision (retired, promoted, promotion-absorbed,
 *     departure-strikes sweep summary) plus coalesced strike-armed and
 *     confirmation-look rows. Append-only, never updated. BEST-EFFORT: it logs and
 *     swallows, because a failed record must not fail the registry it records."
 *   retention="bounded by ROW COUNT (MAX_PARKED_REGISTRY_EVENT_RECORDS, 20000,
 *     fleet-wide), oldest `at` first, trimmed on append; a deleted camera's rows
 *     leave with it through the device-removal hook (D865)."
 */
import {
  type IScopedLogger,
  MAX_PARKED_REGISTRY_EVENT_RECORDS,
  PARKED_REGISTRY_EVENT_COALESCE_MS,
  type ParkedRegistryEventDraft,
  type ParkedRegistryEventRecord,
  ParkedRegistryEventRecordSchema,
} from '@dominevo/types'
import type { EventLedgerCollection, EventLedgerRow } from './event-ledger-collection.js'

export const PARKED_REGISTRY_EVENTS_COLLECTION = 'pipeline-analytics:parked-registry-events'

/** Appends between ceiling checks, as the birth-decision ledger. */
const DEFAULT_TRIM_EVERY = 100
/** Appends that may be waiting on the database at once; more are dropped and counted as failed. */
const DEFAULT_MAX_IN_FLIGHT = 64
/** Kinds that repeat on one entry and are written once per window. */
const COALESCED_KINDS: ReadonlySet<ParkedRegistryEventDraft['kind']> = new Set([
  'strike-armed',
  'confirmation-look',
])
/** The coalescing memo is cleared of expired keys past this size. */
const MEMO_PRUNE_AT = 2000
/** Marker rows carry no camera. */
const MARKER_DEVICE_ID = 0
/** Marker rows read for one window, newest first; a cut is an incomplete reason. */
const MARKER_READ_LIMIT = 500
/** The oldest markers read to find the first boot marker. */
const FIRST_MARKER_READ = 20
const TRIM_WATERMARK_ID = 'trim-watermark'
/** A dropped-append warning is logged for the first drop and every Nth after it. */
const DROP_LOG_EVERY = 100

export interface ParkedRegistryEventStoreDeps {
  readonly logger: IScopedLogger
  readonly ledger: EventLedgerCollection
  readonly newId?: () => string
  /** Injectable so the bound's behaviour is testable; production never passes it. */
  readonly maxRows?: number
  readonly trimEvery?: number
  readonly maxInFlight?: number
  readonly now?: () => number
}

/** What a window read answers. */
export interface ParkedRegistryEventWindow {
  readonly events: readonly ParkedRegistryEventRecord[]
  /** `false`: the ledger cannot vouch for the whole window, so silence in it is "not recorded". */
  readonly complete: boolean
  /** Why `complete` is false (empty when it is true), one sentence each. */
  readonly incompleteReasons: readonly string[]
}

interface FailedAppends {
  readonly firstAt: number
  readonly lastAt: number
  readonly count: number
}

interface MarkerRead {
  readonly watermark: EventLedgerRow | null
  readonly firstOpen: EventLedgerRow | null
  readonly inWindow: readonly EventLedgerRow[]
  /** The newest-first read hit its limit, so the oldest markers in the window are missing. */
  readonly cut: boolean
}

const iso = (ms: number): string => new Date(ms).toISOString()

function numberField(data: Record<string, unknown>, key: string): number | null {
  const v = data[key]
  return typeof v === 'number' ? v : null
}

function detailNumber(data: Record<string, unknown>, key: string): number | null {
  const detail = data['detail']
  if (typeof detail !== 'object' || detail === null) return null
  const v = (detail as Record<string, unknown>)[key]
  return typeof v === 'number' ? v : null
}

export class ParkedRegistryEventStore {
  private readonly logger: IScopedLogger
  private readonly ledger: EventLedgerCollection
  private readonly newId: () => string
  private readonly maxRows: number
  private readonly trimEvery: number
  private readonly maxInFlight: number
  private readonly now: () => number
  private sinceTrim = 0
  /** One trim at a time: the watermark is read, raised and written without a lock. */
  private trimming = false
  /** One failure marker write at a time. */
  private flushing = false
  /** Coalesced keys whose insert has not settled: a second same-key append is a repeat. */
  private readonly pendingKeys = new Set<string>()
  private inFlight = 0
  private dropped = 0
  /** Appends that did not land and are not yet recorded as a marker row. */
  private failed: FailedAppends | null = null
  private readonly coalesced = new Map<string, number>()

  constructor(deps: ParkedRegistryEventStoreDeps) {
    this.logger = deps.logger
    this.ledger = deps.ledger
    this.newId = deps.newId ?? ((): string => globalThis.crypto.randomUUID())
    this.maxRows = deps.maxRows ?? MAX_PARKED_REGISTRY_EVENT_RECORDS
    this.trimEvery = deps.trimEvery ?? DEFAULT_TRIM_EVERY
    this.maxInFlight = deps.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT
    this.now = deps.now ?? ((): number => Date.now())
  }

  /**
   * Record that the writing runner started: events between the previous run's
   * stop and this moment were never seen. Call once per boot. NEVER THROWS.
   */
  async markOpen(): Promise<void> {
    try {
      await this.ledger.insert({
        id: this.newId(),
        at: this.now(),
        deviceId: MARKER_DEVICE_ID,
        kind: 'ledger-open',
        detail: {},
      })
    } catch (err) {
      this.noteFailure(this.now())
      this.logger.warn(
        'parked-registry ledger could not record its start — windows cannot be vouched for',
        {
          meta: { error: err instanceof Error ? err.message : String(err) },
        },
      )
    }
  }

  /** Append one event. NEVER THROWS. Returns whether a row was written (a coalesced repeat or a dropped one is not). */
  async append(draft: ParkedRegistryEventDraft): Promise<boolean> {
    const memo = this.coalesceMemo(draft)
    if (memo === 'repeat') return false
    if (this.inFlight >= this.maxInFlight) {
      memo.release()
      this.dropped += 1
      this.noteFailure(this.now())
      if (this.dropped === 1 || this.dropped % DROP_LOG_EVERY === 0) {
        this.logger.warn('parked-registry event ledger is behind — this event is not recorded', {
          tags: { deviceId: draft.deviceId },
          meta: {
            kind: draft.kind,
            entryId: draft.entryId,
            dropped: this.dropped,
            inFlight: this.inFlight,
          },
        })
      }
      return false
    }
    this.inFlight += 1
    try {
      const row = ParkedRegistryEventRecordSchema.parse({ id: this.newId(), ...draft })
      const { id, at, deviceId, ...rest } = row
      await this.ledger.insert({ id, at, deviceId, ...rest })
      memo.commit()
      this.sinceTrim += 1
      await this.flushFailure()
      await this.trim()
      return true
    } catch (err) {
      this.noteFailure(this.now())
      this.logger.warn('parked-registry event ledger append failed — this event is not recorded', {
        tags: { deviceId: draft.deviceId },
        meta: {
          kind: draft.kind,
          entryId: draft.entryId,
          error: err instanceof Error ? err.message : String(err),
        },
      })
      return false
    } finally {
      memo.release()
      this.inFlight -= 1
    }
  }

  private noteFailure(at: number): void {
    const f = this.failed
    this.failed = { firstAt: f?.firstAt ?? at, lastAt: at, count: (f?.count ?? 0) + 1 }
  }

  /** The next successful write records the failures it follows, durably. */
  private async flushFailure(): Promise<void> {
    const f = this.failed
    if (f === null || this.flushing) return
    this.flushing = true
    try {
      await this.ledger.insert({
        id: this.newId(),
        at: f.lastAt,
        deviceId: MARKER_DEVICE_ID,
        kind: 'append-failed',
        detail: { firstFailedAt: f.firstAt, count: f.count },
      })
      if (this.failed === f) this.failed = null
    } catch {
      // Kept in memory; the next successful append tries again.
    } finally {
      this.flushing = false
    }
  }

  /** `repeat` when the key was written inside the window; otherwise a memo that is set only once the row landed. */
  private coalesceMemo(
    draft: ParkedRegistryEventDraft,
  ): 'repeat' | { commit: () => void; release: () => void } {
    if (!COALESCED_KINDS.has(draft.kind))
      return { commit: () => undefined, release: () => undefined }
    const key = `${String(draft.deviceId)}:${draft.entryId ?? ''}:${draft.kind}`
    const last = this.coalesced.get(key)
    if (last !== undefined && draft.at - last < PARKED_REGISTRY_EVENT_COALESCE_MS) return 'repeat'
    if (this.pendingKeys.has(key)) return 'repeat'
    this.pendingKeys.add(key)
    return {
      release: () => {
        this.pendingKeys.delete(key)
      },
      commit: () => {
        if (this.coalesced.size >= MEMO_PRUNE_AT) {
          for (const [k, at] of this.coalesced) {
            if (draft.at - at >= PARKED_REGISTRY_EVENT_COALESCE_MS) this.coalesced.delete(k)
          }
        }
        this.coalesced.set(key, draft.at)
      },
    }
  }

  private async trim(): Promise<void> {
    if (this.trimming || this.sinceTrim < this.trimEvery) return
    this.trimming = true
    this.sinceTrim = 0
    try {
      const markers = await this.ledger.count({ where: { deviceId: MARKER_DEVICE_ID } })
      const held = (await this.ledger.count()) - markers
      const excess = held - this.maxRows
      if (excess <= 0) return
      // Oldest rows by `at`, skipping the marker rows; delete exactly those ids, so rows
      // tied on `at` with the last one deleted are not over-deleted.
      const oldest = await this.ledger.query({
        orderBy: { field: 'at', direction: 'asc' },
        limit: excess + markers,
      })
      const victims = oldest
        .filter((r) => numberField(r.data, 'deviceId') !== MARKER_DEVICE_ID)
        .slice(0, excess)
      if (victims.length === 0) return
      const through = victims.reduce((acc, r) => Math.max(acc, numberField(r.data, 'at') ?? 0), 0)
      // The watermark lands BEFORE the rows go: a window must never be called complete over a gap.
      try {
        await this.raiseWatermark(through)
      } catch (err) {
        this.logger.warn(
          'parked-registry event ledger could not record its trim watermark — nothing was deleted, the ledger keeps growing',
          {
            meta: {
              ceiling: this.maxRows,
              error: err instanceof Error ? err.message : String(err),
            },
          },
        )
        return
      }
      try {
        const deleted = await this.ledger.deleteByIds(victims.map((r) => r.id))
        this.logger.info('parked-registry event ledger trimmed to its ceiling', {
          meta: { held, ceiling: this.maxRows, deleted, through },
        })
      } catch (err) {
        this.logger.warn(
          'parked-registry event ledger trim could not delete rows after recording its watermark — windows to that point read as incomplete',
          {
            meta: {
              ceiling: this.maxRows,
              through,
              error: err instanceof Error ? err.message : String(err),
            },
          },
        )
      }
    } catch (err) {
      this.logger.warn(
        'parked-registry event ledger trim could not read its size — the ledger will keep growing',
        {
          meta: { ceiling: this.maxRows, error: err instanceof Error ? err.message : String(err) },
        },
      )
    } finally {
      this.trimming = false
    }
  }

  /** The newest `at` the ceiling ever deleted: a window starting at or before it is not complete. */
  private async raiseWatermark(through: number): Promise<void> {
    const existing = await this.ledger.get(TRIM_WATERMARK_ID)
    const previous = existing === null ? 0 : (detailNumber(existing.data, 'through') ?? 0)
    await this.ledger.upsertRow(TRIM_WATERMARK_ID, {
      id: TRIM_WATERMARK_ID,
      at: this.now(),
      deviceId: MARKER_DEVICE_ID,
      kind: 'ledger-trimmed',
      detail: { through: Math.max(previous, through) },
    })
  }

  /**
   * What the window needs of the marker rows: the trim watermark by its own key,
   * the oldest boot marker, and the markers from the window start on, newest
   * first. A cut of the last read is returned so it can be named.
   */
  private async markers(window: { from: number }): Promise<MarkerRead> {
    const watermark = await this.ledger.get(TRIM_WATERMARK_ID)
    const oldest = await this.ledger.query({
      where: { deviceId: MARKER_DEVICE_ID },
      orderBy: { field: 'at', direction: 'asc' },
      limit: FIRST_MARKER_READ,
    })
    const inWindow = await this.ledger.query({
      where: { deviceId: MARKER_DEVICE_ID },
      whereBetween: { at: [window.from, Number.MAX_SAFE_INTEGER] },
      orderBy: { field: 'at', direction: 'desc' },
      limit: MARKER_READ_LIMIT,
    })
    return {
      watermark,
      firstOpen: oldest.find((m) => m.data['kind'] === 'ledger-open') ?? null,
      inWindow: inWindow.filter((m) => m.id !== TRIM_WATERMARK_ID),
      cut: inWindow.length >= MARKER_READ_LIMIT,
    }
  }

  /**
   * One camera's events in `[from, to]`, oldest first, and whether the ledger
   * can vouch for all of it. Complete only when: a boot marker at or before
   * `from` proves the ledger was being written, no boot (so no gap between two
   * runs) and no failed append falls inside the window, the ceiling never
   * deleted rows from it, and the read cap was not reached. Otherwise the reasons
   * say which: silence there is "not recorded", never "no events".
   */
  async window(input: {
    deviceId: number
    from: number
    to: number
    limit: number
  }): Promise<ParkedRegistryEventWindow> {
    const markers = await this.markers(input)
    const rows = await this.ledger.query({
      where: { deviceId: input.deviceId },
      whereBetween: { at: [input.from, input.to] },
      orderBy: { field: 'at', direction: 'asc' },
      limit: input.limit,
    })
    const events: ParkedRegistryEventRecord[] = []
    for (const r of rows) {
      const parsed = ParkedRegistryEventRecordSchema.safeParse({ id: r.id, ...r.data })
      if (parsed.success) events.push(parsed.data)
      else
        this.logger.debug('parked-registry ledger: skipped a malformed row', { meta: { id: r.id } })
    }
    const reasons = this.incompleteReasons(markers, input)
    if (markers.cut) {
      reasons.push(
        `more than ${String(MARKER_READ_LIMIT)} marker rows fall after the window start; the oldest of them are not read`,
      )
    }
    if (rows.length >= input.limit) {
      reasons.push(
        `the read cap of ${String(input.limit)} rows was reached; the newest part of the window is not read`,
      )
    }
    return { events, complete: reasons.length === 0, incompleteReasons: reasons }
  }

  private incompleteReasons(markers: MarkerRead, window: { from: number; to: number }): string[] {
    const reasons: string[] = []
    const first = markers.firstOpen === null ? null : numberField(markers.firstOpen.data, 'at')
    if (first === null) {
      reasons.push('the ledger has no start marker: when it began writing is unknown')
    } else if (first > window.from) {
      reasons.push(`the ledger began at ${iso(first)}, after the window start`)
    }
    for (const m of markers.inWindow) {
      if (m.data['kind'] !== 'ledger-open') continue
      const at = numberField(m.data, 'at')
      if (at !== null && at !== first && at > window.from && at <= window.to) {
        reasons.push(
          `the runner restarted at ${iso(at)}; registry decisions between its stop and that start were not recorded`,
        )
      }
    }
    const through =
      markers.watermark === null ? null : detailNumber(markers.watermark.data, 'through')
    if (through !== null && through >= window.from) {
      reasons.push(`rows up to ${iso(through)} were deleted by the row-count ceiling`)
    }
    for (const m of markers.inWindow) {
      if (m.data['kind'] !== 'append-failed') continue
      const last = numberField(m.data, 'at')
      const firstFailed = detailNumber(m.data, 'firstFailedAt') ?? last
      if (last === null || firstFailed === null) continue
      if (last >= window.from && firstFailed <= window.to) {
        reasons.push(
          `${String(detailNumber(m.data, 'count') ?? 'some')} appends failed between ${iso(firstFailed)} and ${iso(last)}`,
        )
      }
    }
    const pending = this.failed
    if (pending !== null && pending.lastAt >= window.from && pending.firstAt <= window.to) {
      reasons.push(
        `${String(pending.count)} appends failed between ${iso(pending.firstAt)} and ${iso(pending.lastAt)} and are not yet recorded`,
      )
    }
    return reasons
  }

  /** A deleted camera's rows leave with it (D865). Returns the rows removed. */
  async removeDevice(deviceId: number): Promise<number> {
    if (deviceId === MARKER_DEVICE_ID) return 0
    return this.ledger.deleteWhere({ where: { deviceId } })
  }

  /** Rows per camera, for the removal census (marker rows are not a camera's). */
  async countByDevice(): Promise<ReadonlyMap<number, number>> {
    const all = new Map(await this.ledger.histogramDevice())
    all.delete(MARKER_DEVICE_ID)
    return all
  }
}
