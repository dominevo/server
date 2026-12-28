/**
 * Keeps the locks of an armed mode locked (D1296).
 *
 *  - NEVER a command to a lock that reads `locked`, for any reason: on a bolt that is already
 *    thrown it can end in a jam that leaves the door open. The state is read right before the send;
 *  - on every arm, one `lock` per lock the mode secures that reads anything else. Never when its
 *    door is KNOWN to be open, nor when its state is unknown (a read that failed twice included).
 *    Never to a lock that does not answer (D1311): its state is an old one, and nothing says the
 *    command would arrive. Nothing is owed to it: once it answers, only the rules below apply;
 *    One that reads `locking` is waited for first: it may end locked by itself;
 *  - while armed, again after every opening, and at the lock's own interval when it has one: the
 *    interval only to a lock that reads `unlocked`;
 *  - each command is watched until it is locked, or judged at a bound and told, once per problem.
 *
 * It never delays or refuses the arm: every method returns at once and the work runs behind it.
 * `alarm-lock-record.ts` decides; this file owns the clock, the reads, the sends and the log.
 */
import type { AlarmArmMode, IScopedLogger } from '@dominevo/types'
import type {
  NcAlarmLockChange,
  NcAlarmLockRead,
  NcAlarmLockSighting,
} from './alarm-lock-reading.js'
import {
  afterClockSetBack,
  finishLock,
  isOwnLockMove,
  judgeLock,
  type NcAlarmLockMove,
  type NcAlarmLockRecord,
  NcAlarmLockRecordSchema,
  type NcAlarmLockWhy,
  newLockRecord,
  nextLockStep,
  observeLock,
  rereadLock,
  skipLock,
  startLock,
} from './alarm-lock-record.js'
import type { NcAlarmLockFailure, NcAlarmLockVerdict } from './alarm-lock-words.js'

/** How often a running command's lock is read, besides its own events. */
export const NC_LOCK_POLL_MS = 2_000
/** After a restart no automatic command leaves before this… */
export const NC_LOCK_BOOT_QUIET_MS = 60_000
/** …and then one lock at a time. */
export const NC_LOCK_BOOT_SPACING_MS = 5_000
/** Commands that have not answered yet, at most. */
export const NC_LOCK_MAX_IN_FLIGHT = 4
/** A read that takes longer is a failed read. */
const READ_TIMEOUT_MS = 5_000
/** A window that ended is kept this long, for a match evaluated late. */
const HOLD_KEEP_MS = 600_000

/** One covered device: a lock, something else, or not known to the directory yet. */
export interface NcAlarmCoveredDevice {
  readonly deviceId: number
  readonly kind: 'lock' | 'other' | 'unplaced'
}

/** Where the panel stands. `mode: null` = disarmed; `hold` = an entry delay or a siren runs. */
export interface NcAlarmLockPhase {
  readonly mode: AlarmArmMode | null
  readonly hold: boolean
}

export interface NcAlarmLockKeeperPorts {
  readonly panelDeviceId: number
  readonly logger: IScopedLogger
  phase(now: number): NcAlarmLockPhase
  /** Every device the mode covers, now. Synchronous: the rule mirror and the directory. */
  covered(mode: AlarmArmMode): readonly NcAlarmCoveredDevice[]
  /** The mode's secure-on-arm opt-outs. */
  optedOut(mode: AlarmArmMode): readonly number[]
  minutes(mode: AlarmArmMode, deviceId: number): number | null
  /** `null` = the read failed. */
  read(deviceId: number): Promise<NcAlarmLockRead | null>
  /** The `lock` command. Rejects when it was refused or failed. */
  lock(deviceId: number): Promise<void>
  announce(failure: NcAlarmLockFailure, now: number): void
  /** Every command's outcome, told to anybody or not. */
  judged(deviceId: number, verdict: NcAlarmLockVerdict, now: number): void
  /** It reads `locked`, with no command of ours running and no jam's own time to wait out. */
  readsLocked(deviceId: number): void
  persist(records: readonly NcAlarmLockRecord[]): void
}

/** Is what it says now possibly still the effect of our own command? */
const isSettling = (record: NcAlarmLockRecord): boolean =>
  record.watch !== null || record.jammedUntil !== null

export class NcAlarmLockKeeper {
  private readonly records = new Map<number, NcAlarmLockRecord>()
  /** Locks whose pre-command read is running. */
  private readonly dispatching = new Set<number>()
  private readonly polling = new Set<number>()
  /** Taken on by an arm the directory could not place yet: a lock only once a read says so. */
  private readonly unconfirmed = new Set<number>()
  private readonly nextPoll = new Map<number, number>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private saved = '[]'
  private stopped = false
  /** The latest instant this keeper has seen. */
  private seenAt = 0

  constructor(private readonly ports: NcAlarmLockKeeperPorts) {}

  /** Bring back what a restart interrupted. Nothing is sent before the quiet time. */
  restore(raw: readonly unknown[], now: number): void {
    let slot = now + NC_LOCK_BOOT_QUIET_MS
    let dropped = 0
    for (const entry of raw) {
      const parsed = NcAlarmLockRecordSchema.safeParse(entry)
      if (!parsed.success) {
        dropped += 1
        continue
      }
      const record = parsed.data
      // The call that was running is lost: its outcome is judged by reading the lock.
      const watch =
        record.watch === null
          ? null
          : {
              ...record.watch,
              answered: true,
              lockedSince: null,
              deadline: now + NC_LOCK_BOOT_QUIET_MS,
            }
      this.records.set(record.deviceId, {
        ...record,
        watch,
        state: watch === null ? record.state : null,
        quietUntil: slot,
      })
      slot += NC_LOCK_BOOT_SPACING_MS
    }
    this.saved = JSON.stringify([...this.records.values()])
    this.clampToClock(now)
    if (dropped > 0) {
      this.ports.logger.info('alarm locks: persisted entries this release cannot read dropped', {
        tags: { deviceId: this.ports.panelDeviceId },
        meta: { dropped },
      })
    }
  }

  /** A new arm landed. `alsoLocks`: covered devices the openings check itself read as locks. */
  arm(mode: AlarmArmMode, alsoLocks: readonly number[], now: number): void {
    this.checkClock()
    this.forgetFinished(now)
    const off = new Set(this.ports.optedOut(mode))
    const known = new Set(alsoLocks)
    for (const device of this.ports.covered(mode)) {
      const id = device.deviceId
      const isLock = device.kind === 'lock' || known.has(id)
      if (!isLock && device.kind !== 'unplaced') continue
      if (off.has(id)) {
        if (isLock) this.logSkip(id, 'arm', 'secure-on-arm-off')
        continue
      }
      const minutes = this.ports.minutes(mode, id)
      const base = this.records.get(id) ?? newLockRecord(id, minutes, now)
      const running = base.watch !== null
      if (!isLock && !this.records.has(id)) this.unconfirmed.add(id)
      if (running) this.logSkip(id, 'arm', 'command-already-running')
      this.records.set(id, {
        ...base,
        minutes,
        clockAt: now,
        owed: false,
        told: false,
        jammedUntil: null,
        quietUntil: 0,
        due: running ? null : { at: now, why: 'arm', since: now, reread: false },
      })
    }
    this.pump(now)
  }

  /**
   * The panel, its settings or the rules may have changed. Cheap and idempotent: the panel calls
   * it on every publish. Never sends anything by itself.
   */
  sync(now: number): void {
    this.checkClock()
    const { mode } = this.ports.phase(now)
    if (mode === null) {
      this.disarmed(now)
    } else {
      const off = new Set(this.ports.optedOut(mode))
      for (const device of this.ports.covered(mode)) {
        const id = device.deviceId
        const record = this.records.get(id)
        if (off.has(id) || (record === undefined && device.kind !== 'lock')) continue
        const minutes = this.ports.minutes(mode, id)
        if (record === undefined) this.records.set(id, newLockRecord(id, minutes, now))
        else if (record.minutes !== minutes) {
          this.records.set(id, { ...record, minutes, clockAt: now })
        }
      }
    }
    this.pump(now)
  }

  /** One sensor event of a device, as the lock half or the contact half it carries. */
  observe(deviceId: number, change: NcAlarmLockChange, at: number): void {
    if (!this.records.has(deviceId)) {
      if (change.state === 'locked') this.ports.readsLocked(deviceId)
      return
    }
    this.apply(deviceId, change, at)
    this.pump(Date.now())
  }

  /** The periodic read behind the events, which may be dropped (D8). */
  async reconcile(): Promise<void> {
    this.sync(Date.now())
    await Promise.all([...this.records.keys()].map((id) => this.readInto(id)))
    this.pump(Date.now())
  }

  /** Was this move of the lock the effect of our own command? `null` = nobody can say what moved. */
  isOwnMove(deviceId: number, move: NcAlarmLockMove | null): boolean {
    const record = this.records.get(deviceId)
    return record !== undefined && move !== null && isOwnLockMove(record, move)
  }

  /** The locks something is kept about. */
  known(): readonly number[] {
    return [...this.records.keys()]
  }

  /** A deleted device. */
  forget(deviceId: number): void {
    this.unconfirmed.delete(deviceId)
    this.nextPoll.delete(deviceId)
    if (!this.records.delete(deviceId)) return
    this.save()
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  // ── internals ───────────────────────────────────────────────────────

  /** Every instant kept here is of the clock: one set back would put all of it off. */
  private checkClock(): void {
    const now = Date.now()
    const setBack = now < this.seenAt
    this.seenAt = now
    if (setBack) this.clampToClock(now)
  }

  private clampToClock(now: number): void {
    const quietMs = NC_LOCK_BOOT_QUIET_MS + this.records.size * NC_LOCK_BOOT_SPACING_MS
    this.nextPoll.clear()
    for (const [id, record] of this.records) {
      const next = afterClockSetBack(record, now, quietMs)
      if (next === record) continue
      this.records.set(id, next)
      this.ports.logger.info('alarm locks: the clock was set back — what was waited for is kept', {
        tags: { deviceId: id },
        meta: { panelDeviceId: this.ports.panelDeviceId, aheadMs: record.clockAt - now },
      })
    }
  }

  private disarmed(now: number): void {
    for (const record of this.records.values()) {
      if (record.due !== null) this.logSkip(record.deviceId, record.due.why, 'disarmed')
      if (record.due !== null || record.owed) {
        this.records.set(record.deviceId, { ...record, due: null, owed: false })
      }
    }
    this.forgetFinished(now)
  }

  /** Keep only what a match evaluated late, or a command still running, needs. */
  private forgetFinished(now: number): void {
    for (const [id, record] of this.records) {
      const until = record.hold?.until ?? null
      const windowOver = record.hold === null || (until !== null && now - until > HOLD_KEEP_MS)
      if (record.watch === null && windowOver) this.records.delete(id)
    }
  }

  private isGoverned(deviceId: number, mode: AlarmArmMode): boolean {
    return (
      !this.ports.optedOut(mode).includes(deviceId) &&
      this.ports.covered(mode).some((d) => d.deviceId === deviceId)
    )
  }

  private inFlight(): number {
    const unanswered = [...this.records.values()].filter(
      (r) => r.watch !== null && !r.watch.answered && r.watch.error === null,
    )
    return this.dispatching.size + unanswered.length
  }

  /** Judge what is running, start what is due, and sleep until the next instant that matters. */
  private pump(now: number): void {
    if (this.stopped) return
    this.checkClock()
    const phase = this.ports.phase(now)
    let wake: number | null = null
    const wakeAt = (at: number): void => {
      wake = wake === null ? at : Math.min(wake, at)
    }
    for (const id of [...this.records.keys()]) {
      this.judge(id, now, phase.mode)
      const record = this.records.get(id)
      if (record === undefined) continue
      if (record.watch !== null) {
        wakeAt(this.poll(id, now))
        continue
      }
      if (phase.mode === null || phase.hold || this.dispatching.has(id)) continue
      const step = nextLockStep(record, now)
      if (step.kind === 'wait') {
        if (step.until !== null) wakeAt(step.until)
        continue
      }
      if (!this.isGoverned(id, phase.mode)) {
        if (record.due !== null) this.logSkip(id, step.why, 'not-secured-by-this-mode')
        this.records.set(id, { ...record, due: null, owed: false, clockAt: now })
        continue
      }
      // Over the bound: the pump runs again when a command answers.
      if (this.inFlight() < NC_LOCK_MAX_IN_FLIGHT) void this.dispatch(id, step.why)
    }
    this.save()
    this.sleep(wake, now)
  }

  private sleep(wake: number | null, now: number): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (wake === null) return
    this.timer = setTimeout(() => this.pump(Date.now()), Math.max(0, wake - now))
    this.timer.unref?.()
  }

  /**
   * Read the lock once more, then send, unless what was read says no. A read that failed, or found
   * a lock that does not answer, is tried again once, for an arm or an opening; then it says no.
   */
  private async dispatch(id: number, why: NcAlarmLockWhy): Promise<void> {
    this.dispatching.add(id)
    const read = await this.readInto(id)
    this.dispatching.delete(id)
    const now = Date.now()
    const record = this.records.get(id)
    const phase = this.ports.phase(now)
    // Read again after the wait: what the mode secures may have changed (the pump then says so).
    const governed = phase.mode !== null && this.isGoverned(id, phase.mode)
    const running = governed && !phase.hold && record?.watch === null
    const heard = read !== null && (read === 'not-a-lock' || read.silent !== true)
    const again = running && !heard ? rereadLock(record, now) : null
    if (again !== null && !this.stopped) {
      this.records.set(id, again)
      this.ports.logger.info('alarm lock not read — tried once more before its command', {
        tags: { deviceId: id },
        meta: { panelDeviceId: this.ports.panelDeviceId, why },
      })
    } else if (record !== undefined && !this.stopped) {
      if (read !== null) this.unconfirmed.delete(id)
      if (read === 'not-a-lock') this.records.delete(id)
      else if (this.unconfirmed.delete(id)) {
        this.records.delete(id)
        this.logSkip(id, why, 'unreadable-and-not-known-to-be-a-lock')
      } else if (running) {
        this.decide(record, why, read, now)
      }
    }
    this.pump(now)
  }

  private decide(
    record: NcAlarmLockRecord,
    why: NcAlarmLockWhy,
    read: NcAlarmLockSighting | null,
    now: number,
  ): void {
    const id = record.deviceId
    // The read found the door open: the command is owed until it closes.
    if (record.doorOpen) {
      this.records.set(id, skipLock(record, 'door-open', now))
      this.logSkip(id, why, 'door-open')
      return
    }
    if (read?.silent === true) {
      this.records.set(id, skipLock(record, 'not-answering', now))
      this.logSkip(id, why, 'not-answering')
      return
    }
    // Without this read, or when it cannot tell, the state kept here is an older copy: unknown. A
    // read that says `locked` counts whatever its stamp: a provider may put an older slice back.
    const said = read?.state ?? null
    const state = said === null || said === 'locked' ? said : record.state
    const step = nextLockStep({ ...record, state }, now)
    if (step.kind === 'skip') {
      this.records.set(id, skipLock(record, step.reason, now))
      this.logSkip(id, step.why, step.reason)
    } else if (step.kind === 'send') {
      this.send(record, step.why, now)
    }
  }

  private send(record: NcAlarmLockRecord, why: NcAlarmLockWhy, now: number): void {
    const id = record.deviceId
    this.records.set(id, startLock(record, why, now))
    this.nextPoll.set(id, now + NC_LOCK_POLL_MS)
    this.ports.logger.info('alarm lock command sent', {
      tags: { deviceId: id },
      meta: { panelDeviceId: this.ports.panelDeviceId, why, state: record.state ?? 'unknown' },
    })
    void this.ports.lock(id).then(
      () => this.answered(id, now, null),
      (err: unknown) => this.answered(id, now, String(err)),
    )
  }

  private answered(id: number, sentAt: number, error: string | null): void {
    if (error !== null) {
      this.ports.logger.warn('alarm lock command failed', {
        tags: { deviceId: id },
        meta: { panelDeviceId: this.ports.panelDeviceId, error },
      })
    }
    const record = this.records.get(id)
    const watch = record?.watch ?? null
    if (record !== undefined && watch !== null && watch.at === sentAt) {
      this.records.set(id, { ...record, watch: { ...watch, answered: error === null, error } })
    }
    this.pump(Date.now())
  }

  /** Start the next read of a running command when it is time; answers when to wake. */
  private poll(id: number, now: number): number {
    const at = this.nextPoll.get(id) ?? now
    if (now < at) return at
    this.nextPoll.set(id, now + NC_LOCK_POLL_MS)
    if (!this.polling.has(id)) {
      this.polling.add(id)
      void this.readInto(id).then(() => {
        this.polling.delete(id)
        this.pump(Date.now())
      })
    }
    return now + NC_LOCK_POLL_MS
  }

  private judge(id: number, now: number, mode: AlarmArmMode | null): void {
    const record = this.records.get(id)
    const watch = record?.watch ?? null
    if (record === undefined || watch === null) return
    const verdict = judgeLock(record, now)
    if (verdict === null) return
    const next = finishLock(record, verdict, now)
    this.ports.judged(id, verdict, now)
    this.nextPoll.delete(id)
    const meta = {
      panelDeviceId: this.ports.panelDeviceId,
      why: watch.why,
      state: record.state ?? 'unknown',
      moved: watch.moved,
      afterMs: now - watch.at,
    }
    if (verdict === 'locked') {
      this.records.set(id, next)
      this.ports.logger.info('alarm lock command: locked', { tags: { deviceId: id }, meta })
      return
    }
    if (verdict === 'not-known') {
      this.records.set(id, next)
      this.ports.logger.info(
        'alarm lock command: not known — it was locked before, and nothing shows that it moved',
        {
          tags: { deviceId: id },
          meta,
        },
      )
      return
    }
    const tell = mode !== null && this.isGoverned(id, mode) && !record.told
    this.records.set(id, { ...next, told: record.told || tell })
    this.ports.logger.warn('alarm lock command: the lock is NOT locked', {
      tags: { deviceId: id },
      meta: {
        ...meta,
        reason: verdict,
        told: tell ? 'now' : mode === null ? 'no — disarmed' : 'already, or not secured any more',
        ...(watch.error !== null ? { error: watch.error } : {}),
      },
    })
    if (tell) this.ports.announce({ deviceId: id, reason: verdict }, now)
  }

  /** Read one lock and apply it. A read that failed or hung changes nothing. */
  private async readInto(id: number): Promise<NcAlarmLockRead | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), READ_TIMEOUT_MS)
    })
    const read = await Promise.race([this.ports.read(id).catch(() => null), timeout])
    clearTimeout(timer)
    if (read !== null && read !== 'not-a-lock') {
      this.apply(id, read, Date.now(), read.silent === true)
    }
    return read
  }

  /** `silent`: only the last state of a lock that does not answer, which clears no failure (D1311). */
  private apply(id: number, change: NcAlarmLockChange, at: number, silent = false): void {
    this.checkClock()
    const before = this.records.get(id)
    if (before === undefined) return
    const { record, note } = observeLock(before, change, at)
    this.records.set(id, record)
    if (!silent && change.state === 'locked' && record.state === 'locked' && !isSettling(record)) {
      this.ports.readsLocked(id)
    }
    if (note === null) return
    this.ports.logger.info(
      note === 'door-opened-during-command'
        ? 'alarm lock command overtaken — the door opened; it is locked again once closed'
        : 'lock unlocked by a person while armed — not locked again before its door opens and closes, or its interval',
      { tags: { deviceId: id }, meta: { panelDeviceId: this.ports.panelDeviceId, note } },
    )
  }

  private logSkip(id: number, why: NcAlarmLockWhy, reason: string): void {
    this.ports.logger.info('alarm lock command not sent', {
      tags: { deviceId: id },
      meta: { panelDeviceId: this.ports.panelDeviceId, why, reason },
    })
  }

  private save(): void {
    const records = [...this.records.values()]
    const text = JSON.stringify(records)
    if (text === this.saved) return
    this.saved = text
    this.ports.persist(records)
  }
}
