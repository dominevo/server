/**
 * The hub-process mirror of every device's persisted `parentDeviceId`, `type`
 * and `location` — and the rule that decides how much of the fleet a device
 * event is allowed to make it re-read.
 *
 * ## Why the mirror exists at all
 *
 * The scope matcher's parent→child accessory inheritance (`getDeviceAncestors`
 * in `trpc.context.ts`) needs a deviceId's ancestor chain on EVERY scoped
 * request, synchronously. The hub `DeviceRegistry` only knows devices
 * registered IN the hub process, so it is EMPTY for every forked provider
 * (reolink, hikvision, …): a grant on a forked camera never reached its
 * siren/floodlight/PIR children (measured 0/6 providers inherited). The
 * authoritative parentage lives in the device-manager's persisted meta.
 *
 * ## The number this file exists to explain
 *
 * `FleetReadCensus` on the live hub, 120-second boot window, 2026-08-27
 * (four consecutive boots, 4 886 / 4 904 / 4 910 / 4 960):
 *
 *     site  DeviceRowStore.list < DeviceRowStore.listFleet < listAll
 *     calls 4 904      rows 4 987 368      perMin 2 451
 *
 * 4 987 368 ÷ 4 904 = **1 017.0** — the whole fleet, every single call. The
 * same census puts the boot's device count at 1 017 and the per-device chains
 * (`allocateDeviceId`, `getChildren`) at ~1 024 calls each, so this site is
 * ~4.8 reads per device.
 *
 * The refresh was already single-flighted (`single-flight-refresh.ts`) and
 * that was not enough, because single-flight bounds CONCURRENCY, not RATE: the
 * follow-up starts the instant the previous run ends, so a burst that keeps
 * producing events for two minutes produces rebuilds for two minutes. The
 * missing bound is not a timer — it is the observation that **a mirror of
 * three fields must not re-read a thousand rows because one device's `name`
 * changed.** Two rules, both here:
 *
 *  1. An event that names a meta `field` this mirror does not hold changes
 *     nothing, and asks for nothing ({@link MIRROR_IRRELEVANT_META_FIELDS}).
 *  2. An event that does change something changes it for ONE device, so the
 *     re-read is `listAll({ deviceIds: [that one] })` — the narrow read
 *     `device-queries.ts#listAll` has supported since the linked-devices panel
 *     needed it. Only the boot warm (`SystemAddonsReady`) reads the fleet.
 *
 * ## Why the irrelevant-field list is a DENY list
 *
 * The tempting shape is an allow list of the fields the mirror holds
 * (`location`, `type`). It is the wrong direction: a field added to
 * `device-meta-actions.ts` later would silently stop being mirrored, and the
 * symptom is a grant that quietly does not apply. A deny list fails the other
 * way — an unrecognised field costs ONE row and stays correct. The list only
 * ever needs to grow, and growing it late costs a row, not a bug.
 *
 * ## What a scoped refresh must still do
 *
 * A full rebuild removed a device that had disappeared, because it replaced
 * the map. A scoped one must do that explicitly: an id that was asked for and
 * did NOT come back is gone from the mirror — never a fabricated row, the same
 * contract `DeviceRowStore.getMany` states for a fleet it does not know. A
 * read that THROWS is not that: it changes nothing at all (D49).
 */

import type { Area, DeviceMetaLike, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { ConfirmedAbsence } from './confirmed-absence.js'
import type { RefreshScope, SingleFlightRefresh } from './single-flight-refresh.js'
import { createSingleFlightRefresh } from './single-flight-refresh.js'

/**
 * Meta fields a `DeviceMetaChanged` can name that this mirror provably does
 * not hold. Enumerated from every `field:` literal `device-meta-actions.ts`
 * emits; `location` and `type` are deliberately ABSENT because those two are
 * the mirror.
 */
export const MIRROR_IRRELEVANT_META_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'disabled',
  'metadata',
  'display',
  'tileChoice',
  'role',
  'integrationId',
  'linkDeviceId',
  'primaryChildEntityId',
  'childLayout',
  'primaryChildPreference',
])

/** The `DeviceMetaChanged.field` the device manager names when the area TREE changed. */
export const AREA_TREE_FIELD = 'areaTree'

/** The one area source (`deviceManager.listAreas`), read — never written — by the mirror. */
export type AreaTreeReader = () => Promise<readonly Area[]>

/** How much of the fleet one device event obliges the mirror to re-read. */
export type MirrorRefreshScope =
  | { readonly kind: 'device'; readonly deviceId: number }
  | { readonly kind: 'areas' }
  | { readonly kind: 'fleet' }
  | { readonly kind: 'none' }

/**
 * Classify one device-lifecycle event's payload.
 *
 * `none` only for a payload that NAMES a field the mirror does not hold —
 * that is a claim about the event, not a guess about the device. A payload
 * this cannot read at all falls back to `fleet`: an unparseable event must
 * never silently skip a refresh, because the failure mode is an authorisation
 * mirror that quietly stops converging.
 */
export function classifyDeviceEvent(data: unknown): MirrorRefreshScope {
  if (data === null || typeof data !== 'object') return { kind: 'fleet' }
  const field: unknown = Reflect.get(data, 'field')
  if (typeof field === 'string' && MIRROR_IRRELEVANT_META_FIELDS.has(field)) {
    return { kind: 'none' }
  }
  // An area was created, renamed, moved under another parent or deleted: the TREE changed,
  // not one device, so a grant on a parent area must see the new shape on the next call.
  if (field === AREA_TREE_FIELD) return { kind: 'areas' }
  const deviceId: unknown = Reflect.get(data, 'deviceId')
  if (typeof deviceId !== 'number' || !Number.isFinite(deviceId)) return { kind: 'fleet' }
  return { kind: 'device', deviceId }
}

/** The device an event names, whatever field changed; `null` = the payload names none. */
function deviceNamedBy(data: unknown): number | null {
  if (data === null || typeof data !== 'object') return null
  const deviceId: unknown = Reflect.get(data, 'deviceId')
  return typeof deviceId === 'number' && Number.isFinite(deviceId) ? deviceId : null
}

/** One device's mirrored fields. */
interface MirroredMeta {
  readonly type: string
  readonly location: string | null
  /** The area the device sits in (`null` = none). */
  readonly areaId: string | null
  /** The owning user (planning#946); `null` = unowned. */
  readonly ownerUserId: string | null
}

/**
 * The users an owned device is shared with, read from the `sharing` cap. Only
 * ever asked for an OWNED device; a read that throws changes nothing (D49) —
 * the previous grantees stay until the next successful read.
 */
export type GranteeReader = (deviceId: number) => Promise<readonly string[]>

/** Slim `deviceManager.listAll` reader. `deviceIds === null` is the whole fleet. */
export type FleetSlimReader = (deviceIds: readonly number[] | null) => Promise<unknown>

/** What the mirror falls back to for a device the persisted sweep has not
 *  reached yet — the hub's own live registry (hub-resident devices only). */
export interface LiveDeviceFallback {
  parentDeviceId(deviceId: number): number | null
  type(deviceId: number): string | null
  location(deviceId: number): string | null
}

/** How the mirror retries a failed read and re-asks for an unknown device. */
export interface MirrorTimings {
  /** Backoff before each retry of a FAILED refresh; the retries end with the list (bounded). */
  readonly retryDelaysMs: readonly number[]
  /** Run `fn` after `ms`. Defaults to an unref'd timer. */
  readonly schedule: (fn: () => void, ms: number) => void
  readonly now: () => number
  /** An unknown device is asked for at most once per this window, "no such device" included. */
  readonly probeIntervalMs: number
  /** The cached area tree is served as is for this long; an older one is re-read in the background. */
  readonly areasStaleMs: number
}

/** How long a cached area tree is trusted before a read triggers one background re-read. */
export const AREAS_STALE_MS = 60_000

const DEFAULT_TIMINGS: MirrorTimings = {
  retryDelaysMs: [1_000, 2_000, 5_000, 10_000, 30_000, 60_000],
  schedule: (fn, ms) => {
    setTimeout(fn, ms).unref()
  },
  now: () => Date.now(),
  probeIntervalMs: 30_000,
  areasStaleMs: AREAS_STALE_MS,
}

/** The probe ledger never grows past this: ids are request-driven. */
const MAX_PROBED = 4096

/** Max ancestor hops — defence-in-depth against a corrupt parent cycle. */
const MAX_ANCESTOR_HOPS = 8

const RETRY_KEY_FLEET = 'fleet'

function retryKey(scope: RefreshScope): string {
  return scope === null ? RETRY_KEY_FLEET : [...scope].sort((a, b) => a - b).join(',')
}

export class DeviceMetaMirror {
  private readonly parents = new Map<number, number>()
  private readonly meta = new Map<number, MirroredMeta>()
  private readonly grantees = new Map<number, readonly string[]>()
  private readonly gate: SingleFlightRefresh
  private readonly absence = new ConfirmedAbsence()
  /** Known devices a read did not return, while nothing proved that the store answers at all. */
  private readonly silentWitnesses = new Set<number>()
  /** Unknown ids already asked for → when; keeps a burst (and a missing device) to one read per window. */
  private readonly probed = new Map<number, number>()
  /** Failed refreshes awaiting a retry → attempts made so far. */
  private readonly retries = new Map<string, number>()
  private readonly timings: MirrorTimings
  /** The area tree as last read from the one area source; empty until the first read. */
  private areaTree: readonly Area[] = []
  /** When the last area read SUCCEEDED / was ATTEMPTED (ms); null = never. */
  private areasReadAt: number | null = null
  private areasAttemptAt: number | null = null
  /** The one area read in flight: a second request never starts another. */
  private areasInFlight: Promise<void> | null = null
  /** Failed area reads awaiting a retry. */
  private areasRetries = 0
  /** A change was requested while a read ran: read once more when it ends. */
  private areasDirty = false
  /** A retry timer is pending: the stale trigger leaves the retry to it. */
  private areasRetryPending = false

  constructor(
    private readonly read: FleetSlimReader,
    private readonly live: LiveDeviceFallback,
    private readonly logger: IScopedLogger,
    private readonly readGrantees: GranteeReader = async () => [],
    timings: Partial<MirrorTimings> = {},
    private readonly readAreas: AreaTreeReader = async () => [],
  ) {
    this.timings = { ...DEFAULT_TIMINGS, ...timings }
    this.gate = createSingleFlightRefresh((scope) => this.refresh(scope))
  }

  /** Ask for a refresh covering exactly what the event changed. */
  onDeviceEvent(data: unknown): void {
    const scope = classifyDeviceEvent(data)
    const named = deviceNamedBy(data)
    if (named !== null || scope.kind === 'fleet') this.absence.onNamed(named)
    if (scope.kind === 'none') return
    if (scope.kind === 'areas') {
      void this.refreshAreas()
      return
    }
    void this.gate.request(scope.kind === 'fleet' ? null : new Set([scope.deviceId]))
  }

  /** Warm (or re-warm) the whole fleet — the boot sweep, and the D8 reconcile
   *  that repairs anything a dropped event would have left behind. */
  async refreshAll(): Promise<void> {
    await Promise.all([this.gate.request(null), this.refreshAreas()])
  }

  /**
   * Re-read the area tree, ONE read at a time. A request that arrives while a read runs marks
   * the tree dirty instead of joining it (that read may have started before the change), and
   * when the read ends it reads once more. A read that throws changes nothing (D49): the previous tree stays, the
   * failure is logged, and the read is retried on the same bounded backoff the device refresh
   * uses, so a boot read that failed does not leave every area grant admitting nothing.
   */
  refreshAreas(): Promise<void> {
    if (this.areasInFlight !== null) {
      this.areasDirty = true
      return this.areasInFlight
    }
    const run = async (): Promise<void> => {
      try {
        do {
          this.areasDirty = false
          this.areasAttemptAt = this.timings.now()
          this.areaTree = await this.readAreas()
          this.areasReadAt = this.timings.now()
          this.areasRetries = 0
        } while (this.areasDirty)
      } catch (err) {
        this.areasDirty = false
        this.retryAreasAfterFailure(err)
      } finally {
        this.areasInFlight = null
      }
    }
    this.areasInFlight = run()
    return this.areasInFlight
  }

  private retryAreasAfterFailure(err: unknown): void {
    const delay = this.timings.retryDelaysMs[this.areasRetries]
    if (delay === undefined) {
      this.areasRetries = 0
      this.logger.error('area tree read failed — retries exhausted, keeping the previous tree', {
        meta: { error: errMsg(err) },
      })
      return
    }
    this.areasRetries += 1
    this.logger.warn('area tree could not be read — keeping the previous tree, retrying', {
      meta: { error: errMsg(err), attempt: this.areasRetries, retryInMs: delay },
    })
    this.areasRetryPending = true
    this.timings.schedule(() => {
      this.areasRetryPending = false
      void this.refreshAreas()
    }, delay)
  }

  /**
   * The area tree an `areas` grant is resolved against, CACHED here (the one inclusion
   * function runs over it). Serve-and-revalidate (D224): older than `areasStaleMs` since the
   * last read or attempt, it still answers from the cache and starts ONE background re-read,
   * so a dropped `areaTree` event is repaired within the window. The call never waits.
   */
  areas(): readonly Area[] {
    const last = Math.max(this.areasReadAt ?? 0, this.areasAttemptAt ?? 0)
    if (
      this.areasInFlight === null &&
      !this.areasRetryPending &&
      this.timings.now() - last >= this.timings.areasStaleMs
    ) {
      void this.refreshAreas()
    }
    return this.areaTree
  }

  /** The area a device sits in, or null when none / unknown (an `areas` grant then admits nothing). */
  areaIdOf(deviceId: number): string | null {
    return this.meta.get(deviceId)?.areaId ?? null
  }

  /** Parent of a device: mirror first (covers forked devices), then the live
   *  hub registry (covers a hub-local device before the first warm). */
  parentOf(deviceId: number): number | null {
    const mirrored = this.parents.get(deviceId)
    if (mirrored !== undefined) return mirrored
    return this.live.parentDeviceId(deviceId)
  }

  /** Persisted `DeviceType` string, or null when unknown. */
  typeOf(deviceId: number): string | null {
    const mirrored = this.meta.get(deviceId)
    if (mirrored !== undefined) return mirrored.type
    return this.live.type(deviceId)
  }

  /** Persisted operator `location` label, or null when unset/unknown. */
  locationOf(deviceId: number): string | null {
    const mirrored = this.meta.get(deviceId)
    if (mirrored !== undefined) return mirrored.location
    return this.live.location(deviceId)
  }

  /** The owning user of a device (planning#946): a user id = owned, `null` =
   *  known unowned, `undefined` = not warmed yet — never read as unowned. */
  ownerOf(deviceId: number): string | null | undefined {
    const mirrored = this.meta.get(deviceId)
    if (mirrored !== undefined) return mirrored.ownerUserId
    this.probeUnknown(deviceId)
    return undefined
  }

  /**
   * Whether the hub is sure this device does not exist, `false` for one it merely does not know
   * (see `confirmed-absence.ts`). It reads nothing: `ownerOf` is what has an unknown device fetched.
   */
  isConfirmedAbsent(deviceId: number): boolean {
    return this.absence.has(deviceId)
  }

  /**
   * An unknown device is asked for with ONE scoped refresh, off the request path
   * (the request that found it unknown is still refused; a later one sees the
   * answer). The ledger holds the id for a window, so a burst of requests — and a
   * device that is truly absent — cost one read per window, not one per request.
   */
  private probeUnknown(deviceId: number): void {
    const now = this.timings.now()
    const last = this.probed.get(deviceId)
    if (last !== undefined && now - last < this.timings.probeIntervalMs) return
    if (this.probed.size >= MAX_PROBED) this.probed.clear()
    this.probed.set(deviceId, now)
    void this.gate.request(new Set([deviceId]))
  }

  /** The users an owned device is shared with; empty for an unowned one. */
  granteesOf(deviceId: number): readonly string[] {
    return this.grantees.get(deviceId) ?? []
  }

  /** The whole mirrored fleet — fuels fleet-wide selector expansion. */
  list(): readonly DeviceMetaLike[] {
    const out: DeviceMetaLike[] = []
    for (const [id, m] of this.meta) {
      out.push({
        id,
        type: m.type,
        location: m.location,
        areaId: m.areaId,
        parentDeviceId: this.parents.get(id) ?? null,
      })
    }
    return out
  }

  /** Ancestor chain (parent, grandparent, …), bounded. Empty for a top-level
   *  device or one the hub has never heard of. */
  ancestorsOf(deviceId: number): readonly number[] {
    const out: number[] = []
    let current = deviceId
    for (let hop = 0; hop < MAX_ANCESTOR_HOPS; hop++) {
      const parent = this.parentOf(current)
      if (parent === null || parent === current) break
      out.push(parent)
      current = parent
    }
    return out
  }

  /** The grantees of every OWNED device in `metas`; a failed read leaves that device's previous answer. */
  private async readOwnedGrantees(
    metas: ReadonlyMap<number, MirroredMeta>,
  ): Promise<Map<number, readonly string[]>> {
    const out = new Map<number, readonly string[]>()
    for (const [id, m] of metas) {
      if (m.ownerUserId === null) continue
      try {
        out.set(id, await this.readGrantees(id))
      } catch (err) {
        const previous = this.grantees.get(id)
        if (previous !== undefined) out.set(id, previous)
        this.logger.warn('device grantees could not be read — keeping the previous answer', {
          tags: { deviceId: id },
          meta: { error: errMsg(err) },
        })
      }
    }
    return out
  }

  private async refresh(scope: RefreshScope): Promise<void> {
    try {
      const ids = scope === null ? null : [...scope]
      this.absence.readStarts()
      const rows: unknown = await this.read(ids)
      if (!Array.isArray(rows)) throw new Error('the fleet read answered a non-list')
      const nextParents = new Map<number, number>()
      const nextMeta = new Map<number, MirroredMeta>()
      for (const row of rows) {
        if (row === null || typeof row !== 'object') continue
        const id: unknown = Reflect.get(row, 'id')
        if (typeof id !== 'number') continue
        const parent: unknown = Reflect.get(row, 'parentDeviceId')
        if (typeof parent === 'number') nextParents.set(id, parent)
        const type: unknown = Reflect.get(row, 'type')
        const location: unknown = Reflect.get(row, 'location')
        const owner: unknown = Reflect.get(row, 'ownerUserId')
        const areaId: unknown = Reflect.get(row, 'areaId')
        nextMeta.set(id, {
          type: typeof type === 'string' ? type : '',
          location: typeof location === 'string' ? location : null,
          areaId: typeof areaId === 'string' ? areaId : null,
          ownerUserId: typeof owner === 'string' ? owner : null,
        })
      }
      const nextGrantees = await this.readOwnedGrantees(nextMeta)
      if (ids === null) {
        this.grantees.clear()
        for (const [k, v] of nextGrantees) this.grantees.set(k, v)
        this.parents.clear()
        for (const [k, v] of nextParents) this.parents.set(k, v)
        this.meta.clear()
        for (const [k, v] of nextMeta) this.meta.set(k, v)
        this.absence.onFleet(nextMeta.keys())
        this.retries.delete(RETRY_KEY_FLEET)
        return
      }
      // Scoped: apply exactly the ids that were ASKED for. An id the fleet did
      // not answer with is gone — the one thing the full rebuild used to do
      // implicitly by replacing the map.
      for (const id of ids) {
        const m = nextMeta.get(id)
        if (m === undefined) {
          this.parents.delete(id)
          this.meta.delete(id)
          this.grantees.delete(id)
          continue
        }
        this.meta.set(id, m)
        this.absence.onPresent(id)
        const shared = nextGrantees.get(id)
        if (shared !== undefined) this.grantees.set(id, shared)
        else if (m.ownerUserId === null) this.grantees.delete(id)
        const parent = nextParents.get(id)
        if (parent === undefined) this.parents.delete(id)
        else this.parents.set(id, parent)
      }
      this.retries.delete(retryKey(scope))
      await this.confirmAbsent(
        ids.filter((id) => !nextMeta.has(id)),
        nextMeta.size > 0,
      )
    } catch (err) {
      this.retryAfterFailure(scope, err)
    }
  }

  /**
   * Record the devices a scoped read did not return. When it returned nothing at all, the store may
   * not be able to answer yet: they are asked for once more together with a device known to exist,
   * and only a read that returns that one counts.
   *
   * One that does not come back either was removed and its event was lost, or the store does not
   * answer: this read cannot tell. It stays in the mirror and the next question asks for another
   * one. As soon as one comes back, those that did not are read again like any changed device.
   */
  private async confirmAbsent(missing: readonly number[], answeredOne: boolean): Promise<void> {
    if (missing.length === 0 || !this.absence.ready) return
    if (answeredOne) {
      this.absence.confirm(missing)
      return
    }
    const witness = this.nextWitness()
    if (witness === undefined) return
    try {
      const rows: unknown = await this.read([...missing, witness])
      if (!Array.isArray(rows)) throw new Error('the scoped read answered a non-list')
      const present = new Set<unknown>(
        rows.map((row: unknown) =>
          typeof row === 'object' && row !== null ? Reflect.get(row, 'id') : undefined,
        ),
      )
      if (!present.has(witness)) {
        this.silentWitnesses.add(witness)
        return
      }
      this.absence.confirm(missing.filter((id) => !present.has(id)))
      const silent = new Set(this.silentWitnesses)
      this.silentWitnesses.clear()
      if (silent.size > 0) void this.gate.request(silent)
    } catch (err) {
      this.logger.warn('missing devices could not be confirmed as gone — they stay unknown', {
        meta: { error: errMsg(err), devices: missing.length },
      })
    }
  }

  /** The first known device not yet found silent; from the start again when all of them were. */
  private nextWitness(): number | undefined {
    for (const id of this.meta.keys()) if (!this.silentWitnesses.has(id)) return id
    this.silentWitnesses.clear()
    const [first] = this.meta.keys()
    return first
  }

  /**
   * A failed refresh keeps the previous answer (D49) but is NOT forgotten: it is
   * logged at warn each time and retried on a bounded backoff. Without it a boot
   * warm that failed once would leave every device unknown — hidden from every
   * non-admin — until a restart. The list ends: after the last delay the mirror
   * gives up loudly and the next event or reconcile repairs it.
   */
  private retryAfterFailure(scope: RefreshScope, err: unknown): void {
    const key = retryKey(scope)
    const attempt = this.retries.get(key) ?? 0
    const delay = this.timings.retryDelaysMs[attempt]
    const where = scope === null ? 'fleet' : `${scope.size} device(s)`
    if (delay === undefined) {
      this.retries.delete(key)
      this.logger.error('device-meta mirror refresh failed — retries exhausted, keeping previous', {
        meta: { error: errMsg(err), scope: where, attempts: attempt },
      })
      return
    }
    this.retries.set(key, attempt + 1)
    this.logger.warn('device-meta mirror refresh failed — keeping previous, retrying', {
      meta: { error: errMsg(err), scope: where, attempt: attempt + 1, retryInMs: delay },
    })
    this.timings.schedule(() => {
      void this.gate.request(scope)
    }, delay)
  }
}
