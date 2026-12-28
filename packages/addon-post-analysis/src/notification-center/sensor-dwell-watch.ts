/**
 * The host of a sensor DWELL (planning#1145, D1167): it feeds the pure
 * {@link SensorDwellWatcher} with readings, keeps one timer per open episode,
 * persists every step, and fires a notice by RE-ENTERING the one door
 * (`consumeEventAndReport`) — so mute, snooze, schedule, the deviceState gate and
 * the live picture all apply exactly as they do to the edge the sensor raised.
 *
 * Sources of truth, in order:
 *  - the SLICE (`readSlices`): every reading comes from the device's own
 *    runtime state, never from an event's payload — an event is only a nudge;
 *  - the durable ledger (`SensorDwellStore`): `since` and how many notices went;
 *  - the timers, which are a convenience: the 30 s reload tick sweeps the same
 *    deadlines, so a lost timer delays a notice by at most a tick.
 *
 * A FRESH read precedes every fire: a notice goes out only if the slice still
 * reads in the state. A failed read skips this fire and logs it; the next tick
 * retries. A failed read never starts, ends or fires anything (D49, D393).
 */
import { buildDwellFact } from './sensor-dwell-fact.js'
import {
  type IScopedLogger,
  type NcRule,
  sensorChangedAtOf,
  sensorLevelCapOf,
  sensorLevelOf,
} from '@dominevo/types'
import type { NcIncomingEvent } from './event-intake.js'
import type { NcLinkedStills } from './linked-stills.js'
import type { NcLinkedStillsRequest } from './live-intake.js'
import { isPersonallyGated } from './service-value-privacy.js'
import { LOCK_DOOR_OPEN_WORD } from './lock-door-edge.js'
import { LOCK_SENSOR_KIND } from './lock-principal.js'
import { type NcRuleSubject, subjectFromSensorEvent } from './rule-engine.js'
import { dwellRuleIsGated } from './sensor-dwell-gate.js'
import type { SensorDwellStore } from './sensor-dwell-store.js'
import {
  type DwellDue,
  type DwellEpisode,
  type DwellReading,
  type DwellRuleSpec,
  type DwellSource,
  DWELL_GATE_DRY_MS,
  dwellEpisodeKey,
  nextDwellDeadline,
  SensorDwellWatcher,
} from './sensor-dwell-watcher.js'

/** A device's runtime slices by cap name; `null` = the read FAILED (never "empty"). */
export type SensorSlices = Readonly<Record<string, unknown>>

export interface SensorDwellWatchDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly store: SensorDwellStore
  /** The enabled device-event rules; `null` until the rule mirror was read once (D49). */
  readonly rules: () => readonly NcRule[] | null
  /** Absent = this node cannot read slices: the watch is inert (and says so once). */
  readonly readSlices?: (deviceId: number) => Promise<SensorSlices | null>
  /**
   * A FRESH read of the rule's gates (`deviceState` word and `deviceReading` number):
   * `true` pass, `false` refused, `null` unreadable. Absent while a rule carries a gate
   * = unreadable, so the rule fires nothing (D393).
   */
  readonly readGate?: (rule: NcRule) => Promise<boolean | null>
  /** The ONE door, reporting form: true when a rule matched. */
  readonly emit: (event: NcIncomingEvent) => Promise<boolean>
  /** Non-camera device ids, for the boot scan of rules that name no device. */
  readonly sensorCandidates?: () => readonly number[]
  /**
   * The cameras that link a sensor, primary first, unfiltered (the live edge's own
   * source). `[]` is both "none" and "not answered": the notice is then text-only.
   */
  readonly linkedCamerasOf?: (sensorId: number, kind: string) => Promise<readonly number[]>
  /** The linked cameras a notification may show — not muted (D62). Default: all. */
  readonly unmutedCameras?: (cameraIds: readonly number[]) => readonly number[]
  /** Start the live capture of the linked cameras (D1070); the shelf owners, or none. */
  readonly beginLinkedStills?: (request: NcLinkedStillsRequest) => NcLinkedStills | undefined
  /** Does this rule hold a lock open while its DOOR is (`ruleHearsDoorAsAlarm`)? */
  readonly hearsDoorAsAlarm?: (rule: NcRule) => boolean
  /** A cancellable one-shot timer; defaults to an unref'd `setTimeout`. */
  readonly schedule?: (run: () => void, delayMs: number) => () => void
}

/** A timer never waits longer than this; it re-arms itself (the tick sweeps anyway). */
const MAX_TIMER_MS = 24 * 3_600_000
/** An OVERDUE episode (its fire was skipped) is retried no sooner than this; the tick also sweeps. */
const RETRY_MS = 30_000
/** Concurrent slice reads of the boot scan. */
const BOOT_SCAN_CONCURRENCY = 4
/** A rule naming no device re-scans the non-camera devices every this many ticks. */
const SCAN_EVERY_TICKS = 10

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sliceFor(slices: SensorSlices, kind: string): Record<string, unknown> | null {
  const cap = sensorLevelCapOf(kind)
  if (cap === undefined) return null
  const value = Object.entries(slices).find(([name]) => name === cap)?.[1]
  return isRecord(value) ? value : null
}

function defaultSchedule(run: () => void, delayMs: number): () => void {
  const timer = setTimeout(run, delayMs)
  timer.unref()
  return () => clearTimeout(timer)
}

/** The watcher's spec of a dwell rule; `null` = the rule carries no dwell. */
export function dwellSpecOf(rule: NcRule): DwellRuleSpec | null {
  const dwell = rule.conditions.sensorDwell
  if (dwell === undefined) return null
  return {
    ruleId: rule.id,
    state: dwell.state,
    afterMs: dwell.afterSec * 1000,
    ...(dwell.repeatEverySec !== undefined ? { repeatEveryMs: dwell.repeatEverySec * 1000 } : {}),
    ...(dwell.maxRepeats !== undefined ? { maxRepeats: dwell.maxRepeats } : {}),
    notifyOnEnd: dwell.notifyOnEnd === true,
  }
}

function lower(values: readonly string[]): ReadonlySet<string> {
  return new Set(values.map((value) => value.trim().toLowerCase()))
}

/** What the last slice read said of one (sensor, kind): reported, never decisive. */
export interface DwellStatusRead {
  readonly sensorId: number
  readonly kind: string
  readonly at: number
  /** `undefined` = the read could not tell (a failed read, or a slice with no level). */
  readonly level: boolean | undefined
  readonly failed: boolean
}

/**
 * The watch's in-memory state a status line needs, taken synchronously (D49): no slice read,
 * no gate read, no ledger write, not on the lane. `inert` = the watch cannot answer at all.
 */
export interface DwellStatusSnapshot {
  readonly inert: 'cannot-read-slices' | 'ledger-unanswered' | 'rules-not-loaded' | null
  /** This rule's open episodes. */
  readonly episodes: readonly DwellEpisode[]
  readonly reads: readonly DwellStatusRead[]
  /** Per episode of this rule whose owed notice a gate refused: `false` read false, `null` unreadable. */
  readonly gateSkips: readonly { readonly sensorId: number; readonly gate: boolean | null }[]
}

function readKey(sensorId: number, kind: string): string {
  return `${String(sensorId)}:${kind.trim().toLowerCase()}`
}

interface WatchedRule {
  readonly rule: NcRule
  readonly spec: DwellRuleSpec
  readonly kinds: ReadonlySet<string>
}

export class NcSensorDwellWatch {
  private readonly watcher = new SensorDwellWatcher()
  private readonly timers = new Map<string, () => void>()
  /** The last gate state a skipped fire said, per episode — so a retry stays silent. */
  private readonly gateSkipLogged = new Map<string, boolean | null>()
  /** Sensors seen on a live edge this process, by kind — reconcile candidates. */
  private readonly observed = new Map<number, Set<string>>()
  /** The last read of each (sensor, kind), for the status line only. */
  private readonly lastRead = new Map<string, DwellStatusRead>()
  private hydrated = false
  private readonly schedule: (run: () => void, delayMs: number) => () => void
  private chain: Promise<void> = Promise.resolve()
  private disposed = false
  private inertLogged = false
  private ticks = 0

  constructor(private readonly deps: SensorDwellWatchDeps) {
    this.schedule = deps.schedule ?? defaultSchedule
  }

  /** Open episodes, for specs and the boot report. */
  episodes(): readonly DwellEpisode[] {
    return this.watcher.episodes()
  }

  /**
   * The state a status line shows, as it is NOW in memory (D49). Synchronous and pure:
   * it never reads a slice or a gate and never touches the ledger.
   */
  statusSnapshot(rule: NcRule): DwellStatusSnapshot {
    const inert =
      this.deps.readSlices === undefined
        ? 'cannot-read-slices'
        : !this.hydrated
          ? 'ledger-unanswered'
          : this.deps.rules() === null
            ? 'rules-not-loaded'
            : null
    const episodes = this.watcher.episodes().filter((e) => e.ruleId === rule.id)
    const gateSkips: { sensorId: number; gate: boolean | null }[] = []
    for (const episode of episodes) {
      const gate = this.gateSkipLogged.get(dwellEpisodeKey(episode.ruleId, episode.sensorId))
      if (gate !== undefined) gateSkips.push({ sensorId: episode.sensorId, gate })
    }
    return { inert, episodes, reads: [...this.lastRead.values()], gateSkips }
  }

  private noteRead(sensorId: number, kind: string, slices: SensorSlices | null): void {
    this.lastRead.set(readKey(sensorId, kind), {
      sensorId,
      kind: kind.trim().toLowerCase(),
      at: this.deps.now(),
      level: slices === null ? undefined : this.readingOf(kind, slices).level,
      failed: slices === null,
    })
  }

  // ── boot ──────────────────────────────────────────────────────────

  /**
   * Boot: load the ledger, read the slices once (episodes, the rules' named
   * devices, and — for a rule naming no device — every non-camera device), then
   * re-arm. A deadline that passed during downtime fires ONCE if the fresh read
   * still says raised. An unanswered ledger or read fires nothing.
   */
  async hydrate(): Promise<void> {
    const rows = await this.deps.store.load()
    if (!this.deps.store.hasAnswered()) {
      this.deps.logger.warn('sensor dwell ledger unanswered at boot: nothing re-armed')
      return
    }
    this.watcher.hydrate(rows)
    this.hydrated = true
    await this.run(async () => {
      await this.reconcile('read', true)
      await this.sweep()
    })
  }

  /** The 30 s reload tick: reconcile the episodes against the slices, then sweep deadlines. */
  tick(): Promise<void> {
    this.ticks += 1
    const scan = this.ticks % SCAN_EVERY_TICKS === 0
    return this.run(async () => {
      await this.reconcile('read', scan)
      await this.sweep()
    })
  }

  /**
   * A live sensor edge was consumed. It is a NUDGE: the sensor is registered as
   * observed and ONE fresh read of it decides — the event's own payload is never
   * the level. The read is the edge's confirmation, so it counts like an event
   * (a clear ends the episode at once).
   */
  observeLive(subject: NcRuleSubject): void {
    if (subject.kind !== 'device-event' || subject.source !== 'sensor') return
    if (subject.sensorDwell !== undefined || subject.sensorKind === undefined) return
    if (sensorLevelCapOf(subject.sensorKind) === undefined) return
    const sensorId = subject.linkedSensorId ?? subject.sourceDeviceId ?? subject.deviceId
    const kinds = this.observed.get(sensorId) ?? new Set<string>()
    kinds.add(subject.sensorKind.trim().toLowerCase())
    this.observed.set(sensorId, kinds)
    if (this.watchedRules().length === 0) return
    void this.run(async () => {
      await this.reconcile('event', false, new Set([sensorId]))
      await this.sweep()
    })
  }

  evictDevice(deviceId: number): void {
    this.observed.delete(deviceId)
    for (const [key, read] of this.lastRead)
      if (read.sensorId === deviceId) this.lastRead.delete(key)
    for (const episode of this.watcher.evictDevice(deviceId)) this.cancelTimer(episode)
    this.deps.store.evictDevice(deviceId)
  }

  dispose(): void {
    this.disposed = true
    for (const cancel of this.timers.values()) cancel()
    this.timers.clear()
  }

  // ── the single lane ───────────────────────────────────────────────

  /** Everything that touches the watcher runs on one chain: no two reads interleave. */
  private run(work: () => Promise<void>): Promise<void> {
    const next = this.chain.then(async () => {
      if (this.disposed) return
      try {
        await work()
      } catch (err: unknown) {
        this.deps.logger.warn('sensor dwell pass failed', { meta: { error: String(err) } })
      }
    })
    this.chain = next
    return next
  }

  private watchedRules(): readonly WatchedRule[] {
    const rules = this.deps.rules()
    if (rules === null) return []
    const watched: WatchedRule[] = []
    for (const rule of rules) {
      const spec = dwellSpecOf(rule)
      if (spec === null || !rule.enabled) continue
      watched.push({ rule, spec, kinds: lower(rule.conditions.sensorKinds ?? []) })
    }
    return watched
  }

  private covers(entry: WatchedRule, sensorId: number, kind: string): boolean {
    if (!entry.kinds.has(kind.trim().toLowerCase())) return false
    const { devices, devicesExclude } = entry.rule.conditions
    if (devices !== undefined && devices.length > 0 && !devices.includes(sensorId)) return false
    return devicesExclude === undefined || !devicesExclude.includes(sensorId)
  }

  // ── reconcile ─────────────────────────────────────────────────────

  private async reconcile(
    source: DwellSource,
    boot: boolean,
    only?: ReadonlySet<number>,
  ): Promise<void> {
    if (this.deps.readSlices === undefined) {
      if (!this.inertLogged) {
        this.inertLogged = true
        this.deps.logger.info('sensor dwell inert: this node cannot read device slices')
      }
      return
    }
    const rules = this.deps.rules()
    if (rules === null) return
    const watched = this.watchedRules()
    await this.dropUnwatched(watched)
    if (watched.length === 0) {
      this.lastRead.clear()
      return
    }
    const sensors = this.candidateSensors(watched, boot, only)
    if (only === undefined) {
      // Bounded to the current candidates: a sensor no rule reaches any more is forgotten.
      for (const [key, read] of this.lastRead) {
        if (!sensors.has(read.sensorId)) this.lastRead.delete(key)
      }
    }
    const reads = await this.readAll([...sensors])
    for (const entry of watched) {
      for (const [sensorId, slices] of reads) {
        for (const kind of entry.kinds) {
          if (!this.covers(entry, sensorId, kind)) continue
          this.noteRead(sensorId, kind, slices)
          if (slices === null) continue
          await this.apply(entry, { sensorId, kind }, slices, source)
        }
      }
    }
    for (const [sensorId, slices] of reads) {
      if (slices !== null) continue
      this.deps.logger.debug('sensor dwell read failed: episode kept', {
        tags: { deviceId: sensorId },
      })
    }
  }

  private candidateSensors(
    watched: readonly WatchedRule[],
    boot: boolean,
    only: ReadonlySet<number> | undefined,
  ): ReadonlySet<number> {
    const ids = new Set<number>()
    for (const episode of this.watcher.episodes()) ids.add(episode.sensorId)
    for (const entry of watched) {
      for (const id of entry.rule.conditions.devices ?? []) ids.add(id)
      for (const [id, kinds] of this.observed) {
        if ([...kinds].some((kind) => entry.kinds.has(kind))) ids.add(id)
      }
      const unfiltered = (entry.rule.conditions.devices ?? []).length === 0
      if (boot && unfiltered) for (const id of this.deps.sensorCandidates?.() ?? []) ids.add(id)
    }
    if (only === undefined) return ids
    return new Set([...ids].filter((id) => only.has(id)))
  }

  private async readAll(
    sensorIds: readonly number[],
  ): Promise<ReadonlyMap<number, SensorSlices | null>> {
    const read = this.deps.readSlices
    const out = new Map<number, SensorSlices | null>()
    if (read === undefined) return out
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < sensorIds.length) {
        const sensorId = sensorIds[next++]
        if (sensorId === undefined) return
        try {
          out.set(sensorId, await read(sensorId))
        } catch {
          out.set(sensorId, null)
        }
      }
    }
    await Promise.all(Array.from({ length: BOOT_SCAN_CONCURRENCY }, worker))
    return out
  }

  private readingOf(kind: string, slices: SensorSlices, rule?: NcRule): DwellReading {
    const slice = sliceFor(slices, kind)
    const openForAlarm =
      kind.trim().toLowerCase() === LOCK_SENSOR_KIND &&
      slice?.['state'] === LOCK_DOOR_OPEN_WORD &&
      slice['lastChangedAt'] !== 0 &&
      rule !== undefined &&
      this.deps.hearsDoorAsAlarm?.(rule) === true
    if (openForAlarm) return { level: true, changedAt: sensorChangedAtOf(kind, slice) }
    return { level: sensorLevelOf(kind, slice), changedAt: sensorChangedAtOf(kind, slice) }
  }

  private async apply(
    entry: WatchedRule,
    sensor: { readonly sensorId: number; readonly kind: string },
    slices: SensorSlices,
    source: DwellSource,
  ): Promise<void> {
    const now = this.deps.now()
    const change = this.watcher.observe(
      entry.spec,
      sensor,
      this.readingOf(sensor.kind, slices, entry.rule),
      now,
      source,
    )
    if (change.type === 'started') {
      this.deps.logger.info('sensor dwell started', {
        tags: { deviceId: sensor.sensorId },
        meta: { ruleId: entry.rule.id, kind: sensor.kind, since: change.episode.since },
      })
      await this.persist(change.episode)
      this.arm(change.episode)
    } else if (change.type === 'ended') {
      await this.finish(entry, change.episode, change.notify, now)
    }
  }

  private async finish(
    entry: WatchedRule,
    episode: DwellEpisode,
    notify: boolean,
    now: number,
  ): Promise<void> {
    this.cancelTimer(episode)
    this.gateSkipLogged.delete(dwellEpisodeKey(episode.ruleId, episode.sensorId))
    this.deps.logger.info('sensor dwell ended', {
      tags: { deviceId: episode.sensorId },
      meta: {
        ruleId: entry.rule.id,
        firedCount: episode.firedCount,
        heldMs: now - episode.since,
        notify,
      },
    })
    try {
      await this.deps.store.forget(episode)
    } catch (err: unknown) {
      this.deps.logger.warn('sensor dwell row not removed', {
        tags: { deviceId: episode.sensorId },
        meta: { ruleId: entry.rule.id, error: String(err) },
      })
    }
    if (notify) await this.emitNotice(episode, 'end', entry.spec.state, 0, now, now)
  }

  private async dropUnwatched(watched: readonly WatchedRule[]): Promise<void> {
    const specs = new Map(watched.map((entry) => [entry.spec.ruleId, entry.spec]))
    const dropped = [...this.watcher.dropUnwatched(specs)]
    for (const episode of this.watcher.episodes()) {
      const entry = watched.find((item) => item.spec.ruleId === episode.ruleId)
      // A rule edited off this sensor (devices, devicesExclude, sensorKinds) no longer covers it.
      if (entry === undefined || this.covers(entry, episode.sensorId, episode.kind)) continue
      const gone = this.watcher.drop(episode.ruleId, episode.sensorId)
      if (gone !== undefined) dropped.push(gone)
    }
    for (const episode of dropped) {
      this.cancelTimer(episode)
      this.deps.logger.info('sensor dwell dropped: its rule no longer watches it', {
        tags: { deviceId: episode.sensorId },
        meta: { ruleId: episode.ruleId },
      })
      await this.deps.store.forget(episode).catch(() => undefined)
    }
  }

  // ── fire ──────────────────────────────────────────────────────────

  private async sweep(): Promise<void> {
    const watched = this.watchedRules()
    await this.watchGates(watched)
    const specs = new Map(watched.map((entry) => [entry.spec.ruleId, entry.spec]))
    for (const due of this.watcher.due(specs, this.deps.now())) {
      const entry = watched.find((item) => item.spec.ruleId === due.episode.ruleId)
      if (entry === undefined) continue
      try {
        await this.fire(entry, due)
      } catch (err: unknown) {
        this.deps.logger.warn('sensor dwell fire failed', {
          tags: { deviceId: due.episode.sensorId },
          meta: { ruleId: due.episode.ruleId, error: String(err) },
        })
      }
    }
    for (const episode of this.watcher.episodes()) {
      if (!this.timers.has(dwellEpisodeKey(episode.ruleId, episode.sensorId))) this.arm(episode)
    }
  }

  /**
   * A window that notified is watched through its gate: one that reads false for
   * {@link DWELL_GATE_DRY_MS} without a break is a NEW shower (the window reopens); a true
   * read clears the dry clock; one that cannot be read changes nothing. Without this read a
   * rule with no repeat would never look at its gate again.
   */
  private async watchGates(watched: readonly WatchedRule[]): Promise<void> {
    for (const episode of this.watcher.episodes()) {
      if (episode.firedCount === 0) continue
      const entry = watched.find((item) => item.spec.ruleId === episode.ruleId)
      if (entry === undefined || !dwellRuleIsGated(entry.rule)) continue
      await this.applyGate(entry, episode, await this.gateOf(entry.rule))
    }
  }

  private async applyGate(
    entry: WatchedRule,
    episode: DwellEpisode,
    gate: boolean | null,
  ): Promise<void> {
    const key = dwellEpisodeKey(episode.ruleId, episode.sensorId)
    const result = this.watcher.observeGate(key, gate, this.deps.now())
    if (result === undefined) return
    await this.persist(result.episode)
    if (result.change !== 'reopened') return
    if (!isPersonallyGated(entry.rule)) {
      this.deps.logger.info('sensor dwell gate closed long enough: the next pass notifies again', {
        tags: { deviceId: episode.sensorId },
        meta: {
          ruleId: entry.rule.id,
          since: result.episode.since,
          gateEpoch: result.episode.gateEpoch,
          dryMs: DWELL_GATE_DRY_MS,
        },
      })
    }
    this.arm(result.episode)
  }

  private async gateOf(rule: NcRule): Promise<boolean | null> {
    if (!dwellRuleIsGated(rule)) return true
    if (this.deps.readGate === undefined) return null
    try {
      return await this.deps.readGate(rule)
    } catch (err: unknown) {
      this.deps.logger.warn('sensor dwell gate read failed', {
        tags: {
          deviceId:
            rule.conditions.deviceReading?.deviceId ?? rule.conditions.deviceState?.deviceId,
        },
        meta: { ruleId: rule.id, error: String(err) },
      })
      return null
    }
  }

  /** A FRESH read, then the notice — only if the sensor still reads in the state. */
  private async fire(entry: WatchedRule, due: DwellDue): Promise<void> {
    const { episode } = due
    const tags = { deviceId: episode.sensorId }
    const slices = await this.readFresh(episode.sensorId)
    this.noteRead(episode.sensorId, episode.kind, slices)
    if (slices === null) {
      this.deps.logger.warn('sensor dwell fire skipped: the sensor could not be read', {
        tags,
        meta: { ruleId: entry.rule.id, retry: 'next tick' },
      })
      return
    }
    const reading = this.readingOf(episode.kind, slices, entry.rule)
    if (reading.level === undefined) {
      this.deps.logger.warn('sensor dwell fire skipped: the sensor has no level', {
        tags,
        meta: { ruleId: entry.rule.id, retry: 'next tick' },
      })
      return
    }
    if (reading.level !== (entry.spec.state === 'raised')) {
      this.deps.logger.info('sensor dwell fire skipped: the sensor left the state', {
        tags,
        meta: { ruleId: entry.rule.id },
      })
      await this.apply(entry, episode, slices, 'read')
      return
    }
    // The gates are read fresh BEFORE the count moves: a notice the engine would refuse
    // (the panel disarmed, no rain) must not spend the episode's first notice. A gate that
    // reads false after notices went reopens the window (a new shower notifies again); one
    // that could not be read changes nothing, and the tick retries.
    const gate = await this.gateOf(entry.rule)
    const gateKey = dwellEpisodeKey(episode.ruleId, episode.sensorId)
    if (gate !== true) {
      // Said once per state change, not every tick (the tick retries silently).
      const isSaid = this.gateSkipLogged.has(gateKey)
      const isChanged = this.gateSkipLogged.get(gateKey) !== gate
      this.gateSkipLogged.set(gateKey, gate)
      if (isPersonallyGated(entry.rule) ? !isSaid : isChanged) {
        this.deps.logger.info(`sensor dwell fire skipped: ${gateSkipWords(entry.rule, gate)}`, {
          tags,
          meta: { ruleId: entry.rule.id, retry: 'next tick' },
        })
      }
      if (episode.firedCount > 0) await this.applyGate(entry, episode, gate)
      return
    }
    this.gateSkipLogged.delete(gateKey)
    const now = this.deps.now()
    // The count is durable BEFORE the notice leaves: a crash between the two loses at most
    // this one notice (said by the next boot's ledger), never sends it twice.
    const fired = this.watcher.markFired(dwellEpisodeKey(episode.ruleId, episode.sensorId), now)
    if (fired !== undefined) await this.persist(fired)
    await this.emitNotice(episode, due.phase, entry.spec.state, due.n, due.deadlineMs, now)
    if (fired !== undefined) this.arm(fired)
  }

  private async readFresh(sensorId: number): Promise<SensorSlices | null> {
    try {
      return (await this.deps.readSlices?.(sensorId)) ?? null
    } catch {
      return null
    }
  }

  private async emitNotice(
    episode: DwellEpisode,
    phase: 'first' | 'repeat' | 'end',
    state: DwellRuleSpec['state'],
    n: number,
    timestamp: number,
    now: number,
  ): Promise<void> {
    const tags = { deviceId: episode.sensorId }
    const tail = phase === 'end' ? 'end' : String(n)
    const recordId = `dwell:${String(episode.sensorId)}:${String(episode.since)}:${String(episode.gateEpoch)}:${tail}`
    const sensorDwell = buildDwellFact({ phase, state, n, sinceMs: episode.since, now })
    const subject: NcRuleSubject = {
      ...(await this.sensorSubject(episode, recordId, timestamp, state, phase)),
      sensorDwell,
    }
    const event: NcIncomingEvent = {
      subject,
      kind: 'device-event',
      origin: 'sensor',
      // A repeat is paced by its own `repeatEverySec`: the rule cooldown (which the first
      // notice of the episode already set) must not swallow it.
      controls: {
        onlyRuleId: episode.ruleId,
        ...(phase === 'repeat' ? { bypassCooldown: true } : {}),
      },
      log: () => ({ tags, meta: { recordId, ruleId: episode.ruleId, phase } }),
    }
    try {
      const matched = await this.deps.emit(event)
      if (!matched) {
        this.deps.logger.info('sensor dwell notice matched no rule', {
          tags,
          meta: { ruleId: episode.ruleId, phase, recordId },
        })
      }
    } catch (err: unknown) {
      this.deps.logger.warn('sensor dwell notice not delivered', {
        tags,
        meta: { ruleId: episode.ruleId, phase, recordId, error: String(err) },
      })
    }
  }

  /**
   * The subject's sensor half. A sensor linked to cameras is the LINKED SET the live edge
   * evaluates (D632): the primary camera is the device, every camera not muted rides along,
   * and the live capture starts now (D1070). No linked camera, or an unanswered link read,
   * is the unowned sensor: itself, text-only.
   */
  private async sensorSubject(
    episode: DwellEpisode,
    recordId: string,
    timestamp: number,
    state: DwellRuleSpec['state'],
    phase: 'first' | 'repeat' | 'end',
  ): Promise<NcRuleSubject> {
    const sensorEvent = {
      id: recordId,
      deviceId: episode.sensorId,
      sourceDeviceId: episode.sensorId,
      kind: episode.kind,
      value: null,
      timestamp,
    }
    const all = await this.linkedCameras(episode)
    const shown = this.deps.unmutedCameras?.(all) ?? all
    if (shown.length === 0) {
      return { ...subjectFromSensorEvent(sensorEvent), linkedCameraIds: [] }
    }
    const raised = (state === 'raised') !== (phase === 'end')
    const linkedStills = this.deps.beginLinkedStills?.({
      sensorId: episode.sensorId,
      sensorKind: episode.kind,
      cameraIds: all,
      rowCameraIds: [],
      atMs: this.deps.now(),
      sensorRaised: raised,
      dwellRuleId: episode.ruleId,
    })
    return subjectFromSensorEvent(
      { ...sensorEvent, deviceId: shown[0] ?? episode.sensorId },
      undefined,
      {
        linkedCameraIds: shown,
        rowCameraIds: [],
        mutedRowCameraIds: [],
        ...(linkedStills !== undefined ? { linkedStills } : {}),
      },
    )
  }

  private async linkedCameras(episode: DwellEpisode): Promise<readonly number[]> {
    try {
      return (await this.deps.linkedCamerasOf?.(episode.sensorId, episode.kind)) ?? []
    } catch (err: unknown) {
      this.deps.logger.warn('sensor dwell linked cameras unreadable: the notice is text-only', {
        tags: { deviceId: episode.sensorId },
        meta: { ruleId: episode.ruleId, error: String(err) },
      })
      return []
    }
  }

  // ── timers and rows ───────────────────────────────────────────────

  private arm(episode: DwellEpisode): void {
    this.cancelTimer(episode)
    if (this.disposed) return
    const watched = this.watchedRules().find((entry) => entry.spec.ruleId === episode.ruleId)
    if (watched === undefined) return
    const deadline = nextDwellDeadline(watched.spec, episode)
    if (deadline === null) return
    const wait = deadline - this.deps.now()
    const delay = wait <= 0 ? RETRY_MS : Math.min(MAX_TIMER_MS, wait)
    const key = dwellEpisodeKey(episode.ruleId, episode.sensorId)
    this.timers.set(
      key,
      this.schedule(() => {
        this.timers.delete(key)
        void this.run(() => this.sweep())
      }, delay),
    )
  }

  private cancelTimer(episode: DwellEpisode): void {
    const key = dwellEpisodeKey(episode.ruleId, episode.sensorId)
    this.timers.get(key)?.()
    this.timers.delete(key)
  }

  private async persist(episode: DwellEpisode): Promise<void> {
    try {
      await this.deps.store.put(episode)
    } catch (err: unknown) {
      this.deps.logger.warn('sensor dwell row not written', {
        tags: { deviceId: episode.sensorId },
        meta: { ruleId: episode.ruleId, error: String(err) },
      })
    }
  }
}

function gateSkipWords(rule: NcRule, gate: boolean | null): string {
  if (isPersonallyGated(rule)) return 'the rule does not apply now'
  return gate === false ? 'a gate reads false' : 'a gate could not be read'
}
