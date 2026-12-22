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
  MAX_PARKED_REGISTRY_EVENT_RECORDS,
  PARKED_REGISTRY_EVENT_COALESCE_MS,
  type IScopedLogger,
  type ParkedRegistryEventDraft,
  type ParkedRegistryEventRecord,
  ParkedRegistryEventRecordSchema,
} from '@dominevo/types'
import type { EventLedgerCollection } from './event-ledger-collection.js'

export const PARKED_REGISTRY_EVENTS_COLLECTION = 'pipeline-analytics:parked-registry-events'

/** Appends between ceiling checks, as the birth-decision ledger. */
const DEFAULT_TRIM_EVERY = 100
/** Kinds that repeat on one entry and are written once per window. */
const COALESCED_KINDS: ReadonlySet<ParkedRegistryEventDraft['kind']> = new Set([
  'strike-armed',
  'confirmation-look',
])
/** The coalescing memo is cleared of expired keys past this size. */
const MEMO_PRUNE_AT = 2000

export interface ParkedRegistryEventStoreDeps {
  readonly logger: IScopedLogger
  readonly ledger: EventLedgerCollection
  readonly newId?: () => string
  /** Injectable so the bound's behaviour is testable; production never passes it. */
  readonly maxRows?: number
  readonly trimEvery?: number
}

/** What a window read answers. */
export interface ParkedRegistryEventWindow {
  readonly events: readonly ParkedRegistryEventRecord[]
  /** `false`: the window starts before the ledger's first row, or hit the read cap — silence there is "not recorded". */
  readonly complete: boolean
}

export class ParkedRegistryEventStore {
  private readonly logger: IScopedLogger
  private readonly ledger: EventLedgerCollection
  private readonly newId: () => string
  private readonly maxRows: number
  private readonly trimEvery: number
  private sinceTrim = 0
  private readonly coalesced = new Map<string, number>()

  constructor(deps: ParkedRegistryEventStoreDeps) {
    this.logger = deps.logger
    this.ledger = deps.ledger
    this.newId = deps.newId ?? ((): string => globalThis.crypto.randomUUID())
    this.maxRows = deps.maxRows ?? MAX_PARKED_REGISTRY_EVENT_RECORDS
    this.trimEvery = deps.trimEvery ?? DEFAULT_TRIM_EVERY
  }

  /** Append one event. NEVER THROWS. Returns whether a row was written (a coalesced repeat is not). */
  async append(draft: ParkedRegistryEventDraft): Promise<boolean> {
    if (this.isCoalesced(draft)) return false
    try {
      const row = ParkedRegistryEventRecordSchema.parse({ id: this.newId(), ...draft })
      const { id, at, deviceId, ...rest } = row
      await this.ledger.insert({ id, at, deviceId, ...rest })
      this.sinceTrim += 1
      await this.trim()
      return true
    } catch (err) {
      this.logger.warn('parked-registry event ledger append failed — this event is not recorded', {
        tags: { deviceId: draft.deviceId },
        meta: {
          kind: draft.kind,
          entryId: draft.entryId,
          error: err instanceof Error ? err.message : String(err),
        },
      })
      return false
    }
  }

  private isCoalesced(draft: ParkedRegistryEventDraft): boolean {
    if (!COALESCED_KINDS.has(draft.kind)) return false
    const key = `${String(draft.deviceId)}:${draft.entryId ?? ''}:${draft.kind}`
    const last = this.coalesced.get(key)
    if (last !== undefined && draft.at - last < PARKED_REGISTRY_EVENT_COALESCE_MS) return true
    if (this.coalesced.size >= MEMO_PRUNE_AT) {
      for (const [k, at] of this.coalesced) {
        if (draft.at - at >= PARKED_REGISTRY_EVENT_COALESCE_MS) this.coalesced.delete(k)
      }
    }
    this.coalesced.set(key, draft.at)
    return false
  }

  private async trim(): Promise<void> {
    if (this.sinceTrim < this.trimEvery) return
    this.sinceTrim = 0
    try {
      const held = await this.ledger.count()
      const excess = held - this.maxRows
      if (excess <= 0) return
      const oldest = await this.ledger.query({
        orderBy: { field: 'at', direction: 'asc' },
        limit: excess,
      })
      const boundary = oldest.reduce<number>((acc, r) => {
        const at = r.data['at']
        return typeof at === 'number' && at > acc ? at : acc
      }, 0)
      if (boundary === 0) return
      const deleted = await this.ledger.deleteWhere({ whereBetween: { at: [0, boundary] } })
      this.logger.info('parked-registry event ledger trimmed to its ceiling', {
        meta: { held, ceiling: this.maxRows, deleted },
      })
    } catch (err) {
      this.logger.warn('parked-registry event ledger trim failed — the ledger will keep growing', {
        meta: { ceiling: this.maxRows, error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /** The oldest row's time, or `null` when the ledger holds nothing. */
  async firstAt(): Promise<number | null> {
    const rows = await this.ledger.query({ orderBy: { field: 'at', direction: 'asc' }, limit: 1 })
    const at = rows[0]?.data['at']
    return typeof at === 'number' ? at : null
  }

  /**
   * One camera's events in `[from, to]`, oldest first. Complete only when the
   * ledger had begun by `from` and the read cap was not reached: a window that
   * predates the ledger is "not recorded", never "no events".
   */
  async window(input: {
    deviceId: number
    from: number
    to: number
    limit: number
  }): Promise<ParkedRegistryEventWindow> {
    const first = await this.firstAt()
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
    return {
      events,
      complete: first !== null && first <= input.from && rows.length < input.limit,
    }
  }

  /** A deleted camera's rows leave with it (D865). Returns the rows removed. */
  async removeDevice(deviceId: number): Promise<number> {
    return this.ledger.deleteWhere({ where: { deviceId } })
  }

  /** Rows per camera, for the removal census. */
  async countByDevice(): Promise<ReadonlyMap<number, number>> {
    return new Map(await this.ledger.histogramDevice())
  }
}
