/**
 * WidgetWatch (planning#1443): learns what each phone's widgets show from the reads the phone
 * itself makes, and tells that phone's widgets to reload when a discrete fact of it changed.
 *
 * What a phone shows is what its widgets last read: `deviceTiles.getTiles` and `readValues`
 * arrive with the phone's device credential, so the provider hands each answer to `recordTiles` /
 * `recordValues` with the caller. Nothing else reports it; a restart forgets it and the next
 * timeline rebuilds it (events are telemetry, D8: a lost one costs a late widget).
 *
 * On a `DeviceStateChanged` of a device a phone shows, after a short settle, the watch re-reads
 * that phone's entries through the SAME reader AS the recorded caller (so every visibility rule
 * applies, never widened) and compares fingerprints (`fingerprint.ts`). Same: nothing. This is
 * also why the phone's own tap sends no push: its reload already re-read the new state and
 * recorded it. A failed re-read is not a change.
 *
 * A phone's pushes are rationed (`ReloadBudget`). When the ration is empty the change is kept and
 * ONE trailing push goes when it allows, re-checked right before, so the last state arrives and
 * a flapping device that settles where the phone already is sends nothing.
 */
import { EventCategory } from '@dominevo/types'
import type {
  CapCaller,
  DeviceTile,
  IScopedLogger,
  Locale,
  PersonalDeviceReloadWidgetsResult,
  ReadValueItem,
  ReadValueResult,
} from '@dominevo/types'
import { PERSONAL_DEVICE_WIDGET_RELOAD_UNREACHABLE } from '@dominevo/types'
import { z } from 'zod'
import { READ_FAILED, tileFingerprint, valueFingerprint, type Fingerprint } from './fingerprint.js'
import { DEFAULT_RELOAD_LIMITS, ReloadBudget, type ReloadBudgetLimits } from './reload-budget.js'

/** The reads a re-read goes through: the provider's own, without recording the re-read itself. */
export interface WidgetReader {
  tiles(
    caller: CapCaller,
    deviceIds: readonly number[],
    locale: Locale | undefined,
  ): Promise<readonly (DeviceTile | null)[]>
  values(caller: CapCaller, items: readonly ReadValueItem[]): Promise<readonly ReadValueResult[]>
}

/** What the device-tiles provider calls after it answered. Never throws, never awaits. */
export interface WidgetWatchTap {
  bindReader(reader: WidgetReader): void
  recordTiles(
    caller: CapCaller,
    locale: Locale | undefined,
    deviceIds: readonly number[],
    tiles: readonly (DeviceTile | null)[],
  ): void
  recordValues(
    caller: CapCaller,
    items: readonly ReadValueItem[],
    results: readonly ReadValueResult[],
  ): void
}

/** The clock and timers, injected: a spec drives them, production passes the real ones. */
export interface WatchClock {
  now(): number
  /** Runs `fn` once after `ms`; the returned function cancels it. */
  schedule(fn: () => void, ms: number): () => void
}

export interface WidgetWatchDeps {
  readonly eventBus: {
    subscribe(
      filter: { readonly category: string },
      handler: (event: { readonly data: Readonly<Record<string, unknown>> }) => void,
    ): () => void
  }
  /** Tells one phone's widgets to reload (personal-devices). */
  readonly reload: (phoneDeviceId: number) => Promise<PersonalDeviceReloadWidgetsResult>
  readonly logger: IScopedLogger
  readonly clock: WatchClock
  readonly limits?: ReloadBudgetLimits
  readonly tuning?: Partial<WidgetWatchTuning>
}

export interface WidgetWatchTuning {
  /** A burst of events for one phone is read once, this long after the first. */
  readonly settleMs: number
  /** The entries kept per phone; the least recently read go first. */
  readonly maxEntriesPerPhone: number
  /** An entry nobody read for this long is forgotten. */
  readonly entryTtlMs: number
  /** A phone that cannot take a reload push is not watched again for this long. */
  readonly incapableMs: number
}

export const DEFAULT_WATCH_TUNING: WidgetWatchTuning = {
  settleMs: 2_000,
  maxEntriesPerPhone: 256,
  entryTtlMs: 24 * 60 * 60_000,
  incapableMs: 10 * 60_000,
}

const StateChangedSchema = z.object({ deviceId: z.number().int() })

/** One thing a phone shows, and the fingerprint of what it was last served. */
interface Entry {
  readonly key: string
  readonly kind: 'tile' | 'value'
  /** Every device whose change may move this entry (a container's tile is its child's). */
  readonly watched: readonly number[]
  readonly baseline: string
  readonly readAt: number
  readonly locale: Locale | undefined
  readonly item: ReadValueItem | undefined
  readonly deviceId: number
}

interface Phone {
  readonly caller: CapCaller
  readonly entries: ReadonlyMap<string, Entry>
  /** Entries whose device changed and wait for their re-read. */
  readonly dirty: ReadonlySet<string>
  /** Entries that differ from what the phone shows, with the fingerprint to tell it. */
  readonly stale: ReadonlyMap<string, string>
  readonly cancelSettle: (() => void) | null
  readonly cancelTrailing: (() => void) | null
  readonly sending: boolean
  readonly incapableUntil: number
}

const valueKeyOf = (item: ReadValueItem): string | null =>
  item.source !== undefined && item.source !== 'device' ? null : valueKey(item)

function valueKey(item: ReadValueItem): string {
  return JSON.stringify([item.deviceId ?? null, item.cap ?? null, item.path ?? null])
}

export class WidgetWatch implements WidgetWatchTap {
  private phones: ReadonlyMap<number, Phone> = new Map()
  /** device id -> phones that show it. */
  private byDevice: ReadonlyMap<number, ReadonlySet<number>> = new Map()
  private readonly budgets = new Map<number, ReloadBudget>()
  private reader: WidgetReader | null = null
  private unsubscribe: (() => void) | null = null
  private disposed = false
  private readonly limits: ReloadBudgetLimits
  private readonly tuning: WidgetWatchTuning

  constructor(private readonly deps: WidgetWatchDeps) {
    this.limits = deps.limits ?? DEFAULT_RELOAD_LIMITS
    this.tuning = { ...DEFAULT_WATCH_TUNING, ...deps.tuning }
  }

  start(): void {
    if (this.unsubscribe !== null || this.disposed) return
    this.unsubscribe = this.deps.eventBus.subscribe(
      { category: EventCategory.DeviceStateChanged },
      (event) => {
        const parsed = StateChangedSchema.safeParse(event.data)
        if (parsed.success) this.onStateChanged(parsed.data.deviceId)
      },
    )
  }

  /** Stops the subscription and every timer; nothing runs after it, a read in flight is dropped. */
  dispose(): void {
    this.disposed = true
    this.unsubscribe?.()
    this.unsubscribe = null
    for (const phone of this.phones.values()) {
      phone.cancelSettle?.()
      phone.cancelTrailing?.()
    }
    this.phones = new Map()
    this.byDevice = new Map()
    this.budgets.clear()
  }

  bindReader(reader: WidgetReader): void {
    this.reader = reader
  }

  // ── recording ───────────────────────────────────────────────────────

  recordTiles(
    caller: CapCaller,
    locale: Locale | undefined,
    deviceIds: readonly number[],
    tiles: readonly (DeviceTile | null)[],
  ): void {
    const phoneId = caller.deviceBinding
    if (phoneId === undefined || this.disposed) return
    const now = this.deps.clock.now()
    const entries: Entry[] = []
    deviceIds.forEach((deviceId, i) => {
      const tile = tiles[i] ?? null
      const watched = tile === null ? [deviceId] : [...new Set([deviceId, tile.authority])]
      entries.push({
        key: `t:${deviceId}`,
        kind: 'tile',
        watched,
        baseline: tileFingerprint(tile),
        readAt: now,
        locale,
        item: undefined,
        deviceId,
      })
    })
    this.record(phoneId, caller, entries)
  }

  recordValues(
    caller: CapCaller,
    items: readonly ReadValueItem[],
    results: readonly ReadValueResult[],
  ): void {
    const phoneId = caller.deviceBinding
    if (phoneId === undefined || this.disposed) return
    const now = this.deps.clock.now()
    const entries: Entry[] = []
    items.forEach((item, i) => {
      const result = results[i]
      const key = valueKeyOf(item)
      if (result === undefined || key === null || item.deviceId === undefined) return
      const fp = valueFingerprint(result)
      if (fp === READ_FAILED) return
      entries.push({
        key: `v:${key}`,
        kind: 'value',
        watched: [item.deviceId],
        baseline: fp,
        readAt: now,
        locale: undefined,
        item,
        deviceId: item.deviceId,
      })
    })
    this.record(phoneId, caller, entries)
  }

  /** The phone just read these: they are what it shows now, so nothing about them is stale. */
  private record(phoneId: number, caller: CapCaller, fresh: readonly Entry[]): void {
    if (fresh.length === 0) return
    const now = this.deps.clock.now()
    const before = this.phones.get(phoneId)
    const entries = new Map<string, Entry>()
    for (const [key, entry] of before?.entries ?? []) {
      if (now - entry.readAt <= this.tuning.entryTtlMs) entries.set(key, entry)
    }
    const stale = new Map(before?.stale ?? [])
    const dirty = new Set(before?.dirty ?? [])
    for (const entry of fresh) {
      entries.set(entry.key, entry)
      stale.delete(entry.key)
      dirty.delete(entry.key)
    }
    const kept = this.trimmed(entries)
    for (const key of [...stale.keys()]) if (!kept.has(key)) stale.delete(key)
    for (const key of [...dirty]) if (!kept.has(key)) dirty.delete(key)
    this.put(phoneId, {
      caller,
      entries: kept,
      dirty,
      stale,
      cancelSettle: before?.cancelSettle ?? null,
      cancelTrailing: before?.cancelTrailing ?? null,
      sending: before?.sending ?? false,
      incapableUntil: before?.incapableUntil ?? 0,
    })
  }

  private trimmed(entries: Map<string, Entry>): ReadonlyMap<string, Entry> {
    if (entries.size <= this.tuning.maxEntriesPerPhone) return entries
    const newest = [...entries.values()]
      .toSorted((a, b) => b.readAt - a.readAt)
      .slice(0, this.tuning.maxEntriesPerPhone)
    return new Map(newest.map((e) => [e.key, e]))
  }

  /** Replaces a phone's state and keeps the device index in step. */
  private put(phoneId: number, phone: Phone): void {
    const previous = this.phones.get(phoneId)
    const phones = new Map(this.phones)
    phones.set(phoneId, phone)
    this.phones = phones
    const index = new Map(this.byDevice)
    for (const entry of previous?.entries.values() ?? []) {
      for (const id of entry.watched) {
        const set = new Set(index.get(id))
        set.delete(phoneId)
        if (set.size === 0) index.delete(id)
        else index.set(id, set)
      }
    }
    for (const entry of phone.entries.values()) {
      for (const id of entry.watched) index.set(id, new Set(index.get(id)).add(phoneId))
    }
    this.byDevice = index
  }

  private patch(phoneId: number, changes: Partial<Phone>): Phone | null {
    const phone = this.phones.get(phoneId)
    if (phone === undefined) return null
    const next = { ...phone, ...changes }
    this.put(phoneId, next)
    return next
  }

  // ── watching ────────────────────────────────────────────────────────

  private onStateChanged(deviceId: number): void {
    const phoneIds = this.byDevice.get(deviceId)
    if (phoneIds === undefined || this.disposed) return
    const now = this.deps.clock.now()
    for (const phoneId of phoneIds) {
      const phone = this.phones.get(phoneId)
      if (phone === undefined || phone.incapableUntil > now) continue
      const touched = [...phone.entries.values()].filter(
        (e) => e.watched.includes(deviceId) && now - e.readAt <= this.tuning.entryTtlMs,
      )
      if (touched.length === 0) continue
      const dirty = new Set(phone.dirty)
      for (const e of touched) dirty.add(e.key)
      const cancelSettle =
        phone.cancelSettle ??
        this.deps.clock.schedule(() => void this.settle(phoneId), this.tuning.settleMs)
      this.patch(phoneId, { dirty, cancelSettle })
    }
  }

  /** The settle timer fired: re-read what changed, then decide whether the phone must hear of it. */
  private async settle(phoneId: number): Promise<void> {
    const phone = this.patch(phoneId, { cancelSettle: null })
    if (phone === null) return
    const keys = new Set(phone.dirty)
    this.patch(phoneId, { dirty: new Set() })
    await this.recheck(phoneId, keys)
  }

  /** The trailing timer fired: re-check what is still believed stale, then send if it still is. */
  private async trail(phoneId: number): Promise<void> {
    const phone = this.patch(phoneId, { cancelTrailing: null })
    if (phone === null) return
    await this.recheck(phoneId, new Set([...phone.stale.keys(), ...phone.dirty]))
  }

  private async recheck(phoneId: number, keys: ReadonlySet<string>): Promise<void> {
    const phone = this.phones.get(phoneId)
    const reader = this.reader
    if (phone === undefined || reader === null || keys.size === 0) {
      if (phone !== undefined) this.consider(phoneId)
      return
    }
    const entries = [...keys]
      .map((key) => phone.entries.get(key))
      .filter((e): e is Entry => e !== undefined)
    const fresh = await this.reread(phoneId, phone.caller, entries, reader)
    if (this.disposed) return
    const latest = this.phones.get(phoneId)
    if (latest === undefined) return
    const stale = new Map(latest.stale)
    for (const [key, fp] of fresh) {
      const entry = latest.entries.get(key)
      if (entry === undefined || fp === READ_FAILED) continue
      if (fp === entry.baseline) stale.delete(key)
      else stale.set(key, fp)
    }
    this.patch(phoneId, { stale })
    this.consider(phoneId)
  }

  /** The fingerprint of each entry as the phone's own caller reads it now. A failed read is absent. */
  private async reread(
    phoneId: number,
    caller: CapCaller,
    entries: readonly Entry[],
    reader: WidgetReader,
  ): Promise<ReadonlyMap<string, Fingerprint>> {
    const out = new Map<string, Fingerprint>()
    const tiles = entries.filter((e) => e.kind === 'tile')
    const byLocale = new Map<Locale | undefined, Entry[]>()
    for (const e of tiles) byLocale.set(e.locale, [...(byLocale.get(e.locale) ?? []), e])
    for (const [locale, group] of byLocale) {
      try {
        const answer = await reader.tiles(
          caller,
          group.map((e) => e.deviceId),
          locale,
        )
        group.forEach((e, i) => {
          const tile = answer[i] ?? null
          // A tile that was there and now is not may be a failed read dressed as absence.
          if (tile === null && e.baseline !== 'absent') return
          out.set(e.key, tileFingerprint(tile))
        })
      } catch (err) {
        this.readFailed(phoneId, 'tiles', err)
      }
    }
    const values = entries.filter((e) => e.kind === 'value' && e.item !== undefined)
    if (values.length > 0) {
      try {
        const answer = await reader.values(
          caller,
          values.flatMap((e) => (e.item === undefined ? [] : [e.item])),
        )
        values.forEach((e, i) => {
          const result = answer[i]
          if (result !== undefined) out.set(e.key, valueFingerprint(result))
        })
      } catch (err) {
        this.readFailed(phoneId, 'values', err)
      }
    }
    return out
  }

  private readFailed(phoneId: number, what: string, err: unknown): void {
    this.deps.logger.warn('widget watch re-read failed — the phone is left as it is', {
      tags: { deviceId: phoneId },
      meta: { read: what, error: err instanceof Error ? err.message : String(err) },
    })
  }

  /** Something is stale: send now when the ration allows, else keep one trailing push. */
  private consider(phoneId: number): void {
    const phone = this.phones.get(phoneId)
    if (phone === undefined || this.disposed || phone.stale.size === 0 || phone.sending) return
    if (phone.cancelTrailing !== null) return
    const budget = this.budgetOf(phoneId)
    const wait = budget.waitMs(this.deps.clock.now())
    if (wait > 0) {
      const cancelTrailing = this.deps.clock.schedule(() => void this.trail(phoneId), wait)
      this.patch(phoneId, { cancelTrailing })
      return
    }
    void this.send(phoneId, phone)
  }

  private budgetOf(phoneId: number): ReloadBudget {
    const existing = this.budgets.get(phoneId)
    if (existing !== undefined) return existing
    const made = new ReloadBudget(this.limits, this.deps.clock.now())
    this.budgets.set(phoneId, made)
    return made
  }

  private async send(phoneId: number, phone: Phone): Promise<void> {
    const budget = this.budgetOf(phoneId)
    budget.spend(this.deps.clock.now())
    // What the phone is told is what it will show once it reloads: no second push for it.
    const entries = new Map(phone.entries)
    for (const [key, fp] of phone.stale) {
      const entry = entries.get(key)
      if (entry !== undefined) entries.set(key, { ...entry, baseline: fp })
    }
    const changed = [...phone.stale.keys()].flatMap((key) => phone.entries.get(key)?.deviceId ?? [])
    this.patch(phoneId, { entries, stale: new Map(), sending: true })
    this.deps.logger.info('widget reload push requested', {
      tags: { deviceId: phoneId },
      meta: { cause: 'discrete-state-change', changedDevices: changed },
    })
    let result: PersonalDeviceReloadWidgetsResult | null = null
    try {
      result = await this.deps.reload(phoneId)
    } catch (err) {
      this.deps.logger.warn('widget reload push failed to reach personal devices', {
        tags: { deviceId: phoneId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
    if (this.disposed) return
    if (result?.status === 'dropped') this.onDropped(phoneId, budget, result.reason)
    const after = this.patch(phoneId, { sending: false })
    if (after !== null) this.consider(phoneId)
  }

  private onDropped(phoneId: number, budget: ReloadBudget, reason: string): void {
    if (!PERSONAL_DEVICE_WIDGET_RELOAD_UNREACHABLE.some((r) => r === reason)) return
    // This phone cannot take a reload: stop reading for it for a while, and keep its ration.
    budget.refund()
    this.patch(phoneId, {
      incapableUntil: this.deps.clock.now() + this.tuning.incapableMs,
      stale: new Map(),
      dirty: new Set(),
    })
  }
}
