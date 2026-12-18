/**
 * The `remote` cap (D963, D964): a button panel over a media-player device. It
 * keeps the per-device LAYOUT link (the template) in the device's settings
 * store and presses a ROLE. What a role does is decided by ONE resolver
 * (`media-roles.ts`, planning#1340): the operator's override (a cap method
 * called on a device — an infrared code and a smart-TV call are the same thing
 * here), else the native driver, else a method the player has, else absent.
 * `press` is the one path every key takes, `media-player.sendKey` included.
 *
 * Decisions that shape this file:
 *  - **What a button does is the action's business.** This service never
 *    knows what an infrared code is; it invokes a cap method on a device.
 *  - **`repeat` is the caller's** (volume ×5), never stored. It is N FULL
 *    sends, `REMOTE_REPEAT_GAP_MS` apart (the SmartIR / Home Assistant model: no
 *    protocol repeat frame, the caller re-sends). A failing send stops the row
 *    and reports the cause; it is never swallowed.
 *  - **Power truth** (`assumedStatus`): a `running-state` reading wins; else the
 *    linked plug — off is `off` (a reading), on is `standby` (assumed) until a
 *    power command is sent, then what the remote sent.
 *  - **State is read from the running-state cap if the device has one, else
 *    from a native media-player reading, else assumed.** An assumption moves
 *    only AFTER a send succeeded, is persisted per device and never recorded
 *    in history. A toggle power code is sent only when the current state
 *    differs from the requested one; a discrete pair is always sent. A mute on
 *    a device that does not report it is a momentary key: sent every time, and
 *    no mute state is kept or shown (only a native READING of it is a state).
 *  - **Sources are declared** (planning#460). `availableSources` is the
 *    operator's declared sources, never the custom buttons. A source runs its
 *    steps in order under the device's lock (no other press interleaves),
 *    `stepDelayMs` apart; a refusal is typed (`unknown-source`,
 *    `unbound-step`, `undeclared-channel`) and a failed step stops the
 *    sequence and names itself. The source last sent is NEVER a state: an
 *    infrared set cannot report its input and its own remote changes it
 *    unseen, so the status names a source only when a native source READS it
 *    (the picker then offers momentary choices, like a mute key).
 *  - **Precedence** (`sendMediaCommand`): a media-player command takes the
 *    remote when its role is OVERRIDDEN, else answers `not-routed` so the native
 *    cap runs. The dispatch redirect asks this for every caller.
 */
import { type HoldTimers, REMOTE_HOLD_DEFAULT_PERIOD_MS, RemoteHolds } from './remote-hold.js'
import {
  type MediaRoleResolver,
  type MediaRoleView,
  type OwnKeyAction,
  type OwnKeyReading,
  ownKeyAction,
  rolesOfCommand,
} from './media-roles.js'
import {
  type CapCall,
  deriveDefaultLayout,
  EMPTY_REMOTE_ASSUMED_STATE,
  findChannelSource,
  type IRemoteProvider,
  type IScopedLogger,
  type MediaPlayerAssumedField,
  type MediaPlayerStatus,
  type RemoteAssumedState,
  type MediaCommandMap,
  type RemoteBinding,
  type RemoteConfig,
  type RemoteIrSource,
  type RemoteMediaCommand,
  type RemoteSendResult,
  type RemoteSource,
  RemoteLayoutPayloadSchema,
  remoteSourceSteps,
  resolveRemoteSource,
  toTimings,
  type IrNativeFormat,
  type IrPayload,
} from '@dominevo/types'

/** The cap and method an infrared source's code goes out through. */
const IR_TRANSMITTER_CAP = 'ir-transmitter'
const IR_SEND_METHOD = 'send'

/** Per-device remote configuration (the layout link), kept in the device's settings store. */
export interface RemoteConfigStore {
  read(deviceId: number): Promise<RemoteConfig>
  write(deviceId: number, config: RemoteConfig): Promise<void>
}

/** What the remote last sent and so guesses, kept in the device's settings store. */
export interface RemoteAssumptionStore {
  read(deviceId: number): Promise<RemoteAssumedState | null>
  write(deviceId: number, state: RemoteAssumedState): Promise<void>
}

/**
 * The device's `media-player` runtime slice, written through the standard
 * runtime-state path. The slice is a PROJECTION of `assumedStatus` — the one
 * computation `getStatus` is also answered from — so there is no second cache.
 */
export interface RemoteSliceWriter {
  /** The devices that carry a remote configuration. */
  devices(): Promise<readonly number[]>
  /** Writes the slice; a no-op when it already says the same. */
  publish(deviceId: number, status: MediaPlayerStatus): Promise<void>
}

export interface RemoteServiceDeps {
  readonly store: RemoteConfigStore
  /** The one role resolver: override → native → own method → absent. */
  readonly roles: MediaRoleResolver
  /** Run one of the player's own methods, for a key it derives (`ownKeyAction`). */
  perform(deviceId: number, action: OwnKeyAction): Promise<void>
  /** The reported state a toggle key (play_pause, mute) needs. */
  reading(deviceId: number): Promise<OwnKeyReading | null>
  readonly assumptions: RemoteAssumptionStore
  readonly slice: RemoteSliceWriter
  /**
   * Whether a driver's native media-player cap reads the device — the SAME
   * predicate the dispatch redirect uses. Such a device never gets an assumed slice.
   */
  hasNative(deviceId: number): boolean
  /** The device of the linked plug, or null when none is linked. */
  plugDeviceOf(deviceId: number): Promise<number | null>
  /** Runs the action a role is bound to. Throws when the call fails. */
  invoke(call: CapCall): Promise<void>
  /** The native code formats the transmitter replays verbatim; empty when unknown or unreachable. */
  nativeFormats(transmitterId: number): Promise<readonly IrNativeFormat[]>
  templateExists(templateId: string): Promise<boolean>
  /** The stored payload of a `remote` template, or null when there is none. */
  layoutPayloadOf(templateId: string): Promise<unknown>
  isMediaPlayer(deviceId: number): Promise<boolean>
  /** The native media-player slice, or null when no running source answers. */
  reportedStatus(deviceId: number): Promise<MediaPlayerStatus | null>
  /** The `running-state` reading, or null when the device has none or it is unknown (D393). */
  runningState(deviceId: number): Promise<boolean | null>
  /** The linked `power-source` switch: true on, false off, null when none is linked or it is unknown (D393). */
  plugOn(deviceId: number): Promise<boolean | null>
  readonly logger: IScopedLogger
  readonly now?: () => number
  /** Waits between two sends of a repeat; a spec drives it. */
  readonly sleep?: (ms: number) => Promise<void>
  /** How long one press (or one whole source) may run under the device lock. */
  readonly lockTimeoutMs?: number
  /** Timers of the hold-to-repeat; a spec drives them. */
  readonly holdTimers?: HoldTimers
}

/** A sequence is at most 16 steps of 3 s; a press that outlasts this is hung. */
export const REMOTE_LOCK_TIMEOUT_MS = 60_000

/** The pause between two full sends of a repeat — never stored, never a setting. */
export const REMOTE_REPEAT_GAP_MS = 150

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

type PowerState = 'on' | 'off'

const POWER_OFF_STATES: ReadonlySet<MediaPlayerStatus['state']> = new Set(['off', 'standby'])

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export class RemoteService implements IRemoteProvider {
  private readonly holds: RemoteHolds

  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly lockTimeoutMs: number
  /** Remote devices seen so far, and the plug each one waits on: who an input event affects. */
  private readonly plugOf = new Map<number, number | null>()
  private readonly sliceRuns = new Map<number, Promise<void>>()
  private readonly slicePending = new Set<number>()
  /** The tail of each device's presses: a sequence is never interleaved with another press. */
  private readonly locks = new Map<number, Promise<void>>()

  /** The template each device was last warned about: the viewer polls `getLayout`, a broken template is said once. */
  private readonly warnedLayout = new Map<number, string>()

  constructor(private readonly deps: RemoteServiceDeps) {
    this.now = deps.now ?? Date.now
    this.sleep = deps.sleep ?? realSleep
    this.lockTimeoutMs = deps.lockTimeoutMs ?? REMOTE_LOCK_TIMEOUT_MS
    this.holds = new RemoteHolds({
      logger: deps.logger,
      onEnd: (deviceId) => {
        void this.refreshSlice(deviceId)
      },
      ...(deps.holdTimers === undefined ? {} : { timers: deps.holdTimers }),
    })
  }

  readonly holdStart: IRemoteProvider['holdStart'] = async ({ deviceId, role }) => {
    if (!RemoteHolds.repeatable(role)) {
      this.deps.logger.warn('remote: hold refused, the key does not repeat', {
        tags: { deviceId },
        meta: { role },
      })
      return {
        status: 'refused',
        reason: 'not-repeatable',
        detail: `${role} does not repeat`,
      }
    }
    const view = await this.deps.roles.view(deviceId)
    const resolved = view.resolve(role)
    if (resolved.resolution === 'absent') {
      this.deps.logger.warn('remote: hold refused, the role does nothing on this device', {
        tags: { deviceId },
        meta: { role },
      })
      return {
        status: 'refused',
        reason: 'unbound-role',
        detail: `${role} resolves to nothing`,
      }
    }
    const periodMs =
      resolved.resolution === 'override'
        ? (resolved.binding.holdPeriodMs ?? REMOTE_HOLD_DEFAULT_PERIOD_MS)
        : REMOTE_HOLD_DEFAULT_PERIOD_MS
    const started = this.holds.start({
      deviceId,
      role,
      periodMs,
      send: () =>
        this.withLock(deviceId, async () => this.pressVia(deviceId, role, 1, false, true)),
    })
    return { status: 'started', ...started, periodMs }
  }

  /** The device is gone: its hold ends and nothing is refreshed. */
  onDeviceRemoved(deviceId: number): void {
    this.holds.stopDevice(deviceId, 'device-removed')
  }

  /** Ends every hold; no timer outlives the provider. */
  shutdown(): void {
    this.holds.stopAll('shutdown')
  }

  readonly holdRenew: IRemoteProvider['holdRenew'] = async ({ holdId }) => ({
    active: this.holds.renew(holdId),
  })

  readonly holdStop: IRemoteProvider['holdStop'] = async ({ holdId }) => ({
    stopped: this.holds.stop(holdId),
  })

  readonly getConfig: IRemoteProvider['getConfig'] = async ({ deviceId }) =>
    this.deps.store.read(deviceId)

  readonly setConfig: IRemoteProvider['setConfig'] = async ({ deviceId, config }) => {
    if (!(await this.deps.isMediaPlayer(deviceId))) {
      return {
        status: 'refused',
        reason: 'not-a-media-player',
        detail: `device ${deviceId} is not a media player`,
      }
    }
    if (
      config.layoutTemplateId !== null &&
      !(await this.deps.templateExists(config.layoutTemplateId))
    ) {
      return {
        status: 'refused',
        reason: 'unknown-template',
        detail: `no template "${config.layoutTemplateId}"`,
      }
    }
    await this.deps.store.write(deviceId, config)
    return { status: 'saved' }
  }

  /**
   * The grid of a device's remote: the linked template; with none linked, the
   * DEFAULT layout the resolved roles give (planning#1340). Null when the
   * device is no media player, no role resolves, or the template is unreadable.
   */
  readonly getLayout: IRemoteProvider['getLayout'] = async ({ deviceId }) => {
    const { layoutTemplateId } = await this.deps.store.read(deviceId)
    if (layoutTemplateId === null) {
      this.warnedLayout.delete(deviceId)
      return this.derivedLayout(deviceId)
    }
    const parsed = RemoteLayoutPayloadSchema.safeParse(
      await this.deps.layoutPayloadOf(layoutTemplateId),
    )
    if (parsed.success) {
      this.warnedLayout.delete(deviceId)
      return parsed.data
    }
    if (this.warnedLayout.get(deviceId) === layoutTemplateId) return null
    this.warnedLayout.set(deviceId, layoutTemplateId)
    this.deps.logger.warn('remote: the linked layout template is missing or unreadable', {
      tags: { deviceId },
      meta: { templateId: layoutTemplateId },
    })
    return null
  }

  private async derivedLayout(deviceId: number): Promise<ReturnType<typeof deriveDefaultLayout>> {
    if (!(await this.deps.isMediaPlayer(deviceId))) return null
    const view = await this.deps.roles.view(deviceId)
    return deriveDefaultLayout(
      (role) => this.reachable(view, role),
      view.commands.customButtons.map((button) => ({
        role: `custom:${button.key}`,
        label: button.name,
      })),
    )
  }

  readonly sendCommand: IRemoteProvider['sendCommand'] = async ({ deviceId, role, repeat }) => {
    this.holds.stopDevice(deviceId, 'superseded')
    const result = await this.pressVia(deviceId, role, repeat, true)
    const resolved = (await this.deps.roles.view(deviceId)).resolve(role)
    this.logKey(
      deviceId,
      role,
      result,
      resolved.resolution === 'override' ? resolved.binding : undefined,
    )
    return result
  }

  /**
   * The one outcome line of a key press (D391): which role, what became of it,
   * and the transmitter it was bound to. A cause already logged where it
   * happened (a failed action, a press given up) keeps its own line.
   */
  private logKey(
    deviceId: number,
    role: string,
    result: RemoteSendResult,
    bound: RemoteBinding | undefined,
  ): void {
    const target =
      bound === undefined
        ? {}
        : { targetDeviceId: bound.action.deviceId, targetCap: bound.action.cap }
    if (result.status === 'sent') {
      this.deps.logger.info('remote: key sent', {
        tags: { deviceId },
        meta: { role, outcome: 'sent', sends: result.sends, ...target },
      })
      return
    }
    if (result.status === 'skipped') {
      this.deps.logger.info('remote: key skipped', {
        tags: { deviceId },
        meta: { role, outcome: result.reason, ...target },
      })
      return
    }
    this.deps.logger.warn('remote: key refused', {
      tags: { deviceId },
      meta: {
        role,
        outcome: result.reason,
        ...(result.detail === undefined ? {} : { detail: result.detail }),
        ...target,
      },
    })
  }

  readonly sendMediaCommand: IRemoteProvider['sendMediaCommand'] = async (input) => {
    const { deviceId, repeat } = input
    this.holds.stopDevice(deviceId, 'superseded')
    const view = await this.deps.roles.view(deviceId)
    if (input.command === 'selectSource') {
      return this.selectSource(deviceId, view, input.source)
    }
    if (input.command === 'playMedia') {
      return this.playMedia(deviceId, view, input.mediaType, input.mediaId)
    }
    const role = this.overriddenRole(view, input.command)
    if (role === null) return { status: 'not-routed' }
    if (input.command === 'setMute' && input.muted !== undefined) {
      return this.setMute(deviceId, role, input.muted)
    }
    return this.run(deviceId, role, repeat)
  }

  /** The command map changed: a hold on the old one ends and the slice follows the new sources. */
  async onCommandsChanged(deviceId: number): Promise<void> {
    this.holds.stopDevice(deviceId, 'config-changed')
    await this.refreshSlice(deviceId)
  }

  /**
   * Writes the device's `media-player` slice from `assumedStatus`, but only
   * when the remote is what answers for it: a media player, no native source
   * (`hasNative`), and a power state the remote knows. Overlapping calls for a
   * device coalesce: one run in flight, one more pending. A failed write is
   * logged, never thrown — the next input change or send is the retry (D3).
   */
  refreshSlice(deviceId: number): Promise<void> {
    const running = this.sliceRuns.get(deviceId)
    if (running !== undefined) {
      this.slicePending.add(deviceId)
      return running
    }
    const run = this.drainSlice(deviceId).finally(() => {
      this.sliceRuns.delete(deviceId)
    })
    this.sliceRuns.set(deviceId, run)
    return run
  }

  private async drainSlice(deviceId: number): Promise<void> {
    do {
      this.slicePending.delete(deviceId)
      await this.writeSlice(deviceId)
    } while (this.slicePending.has(deviceId))
  }

  private async writeSlice(deviceId: number): Promise<void> {
    try {
      if (this.deps.hasNative(deviceId)) return
      if (!(await this.deps.isMediaPlayer(deviceId))) return
      this.plugOf.set(deviceId, await this.deps.plugDeviceOf(deviceId))
      const status = await this.statusOf(deviceId, false)
      if (status === null) return
      await this.deps.slice.publish(deviceId, status)
    } catch (err: unknown) {
      this.deps.logger.warn('remote: the media-player slice could not be written', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
    }
  }

  /** Boot: every remote device. */
  async refreshSlices(): Promise<void> {
    for (const deviceId of await this.deps.slice.devices()) await this.refreshSlice(deviceId)
  }

  /**
   * A device's state changed: refresh the remote devices it feeds — the TV
   * itself (its running-state) and every TV whose linked plug it is. Any other
   * device costs no read.
   */
  async onInputChanged(deviceId: number): Promise<void> {
    const affected: number[] = []
    for (const [tv, plug] of this.plugOf) {
      if (tv === deviceId || plug === deviceId) affected.push(tv)
    }
    await Promise.all(affected.map((tv) => this.refreshSlice(tv)))
  }

  /**
   * What the remote ASSUMES (the last power it sent), or null when it knows
   * none. A mute and a source are never assumed: without a reading they have no
   * state. No plug, no running-state: that is `assumedStatus`.
   */
  readonly getAssumedStatus: IRemoteProvider['getAssumedStatus'] = async ({ deviceId }) => {
    const kept = await this.readAssumed(deviceId)
    if (kept.power === null) return null
    const { sources } = await this.deps.roles.view(deviceId).then((view) => view.commands)
    return this.buildStatus({
      state: kept.power.state,
      assumedFields: ['state'],
      muted: null,
      source: '',
      changedAt: kept.power.at,
      sources,
    })
  }

  /**
   * The device's state as the remote knows it, or null when it knows no power
   * state. Power truth, in order: a `running-state` reading; the linked plug
   * (off is `off`, a reading; on is `standby` until a power command was sent,
   * then what the remote sent); the remote's own assumption. Mute and source
   * come from the native reading only; the remote never assumes either.
   */
  async assumedStatus(deviceId: number): Promise<MediaPlayerStatus | null> {
    return this.statusOf(deviceId, true)
  }

  /** `forget`: whether a plug that is off drops the kept power guess (a read's side effect). */
  private async statusOf(deviceId: number, forget: boolean): Promise<MediaPlayerStatus | null> {
    const truth = await this.powerTruth(deviceId, forget)
    if (truth === null) return null
    const assumedFields: MediaPlayerAssumedField[] = truth.assumed ? ['state'] : []
    const state = truth.state
    const source = state === 'off' ? '' : await this.currentSource(deviceId)
    const { sources } = await this.deps.roles.view(deviceId).then((view) => view.commands)
    return this.buildStatus({
      state,
      assumedFields,
      muted: null,
      source,
      changedAt: truth.at,
      sources,
    })
  }

  private buildStatus(input: {
    readonly state: MediaPlayerStatus['state']
    readonly assumedFields: readonly MediaPlayerAssumedField[]
    readonly muted: boolean | null
    readonly source: string
    readonly changedAt: number
    readonly sources: readonly RemoteSource[]
  }): MediaPlayerStatus {
    return {
      state: input.state,
      stateSource: input.assumedFields.length > 0 ? 'assumed' : 'reported',
      assumedFields: [...input.assumedFields],
      volumeLevel: null,
      isMuted: input.muted,
      // The remote never reads mute back: a key is momentary even if a value is kept.
      muteReadback: false,
      source: input.source,
      availableSources: input.sources.map((source) => source.name),
      declaredSources: input.sources.map((source) =>
        source.kind === 'digits'
          ? { name: source.name, kind: source.kind, number: source.number }
          : { name: source.name, kind: source.kind },
      ),
      keys: [],
      currentMedia: null,
      position: null,
      duration: null,
      shuffle: null,
      repeat: null,
      positionUpdatedAt: null,
      contentId: null,
      idleReason: null,
      lastChangedAt: input.changedAt,
    }
  }

  /**
   * The role a media-player command is OVERRIDDEN by, or null: only an override
   * takes a command away from the native cap (every other resolution is the
   * native cap's own answer). A bare `power` override stands for `power_on` /
   * `power_off` when the style is a toggle.
   */
  private overriddenRole(view: MediaRoleView, command: RemoteMediaCommand): string | null {
    for (const role of rolesOfCommand(command)) {
      if (view.resolve(role).resolution === 'override') return role
      if (
        (role === 'power_on' || role === 'power_off') &&
        view.power() === 'toggle' &&
        view.resolve('power').resolution === 'override'
      ) {
        return role
      }
    }
    return null
  }

  private reachable(view: MediaRoleView, role: string): boolean {
    return view.reachable(role)
  }

  private async currentState(deviceId: number): Promise<PowerState | null> {
    const running = await this.deps.runningState(deviceId)
    if (running !== null) return running ? 'on' : 'off'
    const reported = await this.deps.reportedStatus(deviceId)
    if (reported !== null) return POWER_OFF_STATES.has(reported.state) ? 'off' : 'on'
    const truth = await this.powerTruth(deviceId)
    if (truth === null || truth.state === 'standby') return null
    return truth.state === 'off' ? 'off' : 'on'
  }

  /**
   * THE ordered power truth, read by the status and by the toggle guard alike:
   * a `running-state` reading; the linked plug (off is `off`, a reading, and
   * it forgets what the remote assumed, so the next plug-on starts from
   * standby; on contradicts an assumed `off`, which is dropped); then the
   * remote's own assumption; a plug on with nothing sent is `standby`.
   */
  private async powerTruth(
    deviceId: number,
    forget = true,
  ): Promise<{
    readonly state: MediaPlayerStatus['state']
    readonly assumed: boolean
    readonly at: number
  } | null> {
    const running = await this.deps.runningState(deviceId)
    if (running !== null) return { state: running ? 'on' : 'off', assumed: false, at: this.now() }
    const plug = await this.deps.plugOn(deviceId)
    const kept = await this.readAssumed(deviceId)
    if (plug === false) {
      if (forget && kept.power !== null) {
        await this.deps.assumptions.write(deviceId, { ...kept, power: null })
      }
      return { state: 'off', assumed: false, at: this.now() }
    }
    const keptPower = plug === true && kept.power?.state === 'off' ? null : kept.power
    if (keptPower !== null) return { state: keptPower.state, assumed: true, at: keptPower.at }
    if (plug === true) return { state: 'standby', assumed: true, at: this.now() }
    return null
  }

  /**
   * The input as a native source READS it, else '': a send is never a reading.
   * Without a native media-player the device's `getStatus` is answered by THIS
   * service, so asking it would re-enter `statusOf` without end: it is not asked.
   */
  private async currentSource(deviceId: number): Promise<string> {
    if (!this.deps.hasNative(deviceId)) return ''
    const reported = await this.deps.reportedStatus(deviceId)
    return reported !== null ? reported.source : ''
  }

  /** The mute as a native source READS it, else unknown: a send is never a reading. */
  private async currentMute(deviceId: number): Promise<boolean | null> {
    const reported = await this.deps.reportedStatus(deviceId)
    return reported !== null ? reported.isMuted : null
  }

  private async readAssumed(deviceId: number): Promise<RemoteAssumedState> {
    return (await this.deps.assumptions.read(deviceId)) ?? EMPTY_REMOTE_ASSUMED_STATE
  }

  /**
   * `setMute(muted)`: skipped when a native reading says the mute is already
   * that value; otherwise the mute code is sent ONCE. Nothing is assumed from
   * the send: without a reading the key is momentary and has no state.
   */
  private async setMute(deviceId: number, role: string, muted: boolean): Promise<RemoteSendResult> {
    if ((await this.currentMute(deviceId)) === muted) {
      this.deps.logger.info('remote: mute skipped, the device is already in that state', {
        tags: { deviceId },
        meta: { muted },
      })
      return { status: 'skipped', reason: 'already-in-state' }
    }
    return this.run(deviceId, role, 1)
  }

  /**
   * Runs `fn` after every earlier press of the device has finished. A press that
   * does not finish within `lockTimeoutMs` is given up: the caller is told
   * (`press-timeout`) and the lock is released, so one hung press never wedges
   * the presses behind it.
   */
  private withLock(
    deviceId: number,
    fn: (abandoned: AbortSignal) => Promise<RemoteSendResult>,
  ): Promise<RemoteSendResult> {
    return this.locked(deviceId, fn, (timeoutMs) => ({
      status: 'refused',
      reason: 'press-timeout',
      detail: `the press did not finish within ${timeoutMs} ms`,
    }))
  }

  private async locked<T>(
    deviceId: number,
    fn: (abandoned: AbortSignal) => Promise<T>,
    expired: (timeoutMs: number) => T,
  ): Promise<T> {
    const result = (this.locks.get(deviceId) ?? Promise.resolve()).then(() =>
      this.boundedPress(deviceId, fn, expired),
    )
    const tail = result.then(
      () => undefined,
      () => undefined,
    )
    this.locks.set(deviceId, tail)
    try {
      return await result
    } finally {
      if (this.locks.get(deviceId) === tail) this.locks.delete(deviceId)
    }
  }

  private async boundedPress<T>(
    deviceId: number,
    fn: (abandoned: AbortSignal) => Promise<T>,
    expired: (timeoutMs: number) => T,
  ): Promise<T> {
    const giveUp = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), this.lockTimeoutMs)
    })
    const started = fn(giveUp.signal)
    try {
      const outcome = await Promise.race([started, timedOut])
      if (outcome !== 'timeout') return outcome
      giveUp.abort()
      started.catch(() => undefined)
      this.deps.logger.warn('remote: a press never finished, it was given up', {
        tags: { deviceId },
        meta: { timeoutMs: this.lockTimeoutMs },
      })
      return expired(this.lockTimeoutMs)
    } finally {
      clearTimeout(timer)
    }
  }

  private run(deviceId: number, role: string, repeat: number): Promise<RemoteSendResult> {
    return this.pressVia(deviceId, role, repeat, true)
  }

  /**
   * `selectSource(name)`: the declared source a name (or its channel number)
   * points at. A device that declares none leaves the call to the native cap.
   */
  private async selectSource(
    deviceId: number,
    view: MediaRoleView,
    wanted: string | undefined,
  ): Promise<RemoteSendResult | { readonly status: 'not-routed' }> {
    const { sources } = view.commands
    if (sources.length === 0) return { status: 'not-routed' }
    const source = wanted === undefined ? null : resolveRemoteSource(sources, wanted)
    if (source === null) {
      this.deps.logger.warn('remote: no declared source answers to that name, nothing was sent', {
        tags: { deviceId },
        meta: { wanted: wanted ?? null },
      })
      return {
        status: 'refused',
        reason: 'unknown-source',
        detail: `no source "${wanted ?? ''}" is declared`,
      }
    }
    return this.runSource(deviceId, view, source)
  }

  /** `playMedia` of a channel: the `digits` source that declares the number, else a refusal. */
  private async playMedia(
    deviceId: number,
    view: MediaRoleView,
    mediaType: string | undefined,
    mediaId: string | undefined,
  ): Promise<RemoteSendResult | { readonly status: 'not-routed' }> {
    const { sources } = view.commands
    if (mediaType !== 'channel' || sources.length === 0) return { status: 'not-routed' }
    const source = mediaId === undefined ? null : findChannelSource(sources, mediaId)
    if (source === null) {
      this.deps.logger.warn('remote: no source declares that channel, nothing was sent', {
        tags: { deviceId },
        meta: { channel: mediaId ?? null },
      })
      return {
        status: 'refused',
        reason: 'undeclared-channel',
        detail: `channel ${mediaId ?? ''} is not declared`,
      }
    }
    return this.runSource(deviceId, view, source)
  }

  /**
   * Presses a source's steps in order, one lock for the whole sequence,
   * `stepDelayMs` apart. Every step must resolve BEFORE the first press, so a
   * half-resolved source sends nothing. A step that fails stops the sequence.
   * An `ir` source presses nothing: its own code goes out once (planning#464).
   */
  private async runSource(
    deviceId: number,
    view: MediaRoleView,
    source: RemoteSource,
  ): Promise<RemoteSendResult> {
    if (source.kind === 'ir') return this.runIrSource(deviceId, view.commands, source)
    const steps = remoteSourceSteps(source)
    const missing = steps.findIndex((role) => !this.reachable(view, role))
    if (missing >= 0) {
      const role = steps[missing] ?? ''
      this.deps.logger.warn('remote: a step of the source does not resolve, nothing was sent', {
        tags: { deviceId },
        meta: { source: source.name, step: missing + 1, role },
      })
      return {
        status: 'refused',
        reason: 'unbound-step',
        detail: `step ${missing + 1}/${steps.length} (${role}) does nothing on this device`,
        step: { index: missing + 1, role },
      }
    }
    return this.withLock(deviceId, async (abandoned) => {
      for (const [at, role] of steps.entries()) {
        if (at > 0) await this.sleep(view.commands.stepDelayMs)
        // The lock was given up while a step hung: this sequence must not keep pressing.
        if (abandoned.aborted) {
          this.deps.logger.warn('remote: the sequence was abandoned, no further step was sent', {
            tags: { deviceId },
            meta: { source: source.name, step: at + 1, role },
          })
          return {
            status: 'refused',
            reason: 'press-timeout',
            detail: `abandoned before step ${at + 1}/${steps.length} (${role})`,
            step: { index: at + 1, role },
          }
        }
        const result = await this.pressVia(deviceId, role, 1, false, true)
        if (result.status === 'refused') {
          this.deps.logger.warn('remote: a step of the source failed, the sequence stopped', {
            tags: { deviceId },
            meta: {
              source: source.name,
              step: at + 1,
              role,
              reason: result.reason,
            },
          })
          return {
            ...result,
            detail: `step ${at + 1}/${steps.length} (${role}): ${result.detail ?? result.reason}`,
            step: { index: at + 1, role },
          }
        }
      }
      await this.refreshSlice(deviceId)
      return { status: 'sent', sends: steps.length }
    })
  }

  /** One train through the source's own transmitter; the source is remembered only after it landed. */
  private async runIrSource(
    deviceId: number,
    commands: MediaCommandMap,
    source: RemoteIrSource,
  ): Promise<RemoteSendResult> {
    const transmitterId = source.transmitterId ?? commands.defaultTransmitterId
    if (transmitterId === null) {
      this.deps.logger.warn('remote: an infrared source has no emitter, nothing was sent', {
        tags: { deviceId },
        meta: { source: source.name },
      })
      return {
        status: 'refused',
        reason: 'no-transmitter',
        detail: `"${source.name}" names no emitter and the device has no default one`,
      }
    }
    return this.withLock(deviceId, async () => {
      const args = await this.irSendArgs(transmitterId, source.payload)
      try {
        await this.deps.invoke({
          deviceId: transmitterId,
          cap: IR_TRANSMITTER_CAP,
          method: IR_SEND_METHOD,
          args,
        })
      } catch (err: unknown) {
        this.deps.logger.warn('remote: the infrared source failed to send, nothing was assumed', {
          tags: { deviceId },
          meta: { source: source.name, transmitterId, error: errorText(err) },
        })
        return {
          status: 'refused',
          reason: 'action-failed',
          detail: errorText(err),
        }
      }
      await this.refreshSlice(deviceId)
      return { status: 'sent', sends: 1 }
    })
  }

  /** A native code goes verbatim to a transmitter that replays its format; anything else as a pulse train. */
  private async irSendArgs(
    transmitterId: number,
    payload: IrPayload,
  ): Promise<Record<string, unknown>> {
    if (payload.kind === 'native') {
      const formats = await this.deps.nativeFormats(transmitterId)
      if (formats.includes(payload.format)) {
        return { native: { format: payload.format, code: payload.code } }
      }
    }
    const { timings, settings } = toTimings(payload)
    return { timings, settings }
  }

  /**
   * THE press of a role, shared by `media-player.sendKey` (the dispatch
   * redirect, `pressKey`) and `remote.sendCommand` (`pressVia`): both PLAN
   * through the one resolver and so answer the same. An override runs its
   * binding; an own method is performed; a key the native driver lists is not
   * pressed here — the caller hands it to the driver. Planning takes no lock, so
   * a native key (and an absent one) never waits behind an infrared sequence,
   * and the driver call a locked press makes cannot wait on its own lock.
   */
  private async plan(deviceId: number, role: string): Promise<PressPlan> {
    const view = await this.deps.roles.view(deviceId)
    if (role === 'power' || role === 'power_on' || role === 'power_off') {
      return this.planPower(deviceId, view, role)
    }
    return this.planOne(view, role, null)
  }

  private planOne(view: MediaRoleView, role: string, wants: PowerState | null): PressPlan {
    const resolved = view.resolve(role)
    switch (resolved.resolution) {
      case 'absent':
        return { kind: 'absent' }
      case 'native':
        return { kind: 'native', role }
      case 'own-method':
        return { kind: 'own', role }
      case 'override':
        return { kind: 'binding', role, binding: resolved.binding, wants }
    }
  }

  /**
   * Power, decided once (`decidePowerStyle`): a discrete pair presses the role
   * asked; a toggle presses `power` and moves the assumed state, skipping a
   * request the device is already in. A bare `power` on a pair presses the one
   * the current state calls for.
   */
  private async planPower(
    deviceId: number,
    view: MediaRoleView,
    role: 'power' | 'power_on' | 'power_off',
  ): Promise<PressPlan> {
    const style = view.power()
    if (style === 'none') return { kind: 'absent' }
    if (role === 'power') {
      if (style === 'toggle') return this.planOne(view, 'power', null)
      const now = await this.currentState(deviceId)
      return this.planOne(
        view,
        now === 'on' ? 'power_off' : 'power_on',
        now === 'on' ? 'off' : 'on',
      )
    }
    const wants: PowerState = role === 'power_on' ? 'on' : 'off'
    if (style === 'discrete') return this.planOne(view, role, wants)
    if ((await this.currentState(deviceId)) === wants) {
      this.deps.logger.info('remote: power command skipped, the device is already in that state', {
        tags: { deviceId },
        meta: { role, state: wants },
      })
      return { kind: 'skipped' }
    }
    return this.planOne(view, 'power', wants)
  }

  /** Runs a plan that does something here (an override or an own method). */
  private execute(
    deviceId: number,
    plan: Extract<PressPlan, { kind: 'binding' | 'own' }>,
    repeat: number,
    refresh: boolean,
  ): Promise<RemoteSendResult> {
    return plan.kind === 'binding'
      ? this.runBinding(deviceId, plan.binding, plan.role, repeat, refresh, plan.wants)
      : this.pressOwn(deviceId, plan.role, repeat)
  }

  /**
   * `media-player.sendKey`'s entry (the dispatch redirect): a native or absent
   * key answers at once, outside any lock; anything else runs under the device
   * lock, like `remote.sendCommand`.
   */
  async pressKey(deviceId: number, role: string, repeat: number): Promise<KeyPress> {
    const plan = await this.plan(deviceId, role)
    if (plan.kind === 'native') return plan
    if (plan.kind === 'absent') return plan
    this.holds.stopDevice(deviceId, 'superseded')
    if (plan.kind === 'skipped') {
      return {
        kind: 'result',
        result: { status: 'skipped', reason: 'already-in-state' },
      }
    }
    return {
      kind: 'result',
      result: await this.withLock(deviceId, () => this.execute(deviceId, plan, repeat, true)),
    }
  }

  /**
   * `remote.sendCommand`'s press, and a source step's or a hold's (`inLock`: the
   * caller already holds the device lock). Same plan as `pressKey`; a native key
   * goes to the driver through `media-player.sendKey`, which answers `native`
   * again without a lock.
   */
  private async pressVia(
    deviceId: number,
    role: string,
    repeat: number,
    refresh: boolean,
    inLock = false,
  ): Promise<RemoteSendResult> {
    const plan = await this.plan(deviceId, role)
    switch (plan.kind) {
      case 'absent':
        return {
          status: 'refused',
          reason: 'unbound-role',
          detail: `${role} does nothing on this device`,
        }
      case 'skipped':
        return { status: 'skipped', reason: 'already-in-state' }
      case 'native':
        return this.pressNative(deviceId, plan.role, repeat)
      case 'binding':
      case 'own':
        return inLock
          ? this.execute(deviceId, plan, repeat, refresh)
          : this.withLock(deviceId, () => this.execute(deviceId, plan, repeat, refresh))
    }
  }

  private async pressNative(
    deviceId: number,
    role: string,
    repeat: number,
  ): Promise<RemoteSendResult> {
    try {
      await this.deps.invoke({
        deviceId,
        cap: 'media-player',
        method: 'sendKey',
        args: { key: role, repeat },
      })
    } catch (err: unknown) {
      this.deps.logger.warn('remote: the native key failed', {
        tags: { deviceId },
        meta: { role, error: errorText(err) },
      })
      return {
        status: 'refused',
        reason: 'action-failed',
        detail: errorText(err),
      }
    }
    return { status: 'sent', sends: 1 }
  }

  private async pressOwn(
    deviceId: number,
    role: string,
    repeat: number,
  ): Promise<RemoteSendResult> {
    try {
      const action = ownKeyAction(role, repeat, await this.deps.reading(deviceId))
      if (action === null) {
        return {
          status: 'refused',
          reason: 'unbound-role',
          detail: `${role} has no own method`,
        }
      }
      await this.deps.perform(deviceId, action)
      return { status: 'sent', sends: 1 }
    } catch (err: unknown) {
      this.deps.logger.warn("remote: the player's own method failed", {
        tags: { deviceId },
        meta: { role, error: errorText(err) },
      })
      return {
        status: 'refused',
        reason: 'action-failed',
        detail: errorText(err),
      }
    }
  }

  private async runBinding(
    deviceId: number,
    bound: RemoteBinding,
    role: string,
    repeat: number,
    refresh: boolean,
    wants: PowerState | null,
  ): Promise<RemoteSendResult> {
    const times = wants === null && role !== 'power' ? repeat : 1
    for (let sent = 0; sent < times; sent += 1) {
      if (sent > 0) await this.sleep(REMOTE_REPEAT_GAP_MS)
      try {
        await this.deps.invoke({
          deviceId: bound.action.deviceId,
          cap: bound.action.cap,
          method: bound.action.method,
          args: bound.action.args ?? {},
        })
      } catch (err: unknown) {
        this.deps.logger.warn('remote: the bound action failed, nothing further was sent', {
          tags: { deviceId },
          meta: { role, sent, error: errorText(err) },
        })
        return {
          status: 'refused',
          reason: 'action-failed',
          detail: errorText(err),
        }
      }
    }
    await this.moveAssumption(deviceId, role, wants)
    if (refresh) await this.refreshSlice(deviceId)
    return { status: 'sent', sends: times }
  }

  /**
   * The assumption moves only after a send landed. A bare `power` flips a KNOWN
   * state. A `mute` press moves nothing: the mute is never assumed.
   */
  private async moveAssumption(
    deviceId: number,
    role: string,
    wantsState: PowerState | null,
  ): Promise<void> {
    const kept = await this.readAssumed(deviceId)
    if (wantsState !== null) {
      await this.deps.assumptions.write(deviceId, {
        ...kept,
        power: { state: wantsState, at: this.now() },
      })
      return
    }
    if (role === 'power') {
      const before = await this.currentState(deviceId)
      if (before === null) return
      const next: PowerState = before === 'on' ? 'off' : 'on'
      await this.deps.assumptions.write(deviceId, {
        ...kept,
        power: { state: next, at: this.now() },
      })
      return
    }
  }
}

/** What `press` did: ran it, found it is the native driver's, or found nothing to run. */
export type KeyPress =
  | { readonly kind: 'result'; readonly result: RemoteSendResult }
  | { readonly kind: 'native'; readonly role: string }
  | { readonly kind: 'absent' }

/** What a role press will do, decided before any lock is taken. */
type PressPlan =
  | { readonly kind: 'absent' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'native'; readonly role: string }
  | { readonly kind: 'own'; readonly role: string }
  | {
      readonly kind: 'binding'
      readonly role: string
      readonly binding: RemoteBinding
      readonly wants: PowerState | null
    }
