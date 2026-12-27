/**
 * Evaluating an automation's condition tree against the ConditionMirror.
 *
 * D49: a trigger is a one-shot event, so its gate must never hang on a read
 * that can fail. Every field a condition leaf names is therefore kept in
 * memory — filled at start, updated off device state-changed events, reconciled
 * on a timer — and evaluation reads that memory ONLY. A failed refresh changes
 * nothing: the previous value stays.
 *
 * A condition is true, false or NOT KNOWN (D1287). A value the mirror does not
 * hold is not known, never a throw; a `not` over it is not known; `all` is false
 * when a child is false, else not known when one is; `any` is the mirror of that.
 * Only a tree that is TRUE passes.
 *
 * The evaluator returns a node per tree position (containers, leaves, and the
 * ones a short-circuit never reached) with a stable path and a human reason, so
 * the editor can paint each block.
 */

import { EventCategory } from '../enums/event-category.js'
import { judgeTimeWindow } from '../time/time-window.js'
import type { TimeSite } from '../time/time-spec.js'
import { isQuantityValue } from '../units/quantity-input.js'
import { evaluateExpressionSource, toExpressionValue } from '../expression/expression-source.js'
import { anySubjectMatches } from './detection-subject.js'
import { describeWantedFaults, faultMatches, readFault } from './device-fault.js'
import {
  type HoldReading,
  type HoldSpec,
  type HoldTracker,
  compareValues,
  describeHoldMs,
} from './hold.js'
import { type LegacyCondition, convertLegacyCondition } from './legacy-recipe.js'
import {
  type AutomationConditionOperator,
  type AutomationEventLeaf,
  type AutomationWhen,
  type StationaryPresentLeaf,
  eventLeafIdAt,
  forEachLeaf,
  isEventLeaf,
  type DeviceIsLeaf,
  type ServiceIsLeaf,
} from './when.js'
import type { AutomationConditionTraceNode, TraceNodeOutcome, TraceValue } from './trace.js'
import type { ServiceReason, ServiceValueAnswer, ServiceValueRef } from '../service/refs.js'
import { serviceRefKey } from './service-values.js'

// ── The mirror ────────────────────────────────────────────────────────────

/** One device cap whose slice the mirror must hold, or one value of a service. */
export type MirrorSource =
  | { readonly kind: 'device'; readonly deviceId: number; readonly cap: string }
  | {
      readonly kind: 'stable'
      readonly stableId: string
      readonly cap: string
      /** The owning addon — a stableId alone is only unique per addon. */
      readonly addonId?: string
    }
  | { readonly kind: 'service'; readonly ref: ServiceValueRef }

/**
 * The key a `stableId → device id` map answers on. A pair (`addonId`, `stableId`)
 * is a device; a bare stableId is only a device while no other addon shares it,
 * so the map's producer puts the bare key in ONLY when it is unique.
 */
export function stableIdKey(stableId: string, addonId?: string): string {
  return addonId === undefined ? stableId : `${addonId}\u0000${stableId}`
}

export interface StableIdDevice {
  readonly id: number
  readonly stableId?: string
  readonly addonId?: string
}

/**
 * The `stableIdKey → device id` map a mirror refresh hands back, from a device
 * listing. Every device is reachable by its (addonId, stableId) pair; the bare
 * stableId is offered only while NO other device shares it, so a legacy binding
 * that names no addon reads nothing rather than the wrong device.
 */
export function stableIdMapOf(devices: readonly StableIdDevice[]): Map<string, number> {
  const out = new Map<string, number>()
  const bare = new Map<string, number | null>()
  for (const d of devices) {
    if (d.stableId === undefined) continue
    if (d.addonId !== undefined) out.set(stableIdKey(d.stableId, d.addonId), d.id)
    bare.set(d.stableId, bare.has(d.stableId) ? null : d.id)
  }
  for (const [stableId, id] of bare) {
    if (id !== null) out.set(stableId, id)
  }
  return out
}

/** How long a held stable-id map answers with no registry event at all. */
export const STABLE_ID_SAFETY_NET_MS = 10 * 60_000

/** A read of the device listing; rejects when the hub could not answer. */
export type LoadStableIdDevices = () => Promise<readonly StableIdDevice[]>

interface HeldStableIds {
  readonly map: ReadonlyMap<string, number>
  readonly atMs: number
}

/**
 * The stable-id map one automation holds in memory.
 *
 * Each automation used to read the WHOLE device listing, with every device's
 * config, on every reconcile (15 s) to rebuild a map that changes when a
 * device is added, removed or renamed. The map is now read once and held; a
 * registry event only marks it stale ({@link invalidate}), and the next
 * reconcile reads it again off the event path (D49). With no event at all it
 * is read again after {@link STABLE_ID_SAFETY_NET_MS}, because events may be
 * dropped. A failed read rejects and is not remembered: the caller keeps the
 * map it had.
 */
export class StableIdDirectory {
  private held: HeldStableIds | null = null
  private inFlight: Promise<ReadonlyMap<string, number>> | null = null
  private generation = 0

  constructor(
    private readonly load: LoadStableIdDevices,
    private readonly now: () => number = () => Date.now(),
    private readonly safetyNetMs: number = STABLE_ID_SAFETY_NET_MS,
  ) {}

  /** The registry changed: the next read asks the hub. */
  invalidate(): void {
    this.generation += 1
    this.held = null
    // A read started before the change must not be joined by a later caller.
    this.inFlight = null
  }

  read(): Promise<ReadonlyMap<string, number>> {
    if (this.held !== null && this.now() - this.held.atMs < this.safetyNetMs) {
      return Promise.resolve(this.held.map)
    }
    if (this.inFlight !== null) return this.inFlight
    const startedIn = this.generation
    const read = (async (): Promise<ReadonlyMap<string, number>> => {
      const map = stableIdMapOf(await this.load())
      if (this.generation === startedIn) this.held = { map, atMs: this.now() }
      return map
    })()
    const settled = (): void => {
      if (this.inFlight === read) this.inFlight = null
    }
    read.then(settled, settled)
    this.inFlight = read
    return read
  }
}

/** The registry events after which a stable id may name another device, or none. */
export const STABLE_ID_INVALIDATION_EVENTS: readonly EventCategory[] = [
  EventCategory.DeviceRegistered,
  EventCategory.DeviceUnregistered,
  EventCategory.DeviceUpdated,
  EventCategory.DeviceMetaChanged,
]

/** The cap whose runtime-state slice IS the occupancy snapshot, parked objects included. */
const ZONE_ANALYTICS_CAP = 'zone-analytics'

/** The cap whose slice holds a device's faults. */
const ERROR_CAP = 'error'

function collectInto(cond: AutomationWhen, out: MirrorSource[]): void {
  switch (cond.kind) {
    case 'all':
    case 'any':
      for (const child of cond.children) collectInto(child, out)
      return
    case 'not':
      collectInto(cond.child, out)
      return
    case 'device-is':
      out.push({ kind: 'device', deviceId: cond.deviceId, cap: cond.cap })
      return
    case 'device-fault-is':
      out.push({ kind: 'device', deviceId: cond.deviceId, cap: ERROR_CAP })
      return
    case 'service-is':
      out.push({ kind: 'service', ref: cond.ref })
      return
    case 'stationary-present':
      out.push({
        kind: 'device',
        deviceId: cond.deviceId,
        cap: ZONE_ANALYTICS_CAP,
      })
      return
    case 'expression':
      for (const binding of Object.values(cond.bindings)) {
        if (binding.kind === 'global') {
          out.push({
            kind: 'stable',
            stableId: binding.sourceStableId,
            cap: binding.cap,
            ...(binding.addonId !== undefined ? { addonId: binding.addonId } : {}),
          })
        }
      }
      return
    case 'time-is':
      // a clock reads nothing off the mirror
      return
    case 'triggered-by':
      // it reads the run, not a device
      return
    default:
      // an event leaf reads nothing off the mirror — it is not a state
      return
  }
}

/** One key per thing read, so that two leaves on it are one source. */
export function mirrorSourceKey(source: MirrorSource): string {
  switch (source.kind) {
    case 'device':
      return `d|${source.deviceId}|${source.cap}`
    case 'stable':
      return `s|${stableIdKey(source.stableId, source.addonId)}|${source.cap}`
    case 'service':
      return `v|${serviceRefKey(source.ref)}`
  }
}

/** Every device cap and service value a `when` tree's STATE leaves read, deduplicated. */
export function collectWhenMirrorSources(cond: AutomationWhen | undefined): MirrorSource[] {
  if (cond === undefined) return []
  const all: MirrorSource[] = []
  collectInto(cond, all)
  const seen = new Set<string>()
  return all.filter((s) => {
    const key = mirrorSourceKey(s)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Does the tree hold a `time-is` leaf? */
export function hasTimeLeaves(when: AutomationWhen): boolean {
  let found = false
  forEachLeaf(when, (leaf) => {
    if (leaf.kind === 'time-is') found = true
  })
  return found
}

/**
 * The soonest ANY `time-is` leaf changes sides (ms from `now`), over every
 * leaf of the tree — a short-circuit that skipped a leaf in the last
 * evaluation must not hide its boundary. Undefined: no time leaf, no site, or
 * no boundary within reach.
 */
export function nextTimeBoundaryInMs(
  when: AutomationWhen,
  now: number,
  site: TimeSite | undefined,
  rootPath = 'when',
): number | undefined {
  if (site === undefined) return undefined
  let due: number | undefined
  forEachLeaf(
    when,
    (leaf) => {
      if (leaf.kind !== 'time-is') return
      const next = judgeTimeWindow(leaf, now, site).nextChangeAtMs
      if (next === null) return
      const ms = Math.max(0, next - now)
      due = due === undefined ? ms : Math.min(due, ms)
    },
    rootPath,
  )
  return due
}

/** Legacy name, for blocks generated before the single tree: an old condition tree. */
export function collectMirrorSources(cond: LegacyCondition | undefined): MirrorSource[] {
  return collectWhenMirrorSources(cond === undefined ? undefined : convertLegacyCondition(cond))
}

export interface ConditionReader {
  /** `undefined` = unknown. */
  read(deviceId: number, cap: string, fieldPath: string): unknown
  readStable(stableId: string, cap: string, fieldPath: string, addonId?: string): unknown
  /** What the service answered last; `undefined` = never read. */
  readService(ref: ServiceValueRef): ServiceValueAnswer | undefined
}

export interface MirrorRefreshReport {
  readonly updated: number
  /** Sources whose read failed or answered nothing — their old value stays. */
  readonly kept: number
}

export interface MirrorRefreshFetchers {
  readonly fetchSlice: (deviceId: number, cap: string) => Promise<unknown>
  /** `stableIdKey(stableId, addonId)` → device id (the bare stableId only when unique). A
   *  rejection leaves the previous map. */
  readonly fetchStableIds: () => Promise<ReadonlyMap<string, number>>
  /** `serviceRefKey` → answer; a key that is missing was not read. Absent where no tree may name a
   *  service: its values are then not known. A rejection leaves the previous answers. */
  readonly fetchServices?: (
    refs: readonly ServiceValueRef[],
  ) => Promise<ReadonlyMap<string, ServiceValueAnswer>>
}

function sliceKey(deviceId: number, cap: string): string {
  return `${deviceId}|${cap}`
}

function pick(slice: unknown, fieldPath: string): unknown {
  let cursor: unknown = slice
  for (const part of fieldPath.split('.')) {
    if (cursor === null || typeof cursor !== 'object') return undefined
    cursor = Reflect.get(cursor, part)
  }
  return cursor
}

function isSliceObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

export class ConditionMirror implements ConditionReader {
  private readonly slices = new Map<string, object>()
  private stableIds: ReadonlyMap<string, number> = new Map()
  private services: ReadonlyMap<string, ServiceValueAnswer> = new Map()
  private readonly watched: ReadonlySet<string>
  /** The service values the sources name. */
  readonly serviceRefs: readonly ServiceValueRef[]

  constructor(private readonly sources: readonly MirrorSource[]) {
    this.watched = new Set(
      sources.filter((s) => s.kind === 'device').map((s) => sliceKey(s.deviceId, s.cap)),
    )
    this.serviceRefs = sources.filter((s) => s.kind === 'service').map((s) => s.ref)
  }

  /** A `device.state-changed` event. Slices nobody reads are ignored. */
  apply(deviceId: number, cap: string, slice: unknown): void {
    const key = sliceKey(deviceId, cap)
    if (!isSliceObject(slice)) return
    if (!this.watched.has(key) && !this.isStableTarget(deviceId, cap)) return
    this.slices.set(key, slice)
  }

  private isStableTarget(deviceId: number, cap: string): boolean {
    for (const s of this.sources) {
      if (
        s.kind === 'stable' &&
        s.cap === cap &&
        this.stableIds.get(stableIdKey(s.stableId, s.addonId)) === deviceId
      ) {
        return true
      }
    }
    return false
  }

  read(deviceId: number, cap: string, fieldPath: string): unknown {
    const slice = this.slices.get(sliceKey(deviceId, cap))
    return slice === undefined ? undefined : pick(slice, fieldPath)
  }

  /** The whole slice the mirror holds for a device cap — `undefined` when it holds none. */
  sliceOf(deviceId: number, cap: string): unknown {
    return this.slices.get(sliceKey(deviceId, cap))
  }

  readStable(stableId: string, cap: string, fieldPath: string, addonId?: string): unknown {
    const deviceId = this.stableIds.get(stableIdKey(stableId, addonId))
    return deviceId === undefined ? undefined : this.read(deviceId, cap, fieldPath)
  }

  readService(ref: ServiceValueRef): ServiceValueAnswer | undefined {
    return this.services.get(serviceRefKey(ref))
  }

  /** The service values alone, after a `service.changed`. */
  async refreshServices(
    fetchers: Pick<MirrorRefreshFetchers, 'fetchServices'>,
  ): Promise<MirrorRefreshReport> {
    if (this.serviceRefs.length === 0) return { updated: 0, kept: 0 }
    try {
      this.services = (await fetchers.fetchServices?.(this.serviceRefs)) ?? new Map()
    } catch {
      return { updated: 0, kept: this.serviceRefs.length }
    }
    return { updated: this.services.size, kept: this.serviceRefs.length - this.services.size }
  }

  /** Fill / reconcile. A read that fails or answers nothing keeps the old value. The states of the
   *  devices are held as they come, whatever a service takes to answer. */
  async refresh(fetchers: MirrorRefreshFetchers): Promise<MirrorRefreshReport> {
    const [services, devices] = await Promise.all([
      this.refreshServices(fetchers),
      this.refreshDevices(fetchers),
    ])
    return { updated: services.updated + devices.updated, kept: services.kept + devices.kept }
  }

  /** The states of the devices alone. */
  async refreshDevices(
    fetchers: Pick<MirrorRefreshFetchers, 'fetchSlice' | 'fetchStableIds'>,
  ): Promise<MirrorRefreshReport> {
    let updated = 0
    let kept = 0
    if (this.sources.some((s) => s.kind === 'stable')) {
      try {
        this.stableIds = await fetchers.fetchStableIds()
      } catch {
        // keep the previous map
      }
    }
    const targets = new Map<string, { deviceId: number; cap: string }>()
    for (const s of this.sources) {
      if (s.kind === 'service') continue
      const deviceId =
        s.kind === 'device' ? s.deviceId : this.stableIds.get(stableIdKey(s.stableId, s.addonId))
      if (deviceId === undefined) {
        kept += 1
        continue
      }
      targets.set(sliceKey(deviceId, s.cap), { deviceId, cap: s.cap })
    }
    for (const [key, target] of targets) {
      try {
        const slice = await fetchers.fetchSlice(target.deviceId, target.cap)
        if (isSliceObject(slice)) {
          this.slices.set(key, slice)
          updated += 1
        } else {
          kept += 1
        }
      } catch {
        kept += 1
      }
    }
    return { updated, kept }
  }
}

// ── Evaluation ────────────────────────────────────────────────────────────

const OPERATOR_SYMBOL: Readonly<Record<AutomationConditionOperator, string>> = {
  eq: '=',
  ne: '≠',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  contains: 'contains',
  in: 'in',
}

const compare = compareValues

function toTraceValue(value: unknown): TraceValue {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) {
    return value
  }
  return JSON.stringify(value)
}

function show(value: unknown): string {
  return Array.isArray(value) ? `[${value.join(', ')}]` : String(value)
}

/** What a tree is worth. */
export type ConditionResult = 'true' | 'false' | 'unknown'

export interface ConditionEvaluation {
  /** True, false or not known (D1287). An unread leaf that decided nothing does not make it `unknown`. */
  readonly result: ConditionResult
  /** The tree is TRUE. */
  readonly pass: boolean
  /** Nothing says whether the tree holds, so the edge of a states-only automation stays where it is.
   *  Every stored automation asks exactly this, and its source is not written again: a device that
   *  ANSWERS "no value" must not set it when that shows that the tree does not hold, although
   *  `result` is `unknown` then too. To know whether a
   *  tree is not known, read `result`. */
  readonly unknown: boolean
  /** The tree does not hold now: it is false, or it is not known only because a device ANSWERED
   *  that it has no value. A value nobody read never sets it (D1287). It hides a widget and lets
   *  nothing act. Never set together with `unknown`. */
  readonly observedFalse: boolean
  /** Pre-order: a container, then its children. */
  readonly nodes: readonly AutomationConditionTraceNode[]
  /** The soonest a pending `for` completes (ms from now); absent when none is pending. */
  readonly holdDueInMs?: number
  /** The soonest a `time-is` leaf changes sides (ms from now); absent when the tree holds none or no site. */
  readonly timeDueInMs?: number
}

function markSkipped(
  cond: AutomationWhen,
  path: string,
  why: string,
  out: AutomationConditionTraceNode[],
): void {
  out.push({ path, kind: cond.kind, outcome: 'not-evaluated', reason: why })
  if (cond.kind === 'all' || cond.kind === 'any') {
    cond.children.forEach((c, i) => {
      markSkipped(c, `${path}.${i}`, why, out)
    })
  } else if (cond.kind === 'not') {
    markSkipped(cond.child, `${path}.0`, why, out)
  }
}

/** What a part of the tree is worth: a `not-evaluated` part (a skipped trigger) says nothing either way. */
const OUTCOME_WORD: Readonly<Record<TraceNodeOutcome, string>> = {
  pass: 'pass',
  fail: 'fail',
  unknown: 'not known',
  'not-evaluated': 'not evaluated',
}

const passOrFail = (truth: boolean): 'pass' | 'fail' => (truth ? 'pass' : 'fail')

/**
 * Does the device answer that it has no value? An empty (`null`) number or on/off
 * value is a measurement that failed (D393): it cannot be compared. An empty CHOICE
 * can: nothing is chosen.
 */
function isEmptyReading(observed: unknown, expected: unknown): boolean {
  return observed === null && (typeof expected === 'number' || typeof expected === 'boolean')
}

/** What a part of the tree is worth. */
interface Judged {
  readonly outcome: TraceNodeOutcome
  /** The same with an empty reading compared as it is: no number, so different from every one, and
   *  neither above nor below any. It differs only from `unknown`. */
  readonly seen: TraceNodeOutcome
}

const worth = (outcome: TraceNodeOutcome, seen: TraceNodeOutcome = outcome): Judged => ({
  outcome,
  seen,
})

/** A block that is not known, with the empty readings below it compared as they are. */
function seenGroup(
  kind: 'all' | 'any',
  children: readonly TraceNodeOutcome[],
): 'pass' | 'fail' | 'unknown' {
  const deciding = kind === 'all' ? 'fail' : 'pass'
  if (children.includes(deciding)) return deciding
  if (children.includes('unknown')) return 'unknown'
  return kind === 'all' ? 'pass' : 'fail'
}

interface ParkedObjectRow {
  readonly id: string
  readonly className: string
}

function parkedObjectsOf(value: unknown): readonly ParkedObjectRow[] {
  if (!Array.isArray(value)) return []
  const rows: ParkedObjectRow[] = []
  for (const item of value) {
    const id = Reflect.get(Object(item), 'id')
    const className = Reflect.get(Object(item), 'className')
    if (typeof id === 'string' && typeof className === 'string') rows.push({ id, className })
  }
  return rows
}

/** `zoneId`s whose `trackIds` list the parked object (`stationary:<id>`, as the snapshot builds it). */
function zonesOfParked(zones: unknown, parkedId: string): readonly string[] {
  if (!Array.isArray(zones)) return []
  const out: string[] = []
  for (const zone of zones) {
    const zoneId = Reflect.get(Object(zone), 'zoneId')
    const trackIds = Reflect.get(Object(zone), 'trackIds')
    if (
      typeof zoneId === 'string' &&
      Array.isArray(trackIds) &&
      trackIds.includes(`stationary:${parkedId}`)
    ) {
      out.push(zoneId)
    }
  }
  return out
}

/**
 * Is a matching parked object there NOW? Read off the mirrored zone-analytics
 * snapshot: `frame` is always present in a snapshot, so its absence means the
 * slice was never read (not known), while a snapshot without
 * `stationaryObjects` is a definite "nothing parked" (the provider omits an
 * empty list).
 */
function judgeStationaryPresent(
  cond: StationaryPresentLeaf,
  reader: ConditionReader,
): { readonly outcome: TraceNodeOutcome; readonly why: string } {
  const frame = reader.read(cond.deviceId, ZONE_ANALYTICS_CAP, 'frame')
  if (frame === undefined) {
    return {
      outcome: 'unknown',
      why: `device ${cond.deviceId} occupancy snapshot is not known`,
    }
  }
  const parked = parkedObjectsOf(
    reader.read(cond.deviceId, ZONE_ANALYTICS_CAP, 'stationaryObjects'),
  )
  if (parked.length === 0) {
    return {
      outcome: 'fail',
      why: `no parked objects on device ${cond.deviceId}`,
    }
  }
  const zones = reader.read(cond.deviceId, ZONE_ANALYTICS_CAP, 'zones')
  const matching: ParkedObjectRow[] = []
  for (const obj of parked) {
    if (
      cond.subjects !== undefined &&
      !anySubjectMatches(cond.subjects, { className: obj.className }).matches
    ) {
      continue
    }
    if (cond.zones !== undefined) {
      const inZones = zonesOfParked(zones, obj.id)
      if (!cond.zones.some((z) => inZones.includes(z))) continue
    }
    matching.push(obj)
  }
  const needed = cond.minCount ?? 1
  const first = matching[0]
  if (first !== undefined && matching.length >= needed) {
    return {
      outcome: 'pass',
      why:
        needed === 1
          ? `parked ${first.className} (${first.id}) on device ${cond.deviceId}`
          : `${matching.length} parked matching on device ${cond.deviceId} (need ${needed})`,
    }
  }
  if (matching.length > 0) {
    return {
      outcome: 'fail',
      why: `only ${matching.length} of ${needed} needed parked objects match on device ${cond.deviceId}`,
    }
  }
  return {
    outcome: 'fail',
    why: `${parked.length} parked on device ${cond.deviceId}, none matching the class/zone filter`,
  }
}

interface EvalState {
  /** The path of the event leaf that occurred; every other event leaf is false. */
  readonly firedPath: string | undefined
  /** A run by hand: the trigger was skipped, so every event leaf is neutral (the state leaves decide). */
  readonly triggerSkipped: boolean
  /** Where a leaf's `for` keeps its clock; absent, a hold cannot be judged. */
  readonly holds: HoldTracker | undefined
  /** The soonest a pending hold completes (ms from `now`), so the caller can arm a timer for it. */
  holdDueInMs: number | undefined
  /** Where the site-local clock is read (`time-is`); absent, a time leaf is unknown. */
  readonly site: TimeSite | undefined
  /** The soonest a time leaf changes sides (ms from `now`). */
  timeDueInMs: number | undefined
  /** What started the run (`triggered-by`); `'unknown'` when the evaluator was not told. */
  readonly trigger: RunTrigger | 'unknown'
}

interface HoldVerdict {
  /** Pending only: ms until the window completes. */
  readonly due?: number
  readonly outcome: 'pass' | 'fail' | 'unknown'
  readonly why: string
}

function noteDue(state: EvalState, hold: HoldVerdict | undefined): void {
  if (hold?.due === undefined) return
  state.holdDueInMs =
    state.holdDueInMs === undefined ? hold.due : Math.min(state.holdDueInMs, hold.due)
}

/** What a state leaf's hold says, given whether the leaf's own condition is true NOW.
 *  A condition that is false now has not held, whatever its history. */
function judgeHold(
  hold: HoldSpec,
  reading: HoldReading | undefined,
  conditionTrue: boolean,
): HoldVerdict {
  const window = `${hold.mode === 'stable' ? 'stable' : 'held'} for ${describeHoldMs(hold.ms)}`
  if (!conditionTrue) {
    return { outcome: 'fail', why: `${window}: the condition is not true` }
  }
  if (reading === undefined) {
    return {
      outcome: 'unknown',
      why: `${window}: nothing keeps this leaf's history here`,
    }
  }
  switch (reading.phase) {
    case 'met':
      return { outcome: 'pass', why: `${window}: met` }
    case 'pending':
      return {
        due: reading.remainingMs,
        outcome: 'fail',
        why: `${window}: ${describeHoldMs(hold.ms - reading.remainingMs)} so far`,
      }
    case 'inherited':
      return {
        outcome: 'unknown',
        why: `${window}: it was already true when watching began, so how long it has held is not known`,
      }
    case 'idle':
      return { outcome: 'fail', why: `${window}: just changed` }
  }
}

/**
 * An event leaf is an instant: true only when it is the one that fired. In a run by
 * hand the trigger is skipped, so it is NEUTRAL (`not-evaluated`): it says nothing either way
 * and the state leaves around it decide.
 */
function evalEventLeaf(
  cond: AutomationEventLeaf,
  path: string,
  state: EvalState,
  out: AutomationConditionTraceNode[],
): Judged {
  if (state.triggerSkipped) {
    out.push({
      path,
      kind: cond.kind,
      outcome: 'not-evaluated',
      reason: `${cond.kind}: trigger skipped, run by hand`,
    })
    return worth('not-evaluated')
  }
  const occurred = state.firedPath === path
  out.push({
    path,
    kind: cond.kind,
    outcome: passOrFail(occurred),
    reason: occurred
      ? `${cond.kind} occurred → pass`
      : `${cond.kind} is an instant and did not occur now → fail`,
  })
  return worth(passOrFail(occurred))
}

const NEGATED: Readonly<Record<TraceNodeOutcome, TraceNodeOutcome>> = {
  pass: 'fail',
  fail: 'pass',
  unknown: 'unknown',
  'not-evaluated': 'not-evaluated',
}

interface GroupReading {
  readonly kind: 'all' | 'any'
  readonly path: string
  readonly children: number
  /** Children that said something (a skipped trigger does not). */
  readonly judged: number
  /** The child that decided the group: the first false of an `all`, the first true of an `any`. */
  readonly decided: number | null
  readonly unknownAt: readonly string[]
}

function groupVerdict(group: GroupReading): {
  readonly outcome: TraceNodeOutcome
  readonly reason: string
} {
  const { kind, path, children, judged, decided, unknownAt } = group
  if (judged === 0 && children > 0) {
    return {
      outcome: 'not-evaluated',
      reason: 'trigger skipped: nothing but triggers here',
    }
  }
  if (decided !== null) {
    return kind === 'all'
      ? { outcome: 'fail', reason: `${path}.${decided} failed → fail` }
      : { outcome: 'pass', reason: `${path}.${decided} passed → pass` }
  }
  if (unknownAt.length > 0) {
    return {
      outcome: 'unknown',
      reason: `${unknownAt.join(', ')} ${unknownAt.length === 1 ? 'is' : 'are'} not known → not known`,
    }
  }
  return kind === 'all'
    ? { outcome: 'pass', reason: `all ${children} passed → pass` }
    : { outcome: 'fail', reason: `none of ${children} passed → fail` }
}

/** Why a service value is not known, as a run trace says it. */
const SERVICE_UNKNOWN: Readonly<Record<ServiceReason, string>> = {
  'not-visible': 'it is not there, or cannot be read here',
  'no-binding': 'the service has no such value',
  'no-value': 'the service has nothing to say now',
  'read-failed': 'the service could not read it',
  'item-removed': 'what it was read for was removed',
  expired: 'the last answer is too old to be believed',
}

/** A value that was read, compared to what a leaf expects, and for how long when the leaf asks that. */
function evalCompared(
  leaf: DeviceIsLeaf | ServiceIsLeaf,
  name: string,
  observed: unknown,
  base: Omit<AutomationConditionTraceNode, 'outcome' | 'reason'>,
  now: number,
  out: AutomationConditionTraceNode[],
  state: EvalState,
): Judged {
  const { path } = base
  const compared = compare(observed, leaf.operator, leaf.value)
  const hold =
    leaf.for === undefined
      ? undefined
      : judgeHold(
          leaf.for,
          state.holds?.observe(path, leaf.for, { holds: compared, value: observed }, now),
          compared,
        )
  noteDue(state, hold)
  const outcome = hold?.outcome ?? passOrFail(compared)
  out.push({
    ...base,
    outcome,
    reason: `${name} ${show(observed)}, expected ${OPERATOR_SYMBOL[leaf.operator]} ${show(leaf.value)}${hold === undefined ? '' : ` (${hold.why})`} → ${OUTCOME_WORD[outcome]}`,
  })
  return worth(outcome)
}

function evalNode(
  cond: AutomationWhen,
  path: string,
  reader: ConditionReader,
  now: number,
  out: AutomationConditionTraceNode[],
  state: EvalState,
): Judged {
  if (isEventLeaf(cond)) return evalEventLeaf(cond, path, state, out)
  /** A leaf that could not be judged, and what it could not read. */
  const notKnown = (
    reason: string,
    facts: Partial<AutomationConditionTraceNode> = {},
    seen: 'unknown' | 'pass' | 'fail' = 'unknown',
  ): Judged => {
    out.push({ ...facts, path, kind: cond.kind, outcome: 'unknown', reason })
    return worth('unknown', seen)
  }
  switch (cond.kind) {
    case 'device-is': {
      const observed = reader.read(cond.deviceId, cond.cap, cond.fieldPath)
      const base = {
        path,
        kind: cond.kind,
        deviceId: cond.deviceId,
        cap: cond.cap,
        fieldPath: cond.fieldPath,
        operator: cond.operator,
        expected: toTraceValue(cond.value),
        observed: toTraceValue(observed),
      } as const
      if (isQuantityValue(cond.value)) {
        return notKnown(
          `${cond.fieldPath} cannot be compared: the expected value's unit was never converted`,
          base,
          'fail',
        )
      }
      if (observed === undefined) {
        state.holds?.unread(path, now)
        return notKnown(`${cond.fieldPath} is not known`, base)
      }
      if (isEmptyReading(observed, cond.value)) {
        const reason = `${cond.fieldPath} is empty: the device answers that it has no value`
        const differs = compare(observed, cond.operator, cond.value)
        if (cond.for === undefined) return notKnown(reason, base, passOrFail(differs))
        if (!differs) {
          state.holds?.observe(path, cond.for, { holds: false, value: observed }, now)
          return notKnown(reason, base, 'fail')
        }
        // "is not 5" is not seen to end, nor to go on: the clock stands still
        state.holds?.unread(path, now)
        return notKnown(reason, base)
      }
      return evalCompared(cond, cond.fieldPath, observed, base, now, out, state)
    }
    case 'service-is': {
      const { ref } = cond
      const name = `${ref.service} ${ref.value}`
      const answer = reader.readService(ref)
      const observed = answer?.value ?? null
      const base = {
        path,
        kind: cond.kind,
        ref,
        operator: cond.operator,
        expected: toTraceValue(cond.value),
        observed,
      } as const
      if (isQuantityValue(cond.value)) {
        return notKnown(
          `${name} cannot be compared: the expected value's unit was never converted`,
          base,
        )
      }
      if (observed === null) {
        state.holds?.unread(path, now)
        const why =
          answer === undefined ? 'it was not read' : SERVICE_UNKNOWN[answer.reason ?? 'no-value']
        return notKnown(`${name} is not known: ${why}`, base)
      }
      return evalCompared(cond, name, observed, base, now, out, state)
    }
    case 'device-fault-is': {
      const reading = readFault(
        reader.read(cond.deviceId, ERROR_CAP, 'active'),
        reader.read(cond.deviceId, ERROR_CAP, 'code'),
        reader.read(cond.deviceId, ERROR_CAP, 'faults'),
      )
      const base = {
        path,
        kind: cond.kind,
        deviceId: cond.deviceId,
        cap: ERROR_CAP,
        fieldPath: 'faults',
        expected: cond.codes.join(', '),
      } as const
      if (reading === undefined)
        return notKnown('whether the device has a fault is not known', base)
      const outcome = passOrFail(faultMatches(reading, cond.codes))
      const shown = reading.active ? reading.codes.join(', ') || 'a fault' : 'none'
      out.push({
        ...base,
        outcome,
        observed: shown,
        reason: `faults: ${shown}, expected ${describeWantedFaults(cond.codes)} → ${outcome}`,
      })
      return worth(outcome)
    }
    case 'stationary-present': {
      const { outcome, why } = judgeStationaryPresent(cond, reader)
      const at = { deviceId: cond.deviceId, cap: ZONE_ANALYTICS_CAP } as const
      if (outcome === 'unknown') return notKnown(why, at)
      out.push({ ...at, path, kind: cond.kind, outcome, reason: `${why} → ${outcome}` })
      return worth(outcome)
    }
    case 'expression': {
      const values: Record<string, string | number | boolean | null> = {}
      for (const [alias, binding] of Object.entries(cond.bindings)) {
        if (binding.kind === 'literal') {
          values[alias] = toExpressionValue(binding.value) ?? null
          continue
        }
        const raw =
          binding.kind === 'global'
            ? reader.readStable(
                binding.sourceStableId,
                binding.cap,
                binding.fieldPath,
                binding.addonId,
              )
            : undefined
        if (raw === undefined) {
          state.holds?.unread(path, now)
          return notKnown(`${alias} is not known`)
        }
        values[alias] = toExpressionValue(raw) ?? null
      }
      const result = evaluateExpressionSource(cond.expr, values, now)
      if (!result.ok) {
        // every input was read: an empty one is what cannot be computed with
        if (cond.for !== undefined) {
          state.holds?.observe(path, cond.for, { holds: false, value: false }, now)
        }
        return notKnown(`${cond.expr} could not be computed: ${result.error}`, {}, 'fail')
      }
      const truth = result.value === true
      const hold =
        cond.for === undefined
          ? undefined
          : judgeHold(
              cond.for,
              state.holds?.observe(path, cond.for, { holds: truth, value: truth }, now),
              truth,
            )
      noteDue(state, hold)
      const outcome = hold?.outcome ?? passOrFail(truth)
      out.push({
        path,
        kind: cond.kind,
        outcome,
        reason: `${cond.expr} with ${JSON.stringify(values)}${hold === undefined ? '' : ` (${hold.why})`} → ${OUTCOME_WORD[outcome]}`,
      })
      return worth(outcome)
    }
    case 'time-is': {
      if (state.site === undefined) return notKnown('the site clock is not known here')
      const verdict = judgeTimeWindow(cond, now, state.site)
      if (verdict.nextChangeAtMs !== null) {
        const due = Math.max(0, verdict.nextChangeAtMs - now)
        state.timeDueInMs = state.timeDueInMs === undefined ? due : Math.min(state.timeDueInMs, due)
      }
      if (verdict.unknown) return notKnown(verdict.why)
      const outcome = passOrFail(verdict.inside)
      out.push({
        path,
        kind: cond.kind,
        outcome,
        reason: `${verdict.why} → ${outcome}`,
      })
      return worth(outcome)
    }
    case 'triggered-by': {
      const named = cond.leafIds.map((id) => `"${id}"`).join(', ')
      if (state.trigger === 'unknown') {
        return notKnown(
          `what started this run is not known here, so "triggered by ${named}" cannot be judged`,
        )
      }
      const fired = state.trigger.leafId
      const outcome = passOrFail(fired !== null && cond.leafIds.includes(fired))
      out.push({
        path,
        kind: cond.kind,
        outcome,
        reason: `${fired === null ? 'no named trigger started this run' : `started by "${fired}"`}, wanted ${named} → ${outcome}`,
      })
      return worth(outcome)
    }
    case 'not': {
      const at = out.length
      out.push({ path, kind: 'not', outcome: 'not-evaluated', reason: '' })
      const inner = evalNode(cond.child, `${path}.0`, reader, now, out, state)
      const outcome = NEGATED[inner.outcome]
      out.splice(at, 1, {
        path,
        kind: 'not',
        outcome,
        reason:
          inner.outcome === 'not-evaluated'
            ? 'trigger skipped: nothing to negate'
            : `not (${OUTCOME_WORD[inner.outcome]}) → ${OUTCOME_WORD[outcome]}`,
      })
      return worth(outcome, NEGATED[inner.seen])
    }
    case 'all':
    case 'any': {
      const at = out.length
      out.push({ path, kind: cond.kind, outcome: 'not-evaluated', reason: '' })
      // `all` is decided by a false, `any` by a true; an unread child decides nothing,
      // so the ones after it are still judged
      const deciding = cond.kind === 'all' ? 'fail' : 'pass'
      let decided: number | null = null
      const unknownAt: string[] = []
      const seen: TraceNodeOutcome[] = []
      for (const [i, child] of cond.children.entries()) {
        const childPath = `${path}.${i}`
        if (decided !== null) {
          markSkipped(child, childPath, `short-circuited by ${path}.${decided}`, out)
          continue
        }
        const { outcome, seen: childSeen } = evalNode(child, childPath, reader, now, out, state)
        if (outcome === 'not-evaluated') continue // a skipped trigger: the siblings decide
        seen.push(childSeen)
        if (outcome === deciding) decided = i
        else if (outcome === 'unknown') unknownAt.push(childPath)
      }
      const verdict = groupVerdict({
        kind: cond.kind,
        path,
        children: cond.children.length,
        judged: seen.length,
        decided,
        unknownAt,
      })
      out.splice(at, 1, { path, kind: cond.kind, ...verdict })
      return verdict.outcome === 'unknown'
        ? worth('unknown', seenGroup(cond.kind, seen))
        : worth(verdict.outcome)
    }
  }
}

/** Options of one evaluation of a `when` tree. */
export interface WhenEvaluationOptions {
  /** The path of the event leaf that occurred (`when.0`); absent for a state-only tree. */
  readonly firedPath?: string
  /** A run by hand skips the trigger: every event leaf is neutral (not evaluated), the state leaves are judged as always. */
  readonly triggerSkipped?: boolean
  /** Keeps the clock of every `for` in the tree. Without it a hold cannot be judged (unknown). */
  readonly holds?: HoldTracker
  /** The root path (default `when`; the legacy wrapper keeps `conditions`). */
  readonly rootPath?: string
  /** The site the `time-is` leaves read their clock on; absent, such a leaf is unknown. */
  readonly site?: TimeSite
  /**
   * What started the run, for a `triggered-by` leaf. Absent, it is read off
   * the tree itself: the id of the leaf at `firedPath`. A tree that is NOT the
   * one the trigger sits in (a step guard) must be told, or say `'unknown'`.
   */
  readonly trigger?: RunTrigger | 'unknown'
}

/** What started a run: the id of the event leaf that fired, or null when none with an id did. */
export interface RunTrigger {
  readonly leafId: string | null
}

/** Evaluate a `when` tree: the fired event leaf is true, every other event leaf false. */
export function evaluateWhenTree(
  when: AutomationWhen,
  reader: ConditionReader,
  now: number,
  options: WhenEvaluationOptions = {},
): ConditionEvaluation {
  const nodes: AutomationConditionTraceNode[] = []
  const state: EvalState = {
    firedPath: options.firedPath,
    triggerSkipped: options.triggerSkipped === true,
    holds: options.holds,
    holdDueInMs: undefined,
    site: options.site,
    timeDueInMs: undefined,
    trigger: options.trigger ?? {
      leafId: options.firedPath === undefined ? null : eventLeafIdAt(when, options.firedPath),
    },
  }
  const { outcome, seen } = evalNode(when, options.rootPath ?? 'when', reader, now, nodes, state)
  // a tree of nothing but skipped triggers has no condition left to fail
  const pass = outcome === 'pass' || outcome === 'not-evaluated'
  const observedFalse = seen === 'fail'
  return {
    result: pass ? 'true' : outcome === 'unknown' ? 'unknown' : 'false',
    pass,
    unknown: outcome === 'unknown' && !observedFalse,
    observedFalse,
    nodes,
    ...(state.holdDueInMs === undefined ? {} : { holdDueInMs: state.holdDueInMs }),
    ...(state.timeDueInMs === undefined ? {} : { timeDueInMs: state.timeDueInMs }),
  }
}

/** Does any state leaf of the tree carry a `for`? */
export function hasHoldLeaves(when: AutomationWhen): boolean {
  let found = false
  forEachLeaf(when, (leaf) => {
    if ('for' in leaf && !isEventLeaf(leaf) && leaf.for !== undefined) found = true
  })
  return found
}

/**
 * Feed the clock of EVERY `for` leaf, each on its own: a short-circuit in the
 * tree (an event leaf that is false right now) must not stop a hold from
 * counting. Returns the soonest a pending hold completes (ms), or undefined.
 */
export function observeHoldLeaves(
  when: AutomationWhen,
  reader: ConditionReader,
  now: number,
  holds: HoldTracker,
  rootPath = 'when',
): number | undefined {
  let due: number | undefined
  forEachLeaf(
    when,
    (leaf, path) => {
      if (isEventLeaf(leaf) || !('for' in leaf) || leaf.for === undefined) return
      const state: EvalState = {
        firedPath: undefined,
        triggerSkipped: false,
        holds,
        holdDueInMs: undefined,
        site: undefined,
        timeDueInMs: undefined,
        trigger: 'unknown',
      }
      evalNode(leaf, path, reader, now, [], state)
      if (state.holdDueInMs !== undefined)
        due = due === undefined ? state.holdDueInMs : Math.min(due, state.holdDueInMs)
    },
    rootPath,
  )
  return due
}

/** Legacy name, for blocks generated before the single tree. No tree is a pass with no nodes. */
export function evaluateConditionTree(
  cond: LegacyCondition | undefined,
  reader: ConditionReader,
  now: number,
): ConditionEvaluation {
  if (cond === undefined) {
    return { result: 'true', pass: true, unknown: false, observedFalse: false, nodes: [] }
  }
  return evaluateWhenTree(convertLegacyCondition(cond), reader, now, {
    rootPath: 'conditions',
  })
}
