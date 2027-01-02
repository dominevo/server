/** How an automation commands devices: who a step acts on, one cap call, and "on for a time". */
import { vocabCall } from '../../device/cap-vocabulary/action-index.js'
import { switchRunLimitOf } from '../../device/switch-run-limits.js'
import { EventCategory } from '../../enums/event-category.js'
import {
  ACTION_TARGET_INVALIDATION_EVENTS,
  type ActionTarget,
  ActionTargetResolver,
} from '../action-target.js'
import {
  AREA_UNREAD_LIMIT_MS,
  type AreaEnd,
  AreaPresence,
  type AreaReading,
  areaReadingOf,
  areasOfLeaf,
  type WatchedArea,
} from '../area-presence.js'
import type { TimerHandle } from '../hold.js'
import { SourceRest, sourceReadingOf, type WatchedSource } from '../source-ends.js'
import {
  ON_FOR_MAX_SECONDS,
  type OnForHold,
  OnForHolds,
  type OnForSpec,
  type OnForTimers,
  onForActionOfCap,
  onForSeconds,
  timedTurnOnCall,
} from '../on-for.js'
import {
  resolveStepArgs,
  resolveStepArgsWithTemplates,
  runForDevices,
  type StepScope,
} from '../step-runner.js'
import { type AutomationHost, type AutomationLog, errorText } from './host.js'
import type { HubReads } from './hub-reads.js'
import type { RecipeFacts } from './recipe-facts.js'
import type { RunLedger } from './run-ledger.js'

type Vars = Record<string, unknown>

/** What ends a hold: its time, the areas that started it being empty, or its sources being at rest. */
type HoldWait =
  | { readonly kind: 'time' }
  | { readonly kind: 'area'; readonly areas: readonly WatchedArea[] }
  | { readonly kind: 'source'; readonly sources: readonly WatchedSource[] }

const WAIT_WORDS = {
  area: 'the area is empty',
  source: 'the source is back at rest',
} as const

/** A timer cannot be armed past 2^31-1 ms; a longer wait re-arms when it wakes. */
export const MAX_TIMER_MS = 2_000_000_000

/** `ctx.api` is keyed by the router name: the cap `alarm-panel` is `alarmPanel` there. */
function capToRouterKey(cap: string): string {
  return cap.replace(/-([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase())
}

/** A property of a client node. A forked process's namespaces are proxies over a function, not plain objects. */
function memberOf(node: unknown, key: string): unknown {
  const holdsMembers = (typeof node === 'object' && node !== null) || typeof node === 'function'
  return holdsMembers ? Reflect.get(node, key) : undefined
}

export class DeviceCommands {
  private readonly log: AutomationLog
  private readonly targets: ActionTargetResolver
  readonly holds: OnForHolds<TimerHandle>
  /** The holds that end when their area is empty, not when a time is up. */
  private readonly areas: AreaPresence<TimerHandle>
  /** The holds that end when the reading that started them is back at rest. */
  private readonly sources: SourceRest<TimerHandle>

  constructor(
    private readonly host: AutomationHost,
    private readonly reads: HubReads,
    ledger: Pick<RunLedger, 'persistHolds'>,
    private readonly facts: Pick<
      RecipeFacts,
      'eventLeaves' | 'areaWaitMs' | 'longestOnForMs' | 'sourceWaitMs' | 'restSources'
    >,
  ) {
    this.log = host.logger
    const { deviceManager } = host.api
    this.targets = new ActionTargetResolver(
      {
        listAreas: () => deviceManager.listAreas.query(),
        listDeviceIdsByCaps: (capNames) =>
          deviceManager.listDeviceIdsByCaps.query({ capNames: [...capNames] }),
        listDevices: async (deviceIds) => {
          const rows = await deviceManager.listAll.query({
            deviceIds: [...deviceIds],
            projection: 'slim',
          })
          return rows.map((d) => ({
            id: d.id,
            type: d.type,
            location: d.location,
            areaId: d.areaId ?? null,
            disabled: d.disabled,
          }))
        },
      },
      host.logger,
    )
    this.holds = this.buildHolds(ledger)
    this.areas = this.buildAreas()
    this.sources = this.buildSources()
  }

  dispose(): void {
    this.areas.dispose()
    this.sources.dispose()
    this.holds.dispose()
  }

  /**
   * The holds a previous life of this automation left. While a step waits for an empty area they
   * wait for every area of the tree (the ledger does not say which one started them), from now;
   * while a step waits for its source they wait for every two-state source of the tree, read at
   * once. With no such step, or nothing left in the tree to wait on, nobody would end them: none
   * lasts longer than this recipe holds a device, because the stored deadline may be the far one
   * of a wait it no longer keeps.
   */
  restoreHolds(holds: readonly OnForHold[]): void {
    const { areaWaitMs, sourceWaitMs, restSources, longestOnForMs, eventLeaves } = this.facts
    const areas = eventLeaves.flatMap(({ leaf }) =>
      leaf.kind === 'detection' ? areasOfLeaf(leaf) : [],
    )
    const areaWait = areas.length === 0 ? null : areaWaitMs
    const sourceWait = restSources.length === 0 ? null : sourceWaitMs
    if (areaWait === null && sourceWait === null) {
      this.holds.restore(holds, longestOnForMs ?? AREA_UNREAD_LIMIT_MS)
      return
    }
    this.holds.restore(holds)
    for (const { deviceId } of this.holds.list()) {
      if (areaWait !== null) this.areas.watch(deviceId, areas, areaWait)
      if (sourceWait !== null) this.sources.watch(deviceId, restSources, sourceWait)
    }
    this.sources.lookNow()
  }

  /** The areas of the camera that started this run; none when something else did, or no area limits it. */
  private startedBy(vars: Vars): readonly WatchedArea[] {
    const site = this.facts.eventLeaves.find(({ path }) => path === vars['leaf'])
    const deviceId = vars['deviceId']
    return site?.leaf.kind === 'detection' && typeof deviceId === 'number'
      ? areasOfLeaf(site.leaf, [deviceId])
      : []
  }

  /** The registry events that can change who a domain target reaches. */
  watchRegistry(): ReadonlyArray<() => void> {
    return ACTION_TARGET_INVALIDATION_EVENTS.map((category) =>
      this.host.eventBus.subscribe({ category }, () => this.targets.invalidate()),
    )
  }

  /**
   * A held device that reports "off" was switched by someone else: the hold ends. A source a hold
   * waits on that reports anything is read now, not at the next turn.
   */
  watchHeldDevices(): () => void {
    return this.host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
      const deviceId: unknown = event.data['deviceId']
      if (typeof deviceId !== 'number') return
      if (this.sources.reads(deviceId)) this.sources.lookNow()
      const hold = this.holds.list().find((h) => h.deviceId === deviceId)
      if (hold === undefined) return
      const action = onForActionOfCap(hold.cap)
      if (action === null) return
      void this.reads.field(deviceId, hold.cap, action.fieldPath).then((read) => {
        if (read.ok && typeof read.value === 'boolean') {
          this.holds.observe(deviceId, hold.cap, read.value)
        }
      })
    })
  }

  /** Run one vocabulary action on everything the target resolves to NOW (D983). */
  async actuate(
    scope: StepScope,
    target: ActionTarget,
    actionId: string,
    args: Record<string, unknown>,
    vars: Vars,
  ): Promise<void> {
    // the action id becomes its cap method here, at dispatch, through the vocabulary index
    const call = vocabCall(actionId, args)
    await this.onEachDevice(scope, target, actionId, vars, async (deviceId) => {
      const templated = await resolveStepArgsWithTemplates(
        call.args,
        vars,
        this.warnMissingVar,
        this.renderTemplates,
      )
      if (templated.notes.length > 0) scope.setTemplateNotes(templated.notes)
      const { value } = templated
      const resolved: Record<string, unknown> =
        value !== null && typeof value === 'object' ? { ...value } : {}
      scope.setArgs(resolved)
      await this.callCap(deviceId, call.cap, call.method, resolved)
    })
  }

  /**
   * "Turn on" with a "Turn off" option (D1315). After a time: the hub's `timed-run` is asked, and
   * it keeps the deadline. When the area is empty, or when the source ends: held here, outside
   * the run. A device this automation still holds from before is taken through its own hold, so
   * two offs are never owed; one it holds until an area is empty or a source is at rest goes on
   * waiting for that, and the time is ignored.
   */
  async turnOnWithOff(
    scope: StepScope,
    target: ActionTarget,
    actionId: string,
    onFor: OnForSpec,
    vars: Vars,
  ): Promise<void> {
    if (onFor.whenAreaEmpty === true || onFor.whenSourceEnds === true) {
      return this.holdOn(scope, target, actionId, onFor, vars)
    }
    const seconds = onForSeconds(onFor, (name) => vars[name])
    await this.onEachDevice(scope, target, actionId, vars, async (deviceId) => {
      // a device switched off by hand is not held any more, though its watch may still be there
      const held = this.isHeld(deviceId)
      const waiting = held ? this.waitingOn(deviceId) : null
      if (waiting !== null) {
        this.log.info(
          `on-for: held until ${WAIT_WORDS[waiting]} — the time asked here is ignored`,
          { tags: { deviceId } },
        )
        scope.setArgs({ seconds, outcome: `held-for-${waiting}` })
        return
      }
      if (held) {
        await this.holdDevice(scope, deviceId, actionId, seconds * 1000, { kind: 'time' })
        return
      }
      const call = timedTurnOnCall(seconds)
      scope.setArgs(call.args)
      await this.callCap(deviceId, call.cap, call.method, call.args)
    })
  }

  private isHeld(deviceId: number): boolean {
    return this.holds.list().some((hold) => hold.deviceId === deviceId)
  }

  /** What the hold of a device waits on, when it is not a time. */
  private waitingOn(deviceId: number): 'area' | 'source' | null {
    if (this.areas.watching(deviceId)) return 'area'
    return this.sources.watching(deviceId) ? 'source' : null
  }

  /**
   * On only if it is off, and off again that long after the area that started it is empty, or the
   * source that started it is back at rest; started by something with no area, or with no
   * two-state source left, after the time alone. The hold outlives the run.
   */
  private async holdOn(
    scope: StepScope,
    target: ActionTarget,
    actionId: string,
    onFor: OnForSpec,
    vars: Vars,
  ): Promise<void> {
    const ms = onForSeconds(onFor, (name) => vars[name]) * 1000
    const wait: HoldWait =
      onFor.whenSourceEnds === true
        ? { kind: 'source', sources: this.facts.restSources }
        : { kind: 'area', areas: this.startedBy(vars) }
    await this.onEachDevice(scope, target, actionId, vars, (deviceId) =>
      this.holdDevice(scope, deviceId, actionId, ms, wait),
    )
  }

  /** Whether this wait has something to wait on for the device; a time never has. */
  private waitsOn(deviceId: number, wait: HoldWait): boolean {
    switch (wait.kind) {
      case 'time':
        return false
      case 'area':
        // started by something without an area while an area holds it: it goes on waiting for that one
        return wait.areas.length > 0 || this.areas.watching(deviceId)
      case 'source':
        return wait.sources.length > 0 || this.sources.watching(deviceId)
    }
  }

  private async holdDevice(
    scope: StepScope,
    deviceId: number,
    actionId: string,
    ms: number,
    wait: HoldWait,
  ): Promise<void> {
    const untilEnd = this.waitsOn(deviceId, wait)
    const outcome = await this.holds.trigger(
      deviceId,
      actionId,
      untilEnd ? await this.longestHoldMs(deviceId) : ms,
    )
    if (untilEnd && this.isHeld(deviceId)) {
      if (wait.kind === 'area') this.areas.watch(deviceId, wait.areas, ms)
      if (wait.kind === 'source') {
        this.sources.watch(deviceId, wait.sources, ms)
        this.sources.lookNow()
      }
    }
    scope.setArgs({
      onForMs: ms,
      outcome,
      ...(untilEnd && wait.kind === 'area' ? { whenAreaEmpty: true } : {}),
      ...(untilEnd && wait.kind === 'source' ? { whenSourceEnds: true } : {}),
    })
    const tags = { tags: { deviceId } }
    const off =
      untilEnd && wait.kind !== 'time'
        ? `off ${ms / 1000} s after ${WAIT_WORDS[wait.kind]}`
        : `off in ${ms / 1000} s`
    switch (outcome) {
      case 'turned-on':
        this.log.info(`on-for: turned on, ${off}`, tags)
        return
      case 'taken-over':
        this.log.info(`on-for: on for a time already, taken over: ${off}`, tags)
        return
      case 'extended':
        this.log.info(`on-for: the time restarts, ${off}`, tags)
        return
      case 'in-flight':
        this.log.info(
          `on-for: the device has not reported the on sent a moment ago — nothing sent again, the time restarts, ${off}`,
          tags,
        )
        return
      case 'already-on':
        this.log.info('on-for: already on — nothing sent, and it will not be turned off', tags)
        return
      case 'unknown':
        this.log.warn('on-for: the state could not be read — nothing sent', tags)
        throw new Error('the device state could not be read')
      case 'failed':
        throw new Error('the device could not be turned on')
      case 'not-holdable':
        throw new Error(`${actionId} cannot be held on for a time`)
    }
  }

  /** The most a device is held on for while its area is not empty: its own limit, at most a day. */
  private async longestHoldMs(deviceId: number): Promise<number> {
    const limit = await this.limitSecondsOf(deviceId).catch(() => null)
    return Math.min(ON_FOR_MAX_SECONDS, limit ?? ON_FOR_MAX_SECONDS) * 1000
  }

  private async limitSecondsOf(deviceId: number): Promise<number | null> {
    const [row] = await this.host.api.deviceManager.listAll.query({
      deviceIds: [deviceId],
      projection: 'slim',
    })
    return row === undefined ? null : switchRunLimitOf(row.type, row.role).maxSeconds
  }

  /** `{{vars.x}}` slots and `{ $var }` values. Substitution only, never evaluation. */
  substitute(value: unknown, vars: Vars): unknown {
    return resolveStepArgs(value, vars, this.warnMissingVar)
  }

  /** An empty target is logged by the resolver and traced as `empty`. */
  private async onEachDevice(
    scope: StepScope,
    target: ActionTarget,
    actionId: string,
    vars: Vars,
    act: (deviceId: number) => Promise<void>,
  ): Promise<void> {
    const resolved = await this.targets.resolve(target, actionId, vars, {
      actionId,
      owner: this.host.blockId ?? undefined,
    })
    const [first] = resolved.deviceIds
    if (first === undefined) {
      scope.markEmpty(resolved.emptyReason ?? 'the target matched no device')
      return
    }
    if (resolved.deviceIds.length === 1) {
      scope.setDeviceId(first)
      await act(first)
      return
    }
    await runForDevices(resolved.deviceIds, scope, act)
  }

  /** One device method call, through the cap's router. */
  private async callCap(
    deviceId: number,
    cap: string,
    method: string,
    args: Record<string, unknown>,
  ): Promise<void> {
    const procedure = memberOf(memberOf(this.host.api, capToRouterKey(cap)), method)
    const mutate = memberOf(procedure, 'mutate')
    if (typeof mutate !== 'function') throw new Error(`no such device method: ${cap}.${method}`)
    await mutate({ ...args, deviceId })
  }

  private readonly warnMissingVar = (name: string): void => {
    this.log.warn('template referenced a var that was never set', { var: name })
  }

  /** Device value templates (D1021) render on the hub through the ONE renderer. */
  private readonly renderTemplates = async (templates: readonly string[]) => {
    const { deviceManager } = this.host.api
    const out = await deviceManager.renderDeviceTemplates.query({ templates: [...templates] })
    return out.results
  }

  private timers(): OnForTimers<TimerHandle> {
    const { clock } = this.host
    return {
      set: (fn, ms) => clock.setTimeout(fn, Math.min(ms, MAX_TIMER_MS)),
      clear: (handle) => clock.clearTimeout(handle),
      now: () => clock.now(),
    }
  }

  /** Who is in the areas a hold waits for, from each camera's own count (area-presence.ts). */
  private buildAreas(): AreaPresence<TimerHandle> {
    return new AreaPresence<TimerHandle>({
      timers: this.timers(),
      read: (area) => this.readArea(area),
      held: (deviceId) => this.isHeld(deviceId),
      end: (deviceId, why) => this.endHold(deviceId, why, 'area'),
    })
  }

  /** Whether the readings a hold waits for still say what started it (source-ends.ts). */
  private buildSources(): SourceRest<TimerHandle> {
    return new SourceRest<TimerHandle>({
      timers: this.timers(),
      read: (source) => this.readSource(source),
      held: (deviceId) => this.isHeld(deviceId),
      end: (deviceId, why) => this.endHold(deviceId, why, 'source'),
    })
  }

  /** A source that is offline keeps its last value: what it does not report is not a source at rest. */
  private async readSource(source: WatchedSource): Promise<AreaReading> {
    const { deviceId, cap, fieldPath } = source
    const [read, online] = await Promise.all([
      this.reads.field(deviceId, cap, fieldPath),
      this.reads.field(deviceId, 'device-status', 'online'),
    ])
    if (!read.ok || (online.ok && online.value === false)) {
      this.log.debug('on-for: the source could not be read — not taken as at rest', {
        tags: { deviceId },
        offline: online.ok && online.value === false,
      })
      return { kind: 'unknown' }
    }
    return sourceReadingOf(source, read.value, this.host.clock.now())
  }

  private async readArea(area: WatchedArea): Promise<AreaReading> {
    const { deviceId } = area
    try {
      const { zoneAnalytics } = this.host.api
      const reading = areaReadingOf(
        area,
        await zoneAnalytics.getCurrentSnapshot.query({ deviceId }),
      )
      if (reading.kind !== 'empty') return reading
      // an offline camera keeps its last count: what it does not see is not an empty area
      const online = await this.reads.field(deviceId, 'device-status', 'online')
      return online.ok && online.value === false ? { kind: 'unknown' } : reading
    } catch (error: unknown) {
      this.log.debug('on-for: who is in the area could not be read — not taken as empty', {
        tags: { deviceId },
        error: errorText(error),
      })
      return { kind: 'unknown' }
    }
  }

  private endHold(deviceId: number, why: AreaEnd, what: 'area' | 'source'): void {
    const tags = { tags: { deviceId } }
    if (why === 'empty') this.log.info(`on-for: ${WAIT_WORDS[what]} — off`, tags)
    else {
      this.log.warn(
        `on-for: nothing has been known about the ${what} for too long — off, so it is not left on`,
        tags,
      )
    }
    this.holds.endNow(deviceId)
  }

  /** The devices this automation turned on and owes an off (on-for.ts). They outlive every run. */
  private buildHolds(ledger: Pick<RunLedger, 'persistHolds'>): OnForHolds<TimerHandle> {
    return new OnForHolds<TimerHandle>({
      timers: this.timers(),
      readOn: async (deviceId, action) => {
        const read = await this.reads.field(deviceId, action.cap, action.fieldPath)
        return read.ok && typeof read.value === 'boolean' ? read.value : null
      },
      send: async (deviceId, actionId) => {
        const call = vocabCall(actionId, {})
        await this.callCap(deviceId, call.cap, call.method, call.args)
        this.log.info(`on-for: sent ${actionId}`, { tags: { deviceId } })
      },
      persist: (holds) => ledger.persistHolds(holds),
      timedOff: {
        pending: async (deviceId) => {
          const status = await this.host.api.timedRun.getStatus.query({ deviceId })
          return typeof memberOf(status, 'activeUntil') === 'number'
        },
        release: async (deviceId) =>
          (await this.host.api.timedRun.releaseOff.mutate({ deviceId })).released,
      },
      // a hold never outlasts what the device may be kept on for: cut at arming, stored holds too
      limitSecondsOf: (deviceId) => this.limitSecondsOf(deviceId),
      onLimitUnknown: (deviceId) =>
        this.log.warn('on-for: the device limit could not be read — the hold is kept as asked', {
          tags: { deviceId },
        }),
      onClamped: (deviceId, askedMs, limitMs) =>
        this.log.warn(
          `on-for: ${askedMs / 1000} s is over what the device may be held on — cut to ${limitMs / 1000} s`,
          { tags: { deviceId } },
        ),
      onError: (deviceId, what, error) =>
        this.log.error(`on-for: ${what}`, { tags: { deviceId }, error: errorText(error) }),
      onDropped: (hold, reason) =>
        this.log.error(`on-for: ${reason} — the hold is given up, the device may still be on`, {
          tags: { deviceId: hold.deviceId },
        }),
    })
  }
}
