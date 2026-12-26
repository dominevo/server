/**
 * Capture of capability fields (D850, plan §5.3), driven by the GENERATED
 * history catalog — a field is recorded because its `*.cap.ts` says so, never
 * because someone listed it here.
 *
 * For a `DeviceStateChanged { deviceId, capName, slice }` the engine:
 *   1. ignores a cap with no catalog entry (the common case — cheap, uncounted);
 *   2. skips an opted-out device (counted), a device whose type is not yet
 *      known (parked, then replayed once the hub answers), and a `hub` /
 *      `container` (counted: not a real device);
 *   3. per field: skips an excluded device type, an absent or non-numeric value
 *      (null is UNKNOWN, never 0), then runs {@link decideCapture} against the
 *      last RECORDED value — change-only, deadband, capture floor;
 *   4. buffers the point for the batched write.
 *
 * A change inside the capture floor is kept PENDING and emitted when the floor
 * has passed ({@link CaptureEngine.tickPending}), so the end of a burst is never
 * lost. Reconcile ({@link CaptureEngine.reconcile}) restores what a dropped
 * event missed from the state mirror's snapshot.
 */
import {
  type CapabilityHistoryField,
  type CapabilityHistoryItems,
  type DeviceHistoryRefusalReason,
  type DeviceHistorySubject,
  DeviceType,
  type IScopedLogger,
  historyItemFieldPath,
  isPositionCap,
} from '@dominevo/types'
import type { HistoryCounters } from '../status/counters.js'
import type { SeriesRegistry } from '../store/series-registry.js'
import { identityOf, subjectIdOf } from '../store/series-registry.js'
import type { HistoryStore, MetricRecord } from '../store/history-store.js'
import { positionWrittenAt } from '../position-series.js'
import { CAP_KEY_PREFIX, capSeriesKey } from './cap-series-key.js'
import { type RecordedState, decideCapture, minIntervalOf } from './capture-filter.js'
import { type DeviceDirectory, isRealDeviceType } from './device-directory.js'
import { readNumeric, readPath } from './field-path.js'
import type { PointWriter } from './point-writer.js'

export { CAP_KEY_PREFIX, capSeriesKey } from './cap-series-key.js'

export type HistoryCatalog = Readonly<
  Record<string, Readonly<Record<string, CapabilityHistoryField>>>
>

/** Keyed-array series per cap (D917): the item key is the series scope. */
export type HistoryItemCatalog = Readonly<Record<string, CapabilityHistoryItems>>

/**
 * Items read from one slice's keyed array; beyond this the rest are not
 * captured (counted `item-overflow`). A consumables list holds a handful.
 */
export const MAX_ITEMS_PER_SLICE = 64
/** The longest item key that becomes a series scope (counted `item-key-invalid` beyond). */
export const MAX_ITEM_KEY_LENGTH = 128

/** The series key of an item field: `cap:<capName>.<path>[].<field>`. */
export function capItemSeriesKey(
  capName: string,
  items: CapabilityHistoryItems,
  field: string,
): string {
  return capSeriesKey(capName, historyItemFieldPath(items.path, field))
}

function humanize(capName: string, fieldPath: string): string {
  const field = fieldPath
    .replace(/([A-Z])/g, ' $1')
    .replace(/\./g, ' ')
    .toLowerCase()
  return `${capName.replace(/-/g, ' ')} ${field}`
}

function metricOf(
  key: string,
  capName: string,
  path: string,
  spec: CapabilityHistoryField,
  now: number,
): MetricRecord {
  return {
    key,
    source: 'cap',
    ownerAddon: 'device-history',
    subjectKind: 'device',
    kind: spec.kind,
    unit: spec.unit ?? null,
    displayName: spec.displayName ?? humanize(capName, path),
    ingest: 'points',
    declaredAt: now,
    values: spec.kind === 'enum' ? (spec.values ?? []) : null,
    rawRetentionDays: spec.rawRetentionDays ?? null,
    rollup: spec.rollup === 'none' ? 'none' : 'default',
  }
}

/** The metric rows of every catalog field and keyed-item field (owner `device-history`). */
export function catalogMetrics(
  catalog: HistoryCatalog,
  itemCatalog: HistoryItemCatalog,
  now: number,
): readonly MetricRecord[] {
  const fields = Object.entries(catalog).flatMap(([capName, specs]) =>
    Object.entries(specs).map(([path, spec]) =>
      metricOf(capSeriesKey(capName, path), capName, path, spec, now),
    ),
  )
  const items = Object.entries(itemCatalog).flatMap(([capName, block]) =>
    Object.entries(block.fields).map(([field, spec]) =>
      metricOf(capItemSeriesKey(capName, block, field), capName, field, spec, now),
    ),
  )
  return [...fields, ...items]
}

/**
 * Only a personal device changes owner with its position (D1250), so only its places are dated by
 * their slice and dropped with it. Any other source is healed like every other series.
 */
function isOwnedPosition(type: DeviceType, capName: string): boolean {
  return type === DeviceType.PersonalDevice && isPositionCap(capName)
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface PendingPoint {
  readonly key: string
  readonly subject: DeviceHistorySubject
  readonly scope: string
  readonly spec: CapabilityHistoryField
  readonly value: number
  /** When the reading was taken: what the backfill order guard compares against. */
  readonly at: number
}

interface ParkedSlice {
  readonly capName: string
  readonly slice: Readonly<Record<string, unknown>>
  readonly at: number
}

/** Devices waiting on a type lookup; beyond this the oldest is dropped (and counted). */
const MAX_PARKED_DEVICES = 5_000
/** Seeding reads the newest raw row of each cap series, this many at once. */
const SEED_CONCURRENCY = 8

export type SnapshotMap = Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>
>

export interface BackfillSample {
  readonly at: number
  readonly slice: Readonly<Record<string, unknown>>
}

export interface BackfillResult {
  readonly accepted: number
  readonly refused: readonly {
    key: string
    reason: DeviceHistoryRefusalReason
    count: number
  }[]
}

class RefusalTally {
  private readonly counts = new Map<
    string,
    { key: string; reason: DeviceHistoryRefusalReason; count: number }
  >()

  add(key: string, reason: DeviceHistoryRefusalReason, count: number): void {
    const entry = this.counts.get(`${key}|${reason}`)
    if (entry === undefined) this.counts.set(`${key}|${reason}`, { key, reason, count })
    else entry.count += count
  }

  list(): BackfillResult['refused'] {
    return [...this.counts.values()]
  }
}

export interface CaptureEngineDeps {
  readonly catalog: HistoryCatalog
  readonly itemCatalog: HistoryItemCatalog
  readonly registry: SeriesRegistry
  readonly store: HistoryStore
  readonly directory: DeviceDirectory
  readonly writer: PointWriter
  readonly optedOut: () => ReadonlySet<number>
  readonly counters: HistoryCounters
  readonly logger: IScopedLogger
  readonly clock: () => number
}

export class CaptureEngine {
  private readonly recorded = new Map<string, RecordedState>()
  private readonly pending = new Map<string, PendingPoint>()
  /** Position series whose slice was emptied: the next point is compared with nothing (D1250). */
  private readonly emptied = new Set<string>()
  private readonly parked = new Map<number, Map<string, ParkedSlice>>()
  /** Set only while {@link backfill} runs (synchronously): the refusals it collects, by series. */
  private backfilling: RefusalTally | null = null

  constructor(private readonly deps: CaptureEngineDeps) {}

  /** Learn the last recorded value of every cap series from the store, so a restart repeats nothing. */
  async seed(): Promise<void> {
    const { registry, store } = this.deps
    const capSeries = registry.all().filter((s) => s.key.startsWith(CAP_KEY_PREFIX))
    for (let i = 0; i < capSeries.length; i += SEED_CONCURRENCY) {
      await Promise.all(
        capSeries.slice(i, i + SEED_CONCURRENCY).map(async (series) => {
          const newest = await store.rawBefore(series.id, Number.MAX_SAFE_INTEGER)
          if (newest === null) return
          this.recorded.set(identityOf(series.key, series.subject, series.scope), newest)
        }),
      )
    }
  }

  /** One `DeviceStateChanged`. Synchronous: the bus must never wait on us. */
  handleState(
    deviceId: number,
    capName: string,
    slice: Readonly<Record<string, unknown>>,
    at: number,
  ): void {
    const fields = this.deps.catalog[capName]
    const items = this.deps.itemCatalog[capName]
    if (fields === undefined && items === undefined) return
    const { counters, directory } = this.deps
    counters.eventsSeen += 1
    if (this.deps.optedOut().has(deviceId)) {
      counters.skip('opted-out')
      return
    }
    const type = directory.typeOf(deviceId)
    if (type === undefined) {
      this.park(deviceId, capName, slice, at)
      return
    }
    if (!isRealDeviceType(type)) {
      counters.skip('not-a-real-device')
      return
    }
    this.captureSlice(deviceId, type, capName, slice, at, false)
  }

  /**
   * A trail observed earlier (planning#1317): each sample goes through the live capture rules,
   * stamped at its own `at`. A sample is never recorded before the newest point its series
   * already holds (`out-of-order`: a series never goes back, and the live path stamps with the
   * clock), nor ahead of `now` (`out-of-range`). Samples are applied oldest first. The capture
   * floor does NOT apply (a trail is history, not a live burst): deadband and change-only do, so
   * each changed fix is one point at its own time, and the live event that follows with the
   * newest fix's slice finds it recorded and writes nothing. An unknown cap is `unknown-cap`, a
   * slice with no catalogued reading `no-history-field` (not accepted).
   */
  async backfill(
    deviceId: number,
    capName: string,
    samples: readonly BackfillSample[],
    now: number,
  ): Promise<BackfillResult> {
    const refusals = new RefusalTally()
    const refuseAll = (key: string, reason: DeviceHistoryRefusalReason): BackfillResult => {
      refusals.add(key, reason, samples.length)
      return { accepted: 0, refused: refusals.list() }
    }
    const capKey = `cap:${capName}`
    if (this.deps.catalog[capName] === undefined && this.deps.itemCatalog[capName] === undefined) {
      return refuseAll(capKey, 'unknown-cap')
    }
    const optedOut = this.deps.optedOut().has(deviceId)
    // The live path parks a device it does not know and looks it up; a batch asks here, or the
    // first trail of a device registered since the last listing would be refused.
    const type = optedOut ? undefined : await this.deps.directory.ensure(deviceId)
    if (optedOut || type === undefined || !isRealDeviceType(type)) {
      const reason = optedOut ? 'opted-out' : 'not-a-real-device'
      this.deps.counters.skip(reason, samples.length)
      return refuseAll(capKey, reason)
    }
    const unreadable = await this.hydrate(deviceId, capName)
    if (unreadable !== null) return refuseAll(unreadable, 'unverifiable')
    this.backfilling = refusals
    let accepted = 0
    try {
      for (const sample of [...samples].sort((x, y) => x.at - y.at)) {
        if (sample.at > now) {
          refusals.add(capKey, 'out-of-range', 1)
          continue
        }
        if (!this.captureSlice(deviceId, type, capName, sample.slice, sample.at, false)) {
          refusals.add(capKey, 'no-history-field', 1)
          continue
        }
        accepted += 1
      }
    } finally {
      this.backfilling = null
    }
    return { accepted, refused: refusals.list() }
  }

  /**
   * Make sure the newest stored point of each scalar series of a cap is known before the order
   * guard runs (D49: a failed read changes nothing). Returns the key whose read failed, else
   * `null`. Keyed-item series are not hydrated (their scopes are only known from a slice).
   */
  private async hydrate(deviceId: number, capName: string): Promise<string | null> {
    for (const path of Object.keys(this.deps.catalog[capName] ?? {})) {
      const key = capSeriesKey(capName, path)
      const identity = identityOf(key, `d:${deviceId}`, '')
      if (this.recorded.has(identity)) continue
      const series = this.deps.registry.find(key, `d:${deviceId}`, '')
      if (series === undefined) continue
      try {
        const newest = await this.deps.store.rawBefore(series.id, Number.MAX_SAFE_INTEGER)
        if (newest !== null && !this.recorded.has(identity)) this.recorded.set(identity, newest)
      } catch (err: unknown) {
        this.deps.logger.warn(
          'history backfill refused: the newest stored point could not be read',
          {
            tags: { deviceId },
            meta: { key, error: err instanceof Error ? err.message : String(err) },
          },
        )
        return key
      }
    }
    return null
  }

  /** Every catalogued field and keyed item of one cap slice, for a real device. */
  private captureSlice(
    deviceId: number,
    type: DeviceType,
    capName: string,
    slice: Readonly<Record<string, unknown>>,
    at: number,
    reconciling: boolean,
  ): boolean {
    let read = false
    for (const [path, spec] of Object.entries(this.deps.catalog[capName] ?? {})) {
      if (spec.excludeDeviceTypes?.includes(type) === true) {
        if (!reconciling) this.deps.counters.skip('excluded-device-type')
        continue
      }
      const key = capSeriesKey(capName, path)
      const value = this.readValue(slice, key, path, spec)
      if (value === null) {
        // A phone's position that is gone takes the one still waiting for its floor with it (D1250).
        if (isOwnedPosition(type, capName)) {
          this.pending.delete(identityOf(key, `d:${deviceId}`, ''))
        }
        continue
      }
      read = true
      if (
        reconciling &&
        isOwnedPosition(type, capName) &&
        !this.isNewer(deviceId, key, value, at)
      ) {
        continue
      }
      this.consider(deviceId, key, '', spec, value, at, reconciling)
    }
    if (!read && isOwnedPosition(type, capName)) this.markEmptied(deviceId, capName)
    const items = this.deps.itemCatalog[capName]
    if (items !== undefined) {
      if (this.captureItems(deviceId, type, capName, items, slice, at, reconciling)) read = true
    }
    return read
  }

  /**
   * A phone's position was emptied, as a change of owner does. The next place is recorded even when
   * it is the one before: the new owner reads nothing older, and a point skipped as unchanged would
   * leave them with no position. The time of the newest point still counts for the order.
   */
  private markEmptied(deviceId: number, capName: string): void {
    for (const path of Object.keys(this.deps.catalog[capName] ?? {})) {
      this.emptied.add(identityOf(capSeriesKey(capName, path), `d:${deviceId}`, ''))
    }
  }

  /** False (and counted) for a value a reconcile found that is older than the newest point known. */
  private isNewer(deviceId: number, key: string, value: number, at: number): boolean {
    const identity = identityOf(key, `d:${deviceId}`, '')
    const recorded = this.recorded.get(identity)
    const newestTs = Math.max(
      recorded?.ts ?? Number.NEGATIVE_INFINITY,
      this.pending.get(identity)?.at ?? Number.NEGATIVE_INFINITY,
    )
    if (at >= newestTs || recorded?.value === value) return true
    this.deps.counters.skip('position-not-newer')
    return false
  }

  /**
   * A keyed array (D917): each item with a usable key contributes its fields
   * under that key as the series scope. A value that is not an array is no
   * reading; an item without a string key cannot be followed and is counted.
   */
  private captureItems(
    deviceId: number,
    type: DeviceType,
    capName: string,
    items: CapabilityHistoryItems,
    slice: Readonly<Record<string, unknown>>,
    at: number,
    reconciling: boolean,
  ): boolean {
    const list = readPath(slice, items.path)
    if (!Array.isArray(list)) return false
    let read = false
    const { counters } = this.deps
    if (list.length > MAX_ITEMS_PER_SLICE) {
      counters.skip('item-overflow', list.length - MAX_ITEMS_PER_SLICE)
    }
    for (const entry of list.slice(0, MAX_ITEMS_PER_SLICE)) {
      const scope = isRecord(entry) ? entry[items.key] : undefined
      if (
        !isRecord(entry) ||
        typeof scope !== 'string' ||
        scope.length === 0 ||
        scope.length > MAX_ITEM_KEY_LENGTH
      ) {
        counters.skip('item-key-invalid')
        continue
      }
      for (const [field, spec] of Object.entries(items.fields)) {
        if (spec.excludeDeviceTypes?.includes(type) === true) continue
        const key = capItemSeriesKey(capName, items, field)
        const value = this.readValue(entry, key, field, spec)
        if (value === null) continue
        read = true
        this.consider(deviceId, key, scope, spec, value, at, reconciling)
      }
    }
    return read
  }

  /**
   * The number a field contributes, or `null` (not a reading — never 0). An
   * `enum` state becomes the ordinal of its value in the metric's list; a value
   * the full list cannot take is refused and counted (`enum-overflow`).
   */
  private readValue(
    slice: Readonly<Record<string, unknown>>,
    key: string,
    path: string,
    spec: CapabilityHistoryField,
  ): number | null {
    if (spec.skipWhenSet !== undefined) {
      const gate = readPath(slice, spec.skipWhenSet)
      if (gate !== undefined && gate !== null) return null
    }
    if (spec.kind !== 'enum') return readNumeric(slice, path, spec.kind)
    const raw = readPath(slice, path)
    if (typeof raw !== 'string' || raw.length === 0) return null
    const ordinal = this.deps.registry.ordinalOf(key, raw)
    if (ordinal === null) this.deps.counters.skip('enum-overflow')
    return ordinal
  }

  private consider(
    deviceId: number,
    key: string,
    scope: string,
    spec: CapabilityHistoryField,
    value: number,
    at: number,
    reconciling: boolean,
  ): void {
    const subject: DeviceHistorySubject = { kind: 'device', deviceId }
    const identity = identityOf(key, `d:${deviceId}`, scope)
    const newestTs = Math.max(
      this.recorded.get(identity)?.ts ?? Number.NEGATIVE_INFINITY,
      this.pending.get(identity)?.at ?? Number.NEGATIVE_INFINITY,
    )
    if (this.backfilling !== null && at < newestTs) {
      this.backfilling.add(key, 'out-of-order', 1)
      return
    }
    const last = this.emptied.has(identity) ? null : (this.recorded.get(identity) ?? null)
    const decision = decideCapture(spec, last, value, at, {
      ignoreFloor: reconciling || this.backfilling !== null,
    })
    if (decision.action === 'emit') {
      this.emit(identity, key, subject, scope, value, at)
      if (reconciling) this.deps.counters.reconciledPoints += 1
      return
    }
    if (decision.action === 'defer') {
      this.pending.set(identity, { key, subject, scope, spec, value, at })
      return
    }
    // The current value is NOT worth a point; anything pending for it is stale.
    this.pending.delete(identity)
    this.deps.counters.skip(decision.reason)
  }

  private emit(
    identity: string,
    key: string,
    subject: DeviceHistorySubject,
    scope: string,
    value: number,
    ts: number,
  ): void {
    this.recorded.set(identity, { value, ts })
    this.pending.delete(identity)
    this.emptied.delete(identity)
    this.deps.counters.pointsEmitted += 1
    this.deps.writer.enqueue({ key, subject, scope, ts, value })
  }

  /** Emit every pending change whose capture floor has passed, stamped where the floor ended. */
  tickPending(now: number): void {
    for (const [identity, p] of this.pending) {
      const recorded = this.recorded.get(identity)
      const deviceId = p.subject.kind === 'device' ? p.subject.deviceId : -1
      if (this.deps.optedOut().has(deviceId)) {
        this.pending.delete(identity)
        this.deps.counters.skip('opted-out')
        continue
      }
      const notBefore = (recorded?.ts ?? now) + minIntervalOf(p.spec)
      if (now < notBefore) continue
      this.emit(identity, p.key, p.subject, p.scope, p.value, notBefore)
      this.deps.counters.trailingEmitted += 1
    }
  }

  // ── devices whose type is not known yet ────────────────────────────

  private park(
    deviceId: number,
    capName: string,
    slice: Readonly<Record<string, unknown>>,
    at: number,
  ): void {
    const existing = this.parked.get(deviceId)
    if (existing !== undefined) {
      existing.set(capName, { capName, slice, at })
      return
    }
    if (this.parked.size >= MAX_PARKED_DEVICES) {
      const oldest = this.parked.keys().next()
      if (oldest.done !== true) this.parked.delete(oldest.value)
      this.deps.counters.skip('parked-overflow')
    }
    this.parked.set(deviceId, new Map([[capName, { capName, slice, at }]]))
    void this.deps.directory.ensure(deviceId).then((type) => {
      const waiting = this.parked.get(deviceId)
      this.parked.delete(deviceId)
      if (waiting === undefined) return
      if (type === undefined) {
        this.deps.counters.skip('unknown-device', waiting.size)
        return
      }
      for (const p of waiting.values()) this.handleState(deviceId, p.capName, p.slice, p.at)
    })
  }

  // ── reconcile ──────────────────────────────────────────────────────

  /**
   * Restore a missed change from the state mirror's whole snapshot: a field whose
   * value differs from the last recorded one gets a point stamped `now`. A position of a personal device is stamped
   * with the time its slice was written instead, and left out when that is not known or older than
   * the newest point: stamped `now`, the last place of a former owner would be read as the new
   * owner's (D1250).
   * Additive only — it never removes anything, and a snapshot that could not be
   * read is the CALLER's failure to count (D49), not an empty snapshot.
   */
  reconcile(snapshots: SnapshotMap, now: number): void {
    const optedOut = this.deps.optedOut()
    for (const [deviceKey, caps] of Object.entries(snapshots)) {
      const deviceId = Number(deviceKey)
      if (!Number.isInteger(deviceId) || optedOut.has(deviceId)) continue
      const type = this.deps.directory.typeOf(deviceId)
      if (type === undefined || !isRealDeviceType(type)) continue
      for (const [capName, slice] of Object.entries(caps)) {
        const at = isOwnedPosition(type, capName) ? positionWrittenAt(slice) : now
        if (at === null) {
          this.deps.counters.skip('position-not-newer')
          continue
        }
        this.captureSlice(deviceId, type, capName, slice, Math.min(at, now), true)
      }
    }
  }

  /**
   * Forget what was "recorded" for points that never reached the store (dropped),
   * so the next change-only comparison — and the next reconcile — starts from what
   * is really there instead of leaving a hole until the value moves.
   */
  forget(
    points: readonly {
      key: string
      subject: DeviceHistorySubject
      scope: string
    }[],
  ): void {
    for (const p of points) {
      const identity = identityOf(p.key, subjectIdOf(p.subject), p.scope)
      this.recorded.delete(identity)
      this.pending.delete(identity)
    }
  }

  /** A purged series leaves no state behind. */
  forgetSeries(series: { key: string; subject: string; scope: string }): void {
    const identity = identityOf(series.key, series.subject, series.scope)
    this.recorded.delete(identity)
    this.pending.delete(identity)
    this.emptied.delete(identity)
  }

  /** For status and specs. */
  pendingCount(): number {
    return this.pending.size
  }

  /** The last recorded state of a series, for specs. */
  lastRecorded(key: string, subjectId: string, scope = ''): RecordedState | undefined {
    return this.recorded.get(identityOf(key, subjectId, scope))
  }
}
