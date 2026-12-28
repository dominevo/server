/** How an automation commands devices: who a step acts on, one cap call, and "on for a time". */
import { vocabCall } from '../../device/cap-vocabulary/action-index.js'
import { switchRunLimitOf } from '../../device/switch-run-limits.js'
import { EventCategory } from '../../enums/event-category.js'
import {
  ACTION_TARGET_INVALIDATION_EVENTS,
  type ActionTarget,
  ActionTargetResolver,
} from '../action-target.js'
import type { TimerHandle } from '../hold.js'
import { OnForHolds } from '../on-for.js'
import {
  resolveStepArgs,
  resolveStepArgsWithTemplates,
  runForDevices,
  type StepScope,
} from '../step-runner.js'
import { type AutomationHost, type AutomationLog, errorText } from './host.js'
import type { HubReads } from './hub-reads.js'
import type { RunLedger } from './run-ledger.js'

type Vars = Record<string, unknown>

/** A timer cannot be armed past 2^31-1 ms; a longer wait re-arms when it wakes. */
export const MAX_TIMER_MS = 2_000_000_000

/** Where each holdable cap says "on". */
const ON_FOR_FIELDS: Readonly<Record<string, string>> = { switch: 'on' }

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

  constructor(
    private readonly host: AutomationHost,
    private readonly reads: HubReads,
    ledger: Pick<RunLedger, 'persistHolds'>,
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
  }

  /** The registry events that can change who a domain target reaches. */
  watchRegistry(): ReadonlyArray<() => void> {
    return ACTION_TARGET_INVALIDATION_EVENTS.map((category) =>
      this.host.eventBus.subscribe({ category }, () => this.targets.invalidate()),
    )
  }

  /** A held device that reports "off" was switched by someone else: the hold ends. */
  watchHeldDevices(): () => void {
    return this.host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
      const deviceId: unknown = event.data['deviceId']
      if (typeof deviceId !== 'number') return
      const hold = this.holds.list().find((h) => h.deviceId === deviceId)
      if (hold === undefined) return
      void this.reads.field(deviceId, hold.cap, ON_FOR_FIELDS[hold.cap] ?? 'on').then((read) => {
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

  /** "On for N": on only if it is off, off again when the time is up. The hold outlives the run. */
  async holdOn(
    scope: StepScope,
    target: ActionTarget,
    actionId: string,
    ms: number,
    vars: Vars,
  ): Promise<void> {
    await this.onEachDevice(scope, target, actionId, vars, async (deviceId) => {
      const outcome = await this.holds.trigger(deviceId, actionId, ms)
      scope.setArgs({ onForMs: ms, outcome })
      const tags = { tags: { deviceId } }
      const off = `off in ${ms / 1000} s`
      switch (outcome) {
        case 'turned-on':
          this.log.info(`on-for: turned on, ${off}`, tags)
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
    })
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

  /** The devices this automation turned on and owes an off (on-for.ts). They outlive every run. */
  private buildHolds(ledger: Pick<RunLedger, 'persistHolds'>): OnForHolds<TimerHandle> {
    const { clock, api } = this.host
    return new OnForHolds<TimerHandle>({
      timers: {
        set: (fn, ms) => clock.setTimeout(fn, Math.min(ms, MAX_TIMER_MS)),
        clear: (handle) => clock.clearTimeout(handle),
        now: () => clock.now(),
      },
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
      // a hold never outlasts what the device may be kept on for: cut at arming, stored holds too
      limitSecondsOf: async (deviceId) => {
        const [row] = await api.deviceManager.listAll.query({
          deviceIds: [deviceId],
          projection: 'slim',
        })
        return row === undefined ? null : switchRunLimitOf(row.type, row.role).maxSeconds
      },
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
