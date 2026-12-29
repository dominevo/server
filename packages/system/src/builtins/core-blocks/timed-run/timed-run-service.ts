/**
 * The `timed-run` provider of core-blocks (D993): switch a device on, and the
 * hub owes it an off after a chosen time.
 *
 * DURABLE. The deadline is a row per device, written BEFORE the device is
 * switched on, so a crash between the two can only cost a harmless extra off at
 * boot, never a device left running with nobody to stop it.
 *
 * ONE time-ordered timer (D983): only the earliest deadline is armed, and when
 * it fires the next one is armed. Not a timer per device.
 *
 * D49: the off is a one-shot. It is issued once, never gated on a read, and a
 * failed off is logged with the device tag and not retried in a loop; the row is
 * dropped either way so a boot does not re-issue it forever.
 *
 * A manual off (the switch observed off, the pump observed stopped) cancels the
 * pending deadline silently: the operator already did what the timer would do.
 * An explicit `cancel` (Stop) is the opposite: it switches the device off too.
 *
 * Two doors to the same deadline (D1315): `runFor` is a person's request and always runs;
 * `turnOnFor` is an automation's, and reads the device first, so what a person turned on is not
 * taken off them. An automation that holds the device until an area is empty takes a pending
 * deadline over with `releaseOff`: from then on the off is its own. Everything that reads or changes ONE device's run waits its turn
 * ({@link TimedRunService.inTurn}): two events at the same instant, or an event at the instant of
 * the deadline, are one after the other, never both deciding on the same reading.
 */
import {
  type IScopedLogger,
  type ITimedRunProvider,
  ON_FOR_SETTLE_MS,
  type TimedOffRelease,
  type TimedRunActuator,
  type TimedRunLimit,
  type TimedRunResult,
  type TimedRunStatus,
  type TimedTurnOnResult,
  timedRunLimitOf,
  timedRunMaxIn,
  timedRunQuickRun,
  timedRunSeconds,
} from '@dominevo/types'
import type { PowerSourceScheduler, PowerSourceTimer } from '../power-source-service.js'
import type { TimedRunRowBody } from '../record-kinds.js'

/** The stored deadlines, one per device. */
export interface TimedRunRows {
  readonly get: (deviceId: number) => Promise<TimedRunRowBody | null>
  readonly put: (deviceId: number, body: TimedRunRowBody) => Promise<void>
  readonly remove: (deviceId: number) => Promise<void>
  readonly all: () => Promise<
    readonly { readonly deviceId: number; readonly body: TimedRunRowBody }[]
  >
}

export interface TimedRunActuation {
  /** Throws when the device does not take the command. */
  readonly set: (deviceId: number, actuator: TimedRunActuator, on: boolean) => Promise<void>
  /** Is the device on NOW, as it last confirmed? `null` (or a throw) when that cannot be told. */
  readonly readOn: (deviceId: number, actuator: TimedRunActuator) => Promise<boolean | null>
}

/** The one-tap run duration an operator stored per device, in the type's unit. */
export interface TimedRunQuickRuns {
  readonly read: (deviceId: number) => Promise<number | null>
  readonly write: (deviceId: number, duration: number | null) => Promise<void>
}

/** Which thing a device is: its controls (type) and, among same-control devices, its role. */
export interface DeviceKind {
  readonly type: string
  readonly role: string | null
}

export interface TimedRunServiceDeps {
  readonly rows: TimedRunRows
  /**
   * The device's type and role, or null when it is gone or has nothing to run (no
   * switch, and not a pet fountain, D1097): together they decide the limit.
   */
  readonly deviceKindOf: (deviceId: number) => Promise<DeviceKind | null>
  /** Every device a timed run is offered on: boot publishes each one's status. */
  readonly timedRunDeviceIds: () => Promise<readonly number[]>
  readonly actuation: TimedRunActuation
  readonly quickRuns: TimedRunQuickRuns
  /** Mirror the slice into the device state; failures are logged by the service. */
  readonly publish: (deviceId: number, status: TimedRunStatus) => Promise<void>
  readonly scheduler: PowerSourceScheduler
  readonly now: () => number
  /** Off observations this soon after our own on command are stale echoes, not a manual off. */
  readonly settleMs: number
  readonly logger: IScopedLogger
}

export interface ObservedDeviceState {
  readonly deviceId: number
  readonly capName: string
  readonly slice: Readonly<Record<string, unknown>>
}

const SETTLE_MS_DEFAULT = 3_000
export const TIMED_RUN_SETTLE_MS: number = SETTLE_MS_DEFAULT

/** How long a request waits for the one before it on the same device: a command that never answers must not lock Stop. */
export const TIMED_RUN_TURN_WAIT_MS = 15_000

/** One request at work on a device. */
interface Turn {
  readonly done: Promise<void>
  /** The next request stopped waiting for this one: what it stored may be gone. */
  overtaken: boolean
}

export class TimedRunService implements ITimedRunProvider {
  /** Pending deadlines, mirrored from the rows. */
  private readonly pending = new Map<number, TimedRunRowBody>()
  /** Deadlines that passed and whose off has not been sent yet: still ours until it is. */
  private readonly due = new Map<number, TimedRunRowBody>()
  /** When our own on command last resolved, per device. */
  private readonly switchedOnAt = new Map<number, number>()
  /** Devices that reported "on" since our own on: an "off" they read as is not an echo. */
  private readonly reportedOn = new Set<number>()
  /** When our own off last resolved, until the device reports it. */
  private readonly switchedOffAt = new Map<number, number>()
  /** The last request of each device still at work. */
  private readonly turns = new Map<number, Turn>()
  /** Deadlines released while the stored ones were still being read back: not to be armed by it. */
  private readonly releasedEarly = new Set<number>()
  /** False until the stored deadlines were read back: before that a device is asked for its row. */
  private reconciled = false
  private timer: PowerSourceTimer | null = null
  private armedFor: number | null = null
  private inflight: Promise<void> = Promise.resolve()
  private stopped = false
  /** Devices whose status has been published: a switch grafted after boot is not in the boot sweep. */
  private readonly announced = new Set<number>()
  /** Devices the last read called not bound; cleared by `bindingsChanged`. */
  private readonly notBound = new Set<number>()

  constructor(private readonly deps: TimedRunServiceDeps) {}

  getStatus: ITimedRunProvider['getStatus'] = async ({ deviceId }) => this.statusOf(deviceId)

  getOptions: ITimedRunProvider['getOptions'] = async ({ deviceId }) => {
    const limit = await this.limitOf(deviceId)
    if (limit === null) throw new Error(`timed-run: device ${deviceId} has no timed run`)
    return {
      unit: limit.unit,
      maxDuration: timedRunMaxIn(limit),
      defaultDuration: limit.quickRunDefault,
    }
  }

  /**
   * The one-tap run of a device. Above the type's maximum it is REFUSED, like `runFor`. It
   * THROWS rather than returning a typed result: `setSettings` returns void on every
   * derived-form cap (day-night, image-settings), and the form's save path shows a thrown
   * message to the operator; a void return would let a refused value look saved.
   */
  setSettings: ITimedRunProvider['setSettings'] = async ({ deviceId, settings }) => {
    const limit = await this.limitOf(deviceId)
    if (limit === null) throw new Error(`timed-run: device ${deviceId} has no timed run`)
    const duration = settings.quickRunDuration
    if (duration === undefined) return
    if (duration !== null && duration > timedRunMaxIn(limit)) {
      this.deps.logger.warn('timed-run refused: the one-tap run is over the maximum', {
        tags: { deviceId },
      })
      throw new Error(
        `timed-run: a one-tap run of ${duration} ${limit.unit} is over the maximum of ${timedRunMaxIn(limit)} ${limit.unit}`,
      )
    }
    await this.deps.quickRuns.write(deviceId, duration)
    await this.publishStatus(deviceId)
  }

  private async limitOf(deviceId: number): Promise<TimedRunLimit | null> {
    const kind = await this.deps.deviceKindOf(deviceId)
    return kind === null ? null : timedRunLimitOf(kind.type, kind.role)
  }

  runFor: ITimedRunProvider['runFor'] = (input) =>
    this.inTurn(input.deviceId, () => this.startRun(input))

  private async startRun(
    input: Parameters<ITimedRunProvider['runFor']>[0],
  ): Promise<TimedRunResult> {
    const { deviceId } = input
    const limit = await this.limitOf(deviceId)
    if (limit === null) {
      this.deps.logger.warn('timed-run refused: device type has no timed run', {
        tags: { deviceId },
      })
      return { ok: false, reason: 'unsupported-device', maxSeconds: null }
    }
    const seconds = timedRunSeconds(input.duration, input.unit)
    if (seconds > limit.maxSeconds) {
      this.deps.logger.warn('timed-run refused: over the maximum', { tags: { deviceId } })
      return { ok: false, reason: 'over-max', maxSeconds: limit.maxSeconds }
    }
    const now = this.deps.now()
    const body: TimedRunRowBody = {
      activeUntil: now + seconds * 1000,
      requestedBy: null,
      requestedAt: now,
      actuator: limit.actuator,
    }
    // Persist first: a crash after this line costs one extra off at boot.
    await this.deps.rows.put(deviceId, body)
    try {
      await this.deps.actuation.set(deviceId, limit.actuator, true)
    } catch (error) {
      await this.dropRow(deviceId, 'after a failed on')
      this.pending.delete(deviceId)
      this.due.delete(deviceId)
      this.rearm()
      this.deps.logger.warn('timed-run: the device did not turn on', {
        tags: { deviceId },
        meta: { error: String(error) },
      })
      return { ok: false, reason: 'command-failed', maxSeconds: limit.maxSeconds }
    }
    this.noteSwitchedOn(deviceId)
    await this.hold(deviceId, body)
    return { ok: true, activeUntil: body.activeUntil }
  }

  /** On for a time, asked by an automation (D1315). See the cap for the rules. */
  turnOnFor: ITimedRunProvider['turnOnFor'] = ({ deviceId, seconds }) =>
    this.inTurn(deviceId, (turn) => this.takeTurnOn(deviceId, seconds, turn))

  private async takeTurnOn(
    deviceId: number,
    seconds: number,
    turn: Turn,
  ): Promise<TimedTurnOnResult> {
    const tags = { deviceId }
    const limit = await this.limitOf(deviceId)
    if (limit === null) {
      this.deps.logger.warn('timed-run refused: device type has no timed run', { tags })
      throw new Error(`device ${deviceId} cannot be turned on for a time`)
    }
    const held = Math.min(seconds, limit.maxSeconds)
    if (held < seconds) {
      this.deps.logger.warn('timed-run: the time is over the maximum of the device, cut to it', {
        tags,
        meta: { askedSeconds: seconds, maxSeconds: limit.maxSeconds },
      })
    }
    const stored = this.reconciled ? null : await this.deps.rows.get(deviceId)
    const on = await this.readOn(deviceId, limit.actuator)
    // read after the awaits: a deadline that fired meanwhile is in `due`, and still ours
    const ours = this.pending.get(deviceId) ?? this.due.get(deviceId) ?? stored
    const now = this.deps.now()
    const body: TimedRunRowBody = {
      activeUntil: now + held * 1000,
      requestedBy: null,
      requestedAt: now,
      actuator: limit.actuator,
    }
    if (ours !== null) {
      const back = on !== true && !(on === false && this.catchingUp(deviceId))
      // the deadline moves only with a command that arrived: a failed one keeps the old deadline
      if (back) await this.sendOn(deviceId, limit.actuator)
      await this.deps.rows.put(deviceId, body)
      await this.hold(deviceId, body)
      this.deps.logger.info(
        `timed-run: ${back ? 'turned on again' : 'already on for a time'}, the time restarts: off in ${held} s`,
        { tags },
      )
      return { outcome: back ? 'turned-on' : 'restarted', activeUntil: body.activeUntil }
    }
    if (on === null) {
      // "already on" is said only of a device KNOWN to be on
      this.deps.logger.warn(
        'timed-run: the state could not be read and no off is pending; turning it on for the time',
        { tags },
      )
    }
    if (on === true && !this.offNotYetReported(deviceId)) {
      this.deps.logger.info(
        'timed-run: already on with no off pending; nothing sent, and it will not be turned off',
        { tags },
      )
      return { outcome: 'already-on', activeUntil: null }
    }
    // Persist first: a crash after this line costs one extra off at boot.
    await this.deps.rows.put(deviceId, body)
    try {
      await this.sendOn(deviceId, limit.actuator)
    } catch (error) {
      if (!turn.overtaken) await this.dropRow(deviceId, 'after a failed on')
      throw error
    }
    // a Stop that stopped waiting for this command dropped the row; the device is on now
    if (turn.overtaken) await this.deps.rows.put(deviceId, body)
    await this.hold(deviceId, body)
    this.deps.logger.info(`timed-run: turned on, off in ${held} s`, { tags })
    return { outcome: 'turned-on', activeUntil: body.activeUntil }
  }

  private async readOn(deviceId: number, actuator: TimedRunActuator): Promise<boolean | null> {
    try {
      return await this.deps.actuation.readOn(deviceId, actuator)
    } catch (error) {
      this.deps.logger.debug('timed-run could not read the device', {
        tags: { deviceId },
        meta: { error: String(error) },
      })
      return null
    }
  }

  /** The on of an automation. Throws, logged, when the device did not take it. */
  private async sendOn(deviceId: number, actuator: TimedRunActuator): Promise<void> {
    try {
      await this.deps.actuation.set(deviceId, actuator, true)
    } catch (error) {
      this.deps.logger.warn('timed-run: the device did not turn on', {
        tags: { deviceId },
        meta: { error: String(error) },
      })
      throw new Error(`device ${deviceId} did not turn on: ${String(error)}`, { cause: error })
    }
    this.noteSwitchedOn(deviceId)
  }

  private noteSwitchedOn(deviceId: number): void {
    this.switchedOnAt.set(deviceId, this.deps.now())
    this.reportedOn.delete(deviceId)
    this.switchedOffAt.delete(deviceId)
  }

  private noteSwitchedOff(deviceId: number): void {
    this.switchedOffAt.set(deviceId, this.deps.now())
  }

  /** It reads "off" only because it has not reported the on we just sent. */
  private catchingUp(deviceId: number): boolean {
    const at = this.switchedOnAt.get(deviceId)
    return (
      at !== undefined && !this.reportedOn.has(deviceId) && this.deps.now() - at < ON_FOR_SETTLE_MS
    )
  }

  /** It reads "on" only because it has not reported the off we just sent. */
  private offNotYetReported(deviceId: number): boolean {
    const at = this.switchedOffAt.get(deviceId)
    return at !== undefined && this.deps.now() - at < ON_FOR_SETTLE_MS
  }

  /** `body` is the deadline of the device from now on. */
  private async hold(deviceId: number, body: TimedRunRowBody): Promise<void> {
    this.due.delete(deviceId)
    this.pending.set(deviceId, body)
    this.rearm()
    await this.publishStatus(deviceId)
  }

  /**
   * One request at a time per device, in the order they came. A request waits for the one before
   * it, but not for ever: a command that never answers would lock the Stop button.
   */
  private inTurn<T>(deviceId: number, job: (turn: Turn) => Promise<T>): Promise<T> {
    const before = this.turns.get(deviceId)
    let finish: () => void = () => undefined
    const turn: Turn = {
      done: new Promise<void>((resolve) => {
        finish = resolve
      }),
      overtaken: false,
    }
    this.turns.set(deviceId, turn)
    const run =
      before === undefined ? job(turn) : this.waitFor(deviceId, before).then(() => job(turn))
    return run.finally(() => {
      if (this.turns.get(deviceId) === turn) this.turns.delete(deviceId)
      finish()
    })
  }

  private waitFor(deviceId: number, before: Turn): Promise<void> {
    return new Promise<void>((resolve) => {
      const guard = this.deps.scheduler.schedule(TIMED_RUN_TURN_WAIT_MS, () => {
        before.overtaken = true
        this.deps.logger.warn('timed-run: the command before this one has not answered; going on', {
          tags: { deviceId },
        })
        resolve()
      })
      void before.done.then(() => {
        guard.cancel()
        resolve()
      })
    })
  }

  /**
   * Stop a run: the device this run switched on is switched OFF, once, and the
   * deadline is forgotten. Nothing armed means nothing to stop - no command is sent.
   * D49: the off is a one-shot; a failure is logged with the device tag, not retried,
   * and the row is dropped either way.
   */
  cancel: ITimedRunProvider['cancel'] = ({ deviceId }) =>
    this.inTurn(deviceId, () => this.stopRun(deviceId))

  /** The pending off is somebody else's from now on: forgotten, and nothing is sent (D1315). */
  releaseOff: ITimedRunProvider['releaseOff'] = ({ deviceId }) =>
    this.inTurn(deviceId, () => this.release(deviceId))

  private async release(deviceId: number): Promise<TimedOffRelease> {
    const early = !this.reconciled
    const stored = early ? await this.deps.rows.get(deviceId) : null
    const ours = this.pending.get(deviceId) ?? this.due.get(deviceId) ?? stored
    if (ours === null) return { released: false }
    // The row first, and a failure is the caller's: a row left behind is an off at the next start.
    await this.deps.rows.remove(deviceId)
    if (early) this.releasedEarly.add(deviceId)
    await this.forget(deviceId)
    this.deps.logger.info('timed-run: the pending off was taken over, it will not be sent', {
      tags: { deviceId },
    })
    return { released: true }
  }

  private async stopRun(deviceId: number): Promise<void> {
    const armed = this.pending.get(deviceId) ?? this.due.get(deviceId)
    if (armed === undefined) {
      await this.forget(deviceId)
      return
    }
    this.deps.logger.info('timed-run: stopped by request, switching the device off', {
      tags: { deviceId },
    })
    try {
      await this.deps.actuation.set(deviceId, armed.actuator, false)
      this.noteSwitchedOff(deviceId)
    } catch (error) {
      this.deps.logger.warn('timed-run: the stop did not reach the device; not retrying', {
        tags: { deviceId },
        meta: { error: String(error) },
      })
    }
    await this.forget(deviceId)
  }

  /** Feed one `DeviceStateChanged`: a manual off cancels the pending deadline. */
  async onDeviceState(state: ObservedDeviceState): Promise<void> {
    // The cancel comes first and never waits on a read: a failed announce must not
    // leave a deadline armed after a manual off (D49).
    await this.cancelOnManualOff(state)
    await this.announceLateSwitchGuarded(state)
  }

  private async cancelOnManualOff(state: ObservedDeviceState): Promise<void> {
    const { deviceId } = state
    const on = onIn(state)
    if (on === null) return
    if (on.value) this.reportedOn.add(deviceId)
    // it has caught up with our off: what it reads as from now on is its own
    else this.switchedOffAt.delete(deviceId)
    const ours = (): boolean => {
      const row = this.pending.get(deviceId) ?? this.due.get(deviceId)
      return row !== undefined && row.actuator === on.actuator
    }
    if (on.value || !ours()) return
    const seenAt = this.deps.now()
    await this.inTurn(deviceId, async () => {
      // an on of ours sent since (or just before) makes this report the echo of the state before it
      const at = this.switchedOnAt.get(deviceId)
      if (!ours() || (at !== undefined && seenAt - at < this.deps.settleMs)) return
      await this.forget(deviceId)
    })
  }

  /**
   * A device that gained its switch after the boot sweep (a composer graft, a late
   * driver, D1097) is offered a timed run with no restart: the first time its switch
   * speaks, its status is published once, so a surface has the one-tap run to show.
   */
  private async announceLateSwitchGuarded(state: ObservedDeviceState): Promise<void> {
    try {
      await this.announceLateSwitch(state)
    } catch (error) {
      this.deps.logger.warn('timed-run could not announce a device that gained a switch', {
        tags: { deviceId: state.deviceId },
        meta: { error: String(error) },
      })
    }
  }

  private async announceLateSwitch(state: ObservedDeviceState): Promise<void> {
    const { deviceId } = state
    if (state.capName !== 'switch' || this.announced.has(deviceId)) return
    // A device the last answer called "not bound" stays so until its bindings change.
    if (this.notBound.has(deviceId)) return
    if ((await this.limitOf(deviceId)) === null) {
      this.notBound.add(deviceId)
      this.announced.delete(deviceId)
      return
    }
    this.announced.add(deviceId)
    await this.publishStatus(deviceId)
  }

  /** `DeviceBindingsChanged`: the device may now (or no longer) have a switch; ask again. */
  bindingsChanged(deviceId: number): void {
    this.notBound.delete(deviceId)
    this.announced.delete(deviceId)
  }

  /** Boot: a passed deadline is switched off once, a future one is re-armed. */
  async reconcile(): Promise<void> {
    const rows = await this.deps.rows.all()
    const now = this.deps.now()
    this.reconciled = true
    for (const { deviceId, body } of rows) {
      // armed since the boot: newer than what was read
      if (this.pending.has(deviceId) || this.releasedEarly.has(deviceId)) continue
      if (body.activeUntil <= now) this.queueExpire(deviceId, body)
      else this.pending.set(deviceId, body)
    }
    this.releasedEarly.clear()
    this.rearm()
    // Every timed-run device, not only the armed ones: a slice published before quickRun
    // existed has none, and a surface hides the one-tap button until the status carries it.
    const ids = new Set([
      ...rows.map((row) => row.deviceId),
      ...(await this.deps.timedRunDeviceIds()),
    ])
    for (const deviceId of ids) {
      this.announced.add(deviceId)
      await this.publishStatus(deviceId)
    }
  }

  /** Resolves when every deadline that already fired has been carried out. */
  async settled(): Promise<void> {
    await this.inflight
  }

  stop(): void {
    this.stopped = true
    this.timer?.cancel()
    this.timer = null
    this.armedFor = null
  }

  private async forget(deviceId: number): Promise<void> {
    this.pending.delete(deviceId)
    this.due.delete(deviceId)
    this.switchedOnAt.delete(deviceId)
    this.reportedOn.delete(deviceId)
    await this.dropRow(deviceId, 'of a run that ended')
    this.rearm()
    await this.publishStatus(deviceId)
  }

  private async dropRow(deviceId: number, which: string): Promise<void> {
    await this.deps.rows.remove(deviceId).catch((error: unknown) =>
      this.deps.logger.warn(`timed-run could not drop the row ${which}`, {
        tags: { deviceId },
        meta: { error: String(error) },
      }),
    )
  }

  /** An off that is due, or stored and not read back yet, is owed like a pending one (D1315). */
  private async statusOf(deviceId: number): Promise<TimedRunStatus> {
    const stored = this.reconciled ? null : await this.deps.rows.get(deviceId)
    const limit = await this.limitOf(deviceId)
    // read after the awaits: a deadline that fired meanwhile is in `due`
    const row = this.pending.get(deviceId) ?? this.due.get(deviceId) ?? stored
    return {
      activeUntil: row?.activeUntil ?? null,
      requestedBy: row?.requestedBy ?? null,
      // A removed device or a type without a timed run still answers: no one-tap run to offer.
      quickRun:
        limit === null ? null : timedRunQuickRun(limit, await this.deps.quickRuns.read(deviceId)),
      lastFetchedAt: this.deps.now(),
    }
  }

  private async publishStatus(deviceId: number): Promise<void> {
    try {
      await this.deps.publish(deviceId, await this.statusOf(deviceId))
    } catch (error) {
      this.deps.logger.warn('timed-run could not publish its state', {
        tags: { deviceId },
        meta: { error: String(error) },
      })
    }
  }

  /** Arm the ONE timer for the earliest pending deadline. */
  private rearm(): void {
    if (this.stopped) return
    let next: number | null = null
    for (const row of this.pending.values()) {
      if (next === null || row.activeUntil < next) next = row.activeUntil
    }
    if (next === this.armedFor && (next === null || this.timer !== null)) return
    this.timer?.cancel()
    this.timer = null
    this.armedFor = next
    if (next === null) return
    const delay = Math.max(0, next - this.deps.now())
    this.timer = this.deps.scheduler.schedule(delay, () => this.onTimer())
  }

  private onTimer(): void {
    this.timer = null
    this.armedFor = null
    const now = this.deps.now()
    for (const [deviceId, body] of [...this.pending.entries()]) {
      if (body.activeUntil <= now) this.queueExpire(deviceId, body)
    }
    this.rearm()
  }

  /** The off waits its turn: a request already at work on the device may move the deadline first. */
  private queueExpire(deviceId: number, body: TimedRunRowBody): void {
    this.pending.delete(deviceId)
    this.due.set(deviceId, body)
    const off = this.inTurn(deviceId, () => this.expire(deviceId, body))
    this.inflight = Promise.all([this.inflight, off]).then(() => undefined)
  }

  /** The one-shot off. Logged on failure, never retried (D49). */
  private async expire(deviceId: number, body: TimedRunRowBody): Promise<void> {
    if (this.due.get(deviceId) !== body) return
    try {
      await this.deps.actuation.set(deviceId, body.actuator, false)
      this.noteSwitchedOff(deviceId)
    } catch (error) {
      this.deps.logger.warn('timed-run: the off did not reach the device; not retrying', {
        tags: { deviceId },
        meta: { error: String(error) },
      })
    }
    // a Stop, or a new run, that stopped waiting for this off owns the row now
    if (this.due.get(deviceId) !== body) return
    await this.forget(deviceId)
  }
}

/** What a device's state change says about being on, for the actuators a run drives. */
function onIn(
  state: ObservedDeviceState,
): { readonly actuator: TimedRunActuator; readonly value: boolean } | null {
  const [actuator, value]: readonly [TimedRunActuator, unknown] =
    state.capName === 'pet-fountain'
      ? ['pet-fountain', state.slice['pumpRunning']]
      : ['switch', state.capName === 'switch' ? state.slice['on'] : undefined]
  return typeof value === 'boolean' ? { actuator, value } : null
}
