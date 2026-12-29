/**
 * The `actions` surface: one place to list, run and stop the things an
 * operator can start — internal actions kept here, and actions an addon
 * DECLARED through the `action-source` cap.
 *
 * Decisions that shape this file:
 *  - **No catalog of its own (D3).** `list` asks the sources live, every time,
 *    and overlays the run status; nothing here remembers what a source offered.
 *  - **Every run is traced the same way**, through the shared step runner
 *    (`runSteps`), into the runs ledger under `action:<actionId>`. An addon
 *    action is one `steps.0`.
 *  - **What a start does while the action runs is its run mode** (planning#1313),
 *    decided by the automations' own `RunGate` — no second implementation: `restart`
 *    (the default) aborts the run in flight and starts the new one, `single` refuses
 *    (traced `skipped-overlap` and logged), `queued` waits its turn up to `max`,
 *    `parallel` runs up to `max` at once. A refused start is always on the record.
 *  - **Permissions follow the camera (D356).** A camera links the actions the
 *    operator picked; a non-admin may `get` / `run` an action only through a
 *    camera that links it. The router's scope gate proves the caller may see
 *    that camera (it reads the top-level `deviceId`); this service proves the
 *    camera links the action. An admin is trusted; so is an automation block, whose in-process call carries the
 *    mesh principal (admin). The router refuses a call with NO identity before this
 *    runs (cap-router-builder `injectCaller`), so `caller === undefined` only means
 *    a direct in-process call to the provider object.
 *  - Every refusal is a typed `ActionError` (`[not-linked] …`) and a log line.
 */
import { randomUUID } from 'node:crypto'
import {
  ACTION_QUEUED_WAIT_MAX_MS,
  ACTION_RUN_MAX_MS,
  type ActionEntry,
  ActionError,
  type ActionLinks,
  type ActionLinksSetInput,
  type ActionRunChanged,
  type ActionRunMode,
  type ActionRunResult,
  ActionTargetResolver,
  type ActionVariableValue,
  ALL_CAPABILITY_DEFINITIONS,
  type AutomationRunOutcome,
  type AutomationRunTrace,
  type AutomationRunVerdict,
  type AutomationStepTrace,
  actionWaitTotalMs,
  addonIdOfActionId,
  assertStepsOffered,
  type BoundCapsReader,
  buildActionSteps,
  type CapCall,
  type CapCaller,
  CORE_BLOCKS_ADDON_ID,
  capUnitResolver,
  chainWith,
  collectDeviceTemplates,
  type DeviceDirectory,
  findActionCycle,
  type HttpFetch,
  type IActionsProvider,
  IDLE_ACTION_STATUS,
  type IScopedLogger,
  isInternalActionId,
  NO_RUN_CHAIN,
  type NotifyBodyEnv,
  normalizeActionUnits,
  numericBindingIssues,
  QuantityUnitError,
  type RunChain,
  RunGate,
  type RunnableStep,
  refuseRunUnder,
  resolveActionRunMode,
  resolveActionVariables,
  ruleFireOfClaim,
  runSteps,
  StaleStampError,
  type TcpConnect,
  type TraceValue,
  type UnitResolver,
  type UnitWarning,
  VocabActionError,
} from '@dominevo/types'
import { readCurrentCommandOrigin } from '../../kernel/cap-call-scope.js'
import type { ActionsStore } from './actions-store.js'
import { type DeviceTemplateDoor, stepRenderer } from './device-template-door.js'
import { actionOwner, type RunsLedger, type RunsLedgerView } from './runs-ledger.js'
import {
  conditionDeps,
  type StepConditionDoor,
  stepConditionEvaluator,
} from './step-condition-door.js'
import { type ServiceSaveCheck, serviceLeavesOfAction } from './service-checks.js'

/** The ring an Action keeps. */
const ACTION_TRACE_KEEP = 20

/** The `action-source` providers, reached through `ctx.api`. */
export interface ActionSources {
  list(): Promise<ActionEntry[]>
  run(input: {
    readonly addonId: string
    readonly actionId: string
    readonly variables: Readonly<Record<string, ActionVariableValue>>
  }): Promise<void>
  stop(input: { readonly addonId: string; readonly actionId: string }): Promise<void>
}

export interface ActionsServiceDeps {
  readonly store: ActionsStore
  readonly ledger: RunsLedger
  readonly sources: ActionSources
  /** The device registry, for `domain` targets (resolved when a step runs). */
  readonly directory: DeviceDirectory
  /** Each named device's own binding map, for the save check (D12). */
  readonly boundCaps: BoundCapsReader
  invokeCap(call: CapCall): Promise<void>
  emit(event: ActionRunChanged): void
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly newRunId?: () => string
  /** What the caps say about quantity params; the generated registry by default. */
  readonly units?: UnitResolver
  /** The longest a run may last; `ACTION_RUN_MAX_MS` by default (a test injects a short one). */
  readonly maxRunMs?: number
  /** How long a stopped run is given to wind down before its call is answered anyway. */
  readonly stopGraceMs?: number
  /** How long a `restart` waits for the run it replaces to wind down before the new run starts anyway. */
  readonly restartSettleMs?: number
  /** How long a WAITED start sits in a `queued` action's queue; `ACTION_QUEUED_WAIT_MAX_MS` by default. */
  readonly queueWaitMaxMs?: number
  /** The device template renderer (D1021); absent where there is none, and a templated step then fails. */
  readonly templates?: DeviceTemplateDoor
  /** Reads a conditional step's `if` (#472). */
  readonly conditions?: StepConditionDoor
  /** Judges the service values its guards name; absent, nothing here may name one. */
  readonly checkServices?: ServiceSaveCheck
  /** What the steps beyond a device command reach out with; absent where there is none, and such a step then fails when it runs. */
  readonly effects?: ActionRunEffects
}

/** The network and notification effects of an Action's probe, http-request and notify steps. */
export interface ActionRunEffects {
  readonly fetch?: HttpFetch
  readonly connect?: TcpConnect
  readonly sendNotification?: NotifyBodyEnv['send']
}

/** After a timeout stops a run, the call is answered once the run ended or this long passed. */
const STOP_GRACE_MS = 10_000

/** A restart lets the run it replaces wind down (its device command finishes) for at most this long. */
const RESTART_SETTLE_MS = 5_000

/** A run in flight: the stop flag and whatever sleeps it can wake. */
class RunToken {
  aborted = false
  /** Set by the ceiling, so a stopped run is told apart from one the operator stopped. */
  timedOut = false
  /** Set when a newer run replaced this one (the `restart` mode), so it ends `superseded`, not `aborted`. */
  superseded = false
  private readonly wakers = new Set<() => void>()

  sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = (): void => {
        clearTimeout(timer)
        this.wakers.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      this.wakers.add(wake)
    })
  }

  private readonly children = new Set<RunToken>()

  /**
   * An Action this run started from an `action` step ends with it: stopping the parent, or its
   * time limit, stops the child. Returns the unlink to call once the child has ended.
   */
  link(child: RunToken): () => void {
    this.children.add(child)
    if (this.aborted) child.abort()
    return () => {
      this.children.delete(child)
    }
  }

  abort(): void {
    this.aborted = true
    for (const wake of [...this.wakers]) wake()
    for (const child of [...this.children]) child.abort()
  }
}

interface RunningRun {
  readonly runId: string
  readonly token: RunToken
  readonly startedAt: number
  readonly addonId: string | null
  /** Settles when the run has ended and left its slot. */
  readonly ended: Promise<void>
  readonly settle: () => void
}

/**
 * The runs of ONE action: the gate that admits them (the automations' `RunGate`,
 * built for the action's mode), the runs in flight, and the starts waiting their
 * turn. A waiting start is a function that is told whether it may go (`false` = the
 * action was stopped while it waited).
 */
interface ActionLane {
  readonly mode: ActionRunMode
  readonly gate: RunGate
  readonly runs: Map<string, RunningRun>
  readonly queue: Array<(go: boolean) => void>
  /**
   * The newest start admitted to run (`run` / `restart`); a `restart` waiting for the
   * run it replaces drops out when a newer start came, or `null` when the action was stopped.
   */
  latestStart: string | null
}

type ActionInput = Parameters<IActionsProvider['create']>[0]['action']
type RunInput = Parameters<IActionsProvider['run']>[0]
type GetInput = Parameters<IActionsProvider['get']>[0]

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function spanLabel(ms: number): string {
  return ms < 120_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`
}

export class ActionsService implements IActionsProvider {
  private readonly store: ActionsStore
  private readonly ledger: RunsLedger
  private readonly sources: ActionSources
  private readonly invokeCap: (call: CapCall) => Promise<void>
  private readonly emit: (event: ActionRunChanged) => void
  private readonly logger: IScopedLogger
  private readonly now: () => number
  private readonly newRunId: () => string
  private readonly units: UnitResolver
  private readonly targets: ActionTargetResolver
  private readonly templates: DeviceTemplateDoor | undefined
  private readonly conditions: StepConditionDoor | undefined
  private readonly checkServices: ServiceSaveCheck | undefined
  private readonly effects: ActionRunEffects | undefined
  private readonly lanes = new Map<string, ActionLane>()
  /** Last run START per action — the throttle's memory. */
  private readonly lastStartedAt = new Map<string, number>()
  private readonly maxRunMs: number
  private readonly boundCaps: BoundCapsReader
  private readonly stopGraceMs: number
  private readonly restartSettleMs: number
  private readonly queueWaitMaxMs: number

  constructor(deps: ActionsServiceDeps) {
    this.store = deps.store
    this.ledger = deps.ledger
    this.sources = deps.sources
    this.invokeCap = (call) => deps.invokeCap(call)
    this.emit = (event) => deps.emit(event)
    this.logger = deps.logger
    this.now = deps.now ?? Date.now
    this.newRunId = deps.newRunId ?? randomUUID
    this.maxRunMs = deps.maxRunMs ?? ACTION_RUN_MAX_MS
    this.stopGraceMs = deps.stopGraceMs ?? STOP_GRACE_MS
    this.restartSettleMs = deps.restartSettleMs ?? RESTART_SETTLE_MS
    this.queueWaitMaxMs = deps.queueWaitMaxMs ?? ACTION_QUEUED_WAIT_MAX_MS
    this.units = deps.units ?? capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
    this.boundCaps = deps.boundCaps
    this.targets = new ActionTargetResolver(deps.directory, deps.logger)
    this.templates = deps.templates
    this.conditions = deps.conditions
    this.checkServices = deps.checkServices
    this.effects = deps.effects
  }

  /** A device was added, removed, moved or re-bound: forget the cached domains. */
  invalidateTargets(): void {
    this.targets.invalidate()
  }

  // ── reads ──────────────────────────────────────────────────────────────

  /** The internal actions only (no sources asked): who owns a ledger row. */
  listInternal(): Promise<ActionEntry[]> {
    return this.store.list()
  }

  async list(): Promise<ActionEntry[]> {
    const { entries, unreadable } = await this.store.read()
    const addon = await this.listSourceEntries()
    return this.withStatus([...entries, ...unreadable, ...addon])
  }

  /**
   * The sources' entries, or none when they cannot be asked. A source that is
   * down must not hide the internal actions; the failure is on the record.
   */
  private async listSourceEntries(): Promise<ActionEntry[]> {
    try {
      return await this.sources.list()
    } catch (err: unknown) {
      this.logger.warn(
        'actions: the action sources could not be listed — showing internal ones only',
        {
          meta: { error: errorMessage(err) },
        },
      )
      return []
    }
  }

  private async withStatus(entries: readonly ActionEntry[]): Promise<ActionEntry[]> {
    const views = await this.ledger.getMany(entries.map((e) => actionOwner(e.id)))
    return entries.map((entry) => this.overlayStatus(entry, views.get(actionOwner(entry.id))))
  }

  private overlayStatus(entry: ActionEntry, view: RunsLedgerView | undefined): ActionEntry {
    const lane = this.lanes.get(entry.id)
    const running = lane !== undefined && lane.gate.activeRuns > 0
    const ran = view !== undefined && view.lastRunStartedAt !== null
    return {
      ...entry,
      status: {
        isRunning: running || entry.status.isRunning,
        lastRunAt: ran ? view.lastRunStartedAt : entry.status.lastRunAt,
        lastError: ran ? view.lastError : entry.status.lastError,
      },
    }
  }

  /** Why an id that names no usable action does not run: its stored steps, or there is none. */
  private async notRunnable(actionId: string): Promise<ActionError> {
    const reason = await this.store.unreadableReason(actionId)
    if (reason === null) return new ActionError('not-found', `no action "${actionId}"`)
    return new ActionError(
      'invalid-steps',
      `the stored steps cannot be read, open the action and save it again: ${reason}`,
    )
  }

  private async find(actionId: string): Promise<ActionEntry | null> {
    if (isInternalActionId(actionId)) return this.store.get(actionId)
    const entries = await this.sources.list()
    return entries.find((e) => e.id === actionId) ?? null
  }

  async get(input: GetInput): Promise<{ action: ActionEntry | null }> {
    await this.authorize(input.caller, input.actionId, input.deviceId, 'read')
    const entry = await this.find(input.actionId)
    if (entry === null) return { action: null }
    const [withStatus] = await this.withStatus([entry])
    return { action: withStatus ?? entry }
  }

  async getTraces(input: { actionId: string }): Promise<{ traces: AutomationRunTrace[] }> {
    const view = await this.ledger.get(actionOwner(input.actionId))
    return { traces: [...view.traces] }
  }

  // ── permissions ─────────────────────────────────────────────────────────

  /**
   * A non-admin reaches an action only through a camera that links it. The
   * scope gate has already proved the caller may see `deviceId`; here the
   * camera has to link the action. Refused with `not-linked`, and logged.
   */
  private async authorize(
    caller: CapCaller | undefined,
    actionId: string,
    deviceId: number | undefined,
    what: 'read' | 'run',
  ): Promise<void> {
    if (caller === undefined || caller.isAdmin) return
    const linked = deviceId === undefined ? [] : await this.store.linksOf(deviceId)
    if (deviceId !== undefined && linked.includes(actionId)) return
    const reason =
      deviceId === undefined
        ? 'no camera named — a non-admin reaches an action through a camera that links it'
        : `camera ${deviceId} does not link this action`
    this.logger.warn(`action ${what} refused — ${reason}`, {
      ...(deviceId === undefined ? {} : { tags: { deviceId } }),
      meta: { actionId, userId: caller.userId },
    })
    throw new ActionError('not-linked', reason)
  }

  /**
   * The devices a run's templates may read. An admin (or an in-process block)
   * reads any (`undefined`); a non-admin only the camera the scope gate proved
   * it may see — fail-closed, because the gate proves nothing about any other.
   */
  private readableDevices(input: RunInput): readonly number[] | undefined {
    if (input.caller === undefined || input.caller.isAdmin) return undefined
    return input.deviceId === undefined ? [] : [input.deviceId]
  }

  /** A non-admin run is refused up front when a template names a device outside `readable`. */
  private async checkTemplateScope(
    entry: ActionEntry,
    readable: readonly number[] | undefined,
    deviceId: number | undefined,
  ): Promise<void> {
    if (readable === undefined || entry.source !== 'internal' || this.templates === undefined)
      return
    const templates = collectDeviceTemplates(entry.steps ?? [])
    if (templates.length === 0) return
    const checks = await this.templates.check(templates, readable)
    const outside = checks.flatMap((c) => (c.ok ? c.aliases.filter((a) => !a.allowed) : []))
    if (outside.length === 0) return
    const names = [...new Set(outside.map((a) => a.alias))].join(', ')
    const reason = `a template names ${names}, which this caller was not proven to see`
    this.logger.warn(`action run refused — ${reason}`, {
      ...(deviceId === undefined ? {} : { tags: { deviceId } }),
      meta: { actionId: entry.id },
    })
    throw new ActionError('template-scope', reason)
  }

  // ── run / stop ──────────────────────────────────────────────────────────

  run(input: RunInput): Promise<ActionRunResult> {
    return this.runUnder(input, NO_RUN_CHAIN)
  }

  /**
   * One run, under the chain of Actions that started it (an `action` step runs
   * an Action from inside a run): an Action already in the chain, or a chain
   * past the depth bound, is refused — logged with the action id, never hung.
   */
  private async runUnder(
    input: RunInput,
    chain: RunChain,
    parent?: RunToken,
  ): Promise<ActionRunResult> {
    const refusal = refuseRunUnder(chain, input.actionId)
    if (refusal !== null) {
      this.logger.warn(`action run refused — ${refusal}`, {
        ...(input.deviceId === undefined ? {} : { tags: { deviceId: input.deviceId } }),
        meta: { actionId: input.actionId, chain: chain.ids },
      })
      throw new ActionError('cycle', refusal)
    }
    await this.authorize(input.caller, input.actionId, input.deviceId, 'run')
    const entry = await this.find(input.actionId)
    if (entry === null) throw await this.notRunnable(input.actionId)
    const resolved = resolveActionVariables(entry.variables, input.variables)
    if (!resolved.ok) throw new ActionError('invalid-variables', resolved.error)
    const readable = this.readableDevices(input)
    await this.checkTemplateScope(entry, readable, input.deviceId)

    const runId = this.newRunId()
    const startedAt = this.now()
    const trigger = this.triggerOf(input, resolved.values)

    // The run mode decides first (as the old overlap check did); the throttle only
    // spaces a start when NO run of the action is in flight, so a restart always
    // replaces and a `single` action in flight reports `skipped-overlap`.
    const known = this.lanes.get(entry.id)
    const busy = known !== undefined && (known.gate.activeRuns > 0 || known.gate.queuedTriggers > 0)
    const throttled = busy ? null : this.throttleOf(entry, startedAt)
    if (throttled !== null) {
      this.logger.info('action run throttled', {
        meta: {
          actionId: entry.id,
          runId,
          minDelaySec: entry.minDelaySec,
          sinceLastMs: throttled.sinceLastMs,
        },
      })
      await this.record(entry.id, {
        runId,
        startedAt,
        endedAt: startedAt,
        trigger: { ...trigger, outcome: 'pass', reason: throttled.message },
        conditions: [],
        steps: [],
        outcome: 'skipped-cooldown',
        repeat: 1,
        lastAt: startedAt,
      })
      return { runId, outcome: 'skipped-cooldown', message: throttled.message }
    }

    const lane = this.laneOf(entry)
    const admission = lane.gate.admit()
    const verdict: AutomationRunVerdict = {
      mode: lane.mode,
      decision: admission.decision,
      reason: admission.reason,
    }
    const meta = {
      actionId: entry.id,
      runId,
      ...(input.origin?.blockId === undefined ? {} : { blockId: input.origin.blockId }),
    }
    const waited = input.wait === true
    const launch = (at: AutomationRunVerdict, limitMs: number): Promise<ActionRunResult> =>
      this.launch(
        entry,
        resolved.values,
        runId,
        trigger,
        readable,
        chain,
        input,
        parent,
        lane,
        at,
        limitMs,
      )
    /** A start that never ran still has its line on the record. */
    const refuse = async (
      outcome: 'skipped-overlap' | 'aborted' | 'superseded',
      message: string,
    ): Promise<ActionRunResult> => {
      const endedAt = this.now()
      await this.record(entry.id, {
        runId,
        startedAt,
        endedAt,
        trigger: { ...trigger, outcome: 'pass' },
        conditions: [],
        verdict: { ...verdict, reason: message },
        steps: [],
        outcome,
        repeat: 1,
        lastAt: endedAt,
      })
      return { runId, outcome, message }
    }

    switch (admission.decision) {
      case 'drop': {
        this.logger.warn(`action run refused — ${admission.reason}`, { meta })
        return refuse('skipped-overlap', admission.reason)
      }
      case 'queued': {
        this.logger.info(`action run queued — ${admission.reason}`, { meta })
        const queuedAt = this.now()
        let waiter: (go: boolean) => void = () => undefined
        const turn = new Promise<boolean>((resolve) => {
          waiter = resolve
          lane.queue.push(resolve)
        })
        const afterTurn = async (): Promise<ActionRunResult> => {
          // A WAITED start is held by its caller's transport: it sits in the queue for a
          // bounded time, then is refused by name instead of outliving the call.
          let timer: ReturnType<typeof setTimeout> | undefined
          const gaveUp = waited
            ? new Promise<'gave-up'>((resolve) => {
                timer = setTimeout(() => resolve('gave-up'), this.queueWaitMaxMs)
              })
            : undefined
          const first = gaveUp === undefined ? await turn : await Promise.race([turn, gaveUp])
          clearTimeout(timer)
          let go = first !== 'gave-up' && first
          if (first === 'gave-up') {
            const at = lane.queue.indexOf(waiter)
            if (at >= 0) {
              lane.queue.splice(at, 1)
              lane.gate.cancelOneQueued()
              const reason = `queued: this start waited ${this.queueWaitMaxMs} ms for its turn and the caller cannot wait longer`
              this.logger.warn(`action run refused — ${reason}`, { meta })
              return refuse('skipped-overlap', reason)
            }
            go = await turn // the slot was handed over in the same instant
          }
          if (!go) {
            const reason = 'queued: the action was stopped while this start waited'
            this.logger.info(`action run dropped — ${reason}`, { meta })
            return refuse('aborted', reason)
          }
          const waitedMs = this.now() - queuedAt
          lane.latestStart = runId
          // the time spent in the queue counts against the run's ceiling, so a waited call ends inside the transport bound
          return launch(
            { ...verdict, reason: `queued, then ran after waiting ${waitedMs} ms` },
            waited ? Math.max(1, this.maxRunMs - waitedMs) : this.maxRunMs,
          )
        }
        if (waited) return afterTurn()
        void afterTurn()
        return { runId, outcome: 'started', message: admission.reason }
      }
      case 'restart': {
        this.logger.info(`action restarting — ${admission.reason}`, { meta })
        lane.latestStart = runId
        await this.supersede(entry.id, lane, runId)
        if (lane.latestStart !== runId) {
          // a newer start (or a stop) came while this one waited for the run it replaces
          this.releaseSlot(entry.id, lane)
          const reason =
            lane.latestStart === null
              ? 'restart: the action was stopped while this start waited for the run it replaces'
              : 'restart: a newer start replaced this one before it began'
          this.logger.info(`action run dropped — ${reason}`, { meta })
          return refuse(lane.latestStart === null ? 'aborted' : 'superseded', reason)
        }
        break
      }
      case 'run':
        lane.latestStart = runId
        break
    }
    const done = launch(verdict, this.maxRunMs)
    if (waited) return done
    void done
    return { runId, outcome: 'started' }
  }

  /**
   * `restart`: stop every run in flight (through the same path a stop takes, so an
   * addon script is told too), then let them wind down — bounded, and logged when
   * the bound passes — so the replaced run's device command finishes before the new
   * run's first step.
   */
  private async supersede(actionId: string, lane: ActionLane, newRunId: string): Promise<void> {
    const old = [...lane.runs.values()]
    if (old.length === 0) return
    for (const run of old) run.token.superseded = true
    await Promise.all(
      old.map((run) =>
        this.abortRun(actionId, run).catch((err: unknown) => {
          this.logger.warn('stopping the run a restart replaces failed', {
            meta: { actionId, runId: run.runId, replacedBy: newRunId, error: errorMessage(err) },
          })
        }),
      ),
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    const patience = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), this.restartSettleMs)
    })
    const settled = await Promise.race([Promise.all(old.map((run) => run.ended)), patience])
    clearTimeout(timer)
    if (settled === 'late') {
      this.logger.warn('action restart did not wait out the run it replaces — starting anyway', {
        meta: {
          actionId,
          runId: newRunId,
          replaced: old.map((run) => run.runId),
          waitedMs: this.restartSettleMs,
        },
      })
    }
  }

  /** The lane of an action, built for its CURRENT mode; a lane still busy keeps the mode it was admitted under. */
  private laneOf(entry: ActionEntry): ActionLane {
    const mode = resolveActionRunMode(entry)
    const existing = this.lanes.get(entry.id)
    if (existing !== undefined) {
      const idle = existing.gate.activeRuns === 0 && existing.gate.queuedTriggers === 0
      if (!idle || JSON.stringify(existing.mode) === JSON.stringify(mode)) return existing
    }
    const lane: ActionLane = {
      mode,
      gate: new RunGate(mode),
      runs: new Map(),
      queue: [],
      latestStart: null,
    }
    this.lanes.set(entry.id, lane)
    return lane
  }

  /** Start a run whose slot is held; the run is the returned promise (never rejects). */
  private launch(
    entry: ActionEntry,
    values: Readonly<Record<string, ActionVariableValue>>,
    runId: string,
    trigger: AutomationRunTrace['trigger'],
    readable: readonly number[] | undefined,
    chain: RunChain,
    input: RunInput,
    parent: RunToken | undefined,
    lane: ActionLane,
    verdict: AutomationRunVerdict,
    limitMs: number,
  ): Promise<ActionRunResult> {
    const startedAt = this.now()
    this.lastStartedAt.set(entry.id, startedAt)
    const token = new RunToken()
    const unlink = parent === undefined ? undefined : parent.link(token)
    let settle: () => void = () => undefined
    const ended = new Promise<void>((resolve) => {
      settle = resolve
    })
    lane.runs.set(runId, {
      runId,
      token,
      startedAt,
      addonId: addonIdOfActionId(entry.id),
      ended,
      settle,
    })
    this.emit({
      actionId: entry.id,
      runId,
      isRunning: true,
      lastRunAt: startedAt,
      lastError: null,
    })
    const done = this.execute(
      entry,
      values,
      runId,
      startedAt,
      trigger,
      token,
      readable,
      chainWith(chain, entry.id),
      input,
      lane,
      verdict,
      limitMs,
    )
    if (unlink !== undefined) void done.finally(unlink)
    return done
  }

  /** The run ended: free its slot, and start the next waiting start when the gate hands it one. */
  private retire(actionId: string, lane: ActionLane, runId: string): void {
    const run = lane.runs.get(runId)
    lane.runs.delete(runId)
    this.releaseSlot(actionId, lane)
    run?.settle()
  }

  /** A slot held by a start (a run, or a restart that never began) is given back. */
  private releaseSlot(actionId: string, lane: ActionLane): void {
    if (lane.gate.release()) lane.queue.shift()?.(true)
    const idle = lane.gate.activeRuns === 0 && lane.gate.queuedTriggers === 0
    if (idle && this.lanes.get(actionId) === lane) this.lanes.delete(actionId)
  }

  /**
   * The action's throttle (`minDelaySec`): null when this start is let through.
   * The stamp is memory — the authority at fire time (D49) — and a restart
   * forgets it, which only ever lets one extra run through.
   */
  private throttleOf(
    entry: ActionEntry,
    at: number,
  ): { readonly sinceLastMs: number; readonly message: string } | null {
    const windowMs = (entry.minDelaySec ?? 0) * 1000
    const last = this.lastStartedAt.get(entry.id)
    if (windowMs <= 0 || last === undefined || at - last >= windowMs) return null
    return {
      sinceLastMs: at - last,
      message: `throttled — the action may start at most every ${String(entry.minDelaySec)} s`,
    }
  }

  private triggerOf(
    input: RunInput,
    values: Readonly<Record<string, ActionVariableValue>>,
  ): AutomationRunTrace['trigger'] {
    const vars: Record<string, TraceValue> = {}
    for (const [name, value] of Object.entries(values)) vars[`var.${name}`] = value
    if (input.deviceId !== undefined) vars['deviceId'] = input.deviceId
    const blockId = input.origin?.blockId
    if (blockId !== undefined) vars['blockId'] = blockId
    return {
      kind: 'action',
      outcome: 'pass',
      reason:
        blockId !== undefined
          ? `started by automation ${blockId}`
          : `started by ${input.caller?.userId ?? 'the system'}`,
      vars,
    }
  }

  /** Never rejects: a run's failure is its outcome. */
  private async execute(
    entry: ActionEntry,
    values: Readonly<Record<string, ActionVariableValue>>,
    runId: string,
    startedAt: number,
    trigger: AutomationRunTrace['trigger'],
    token: RunToken,
    readable: readonly number[] | undefined,
    chain: RunChain,
    started: RunInput,
    lane: ActionLane,
    verdict: AutomationRunVerdict,
    limitMs: number,
  ): Promise<ActionRunResult> {
    let outcome: AutomationRunOutcome = 'failed'
    let steps: readonly AutomationStepTrace[] = []
    let message: string | undefined
    const deadline = this.armDeadline(entry.id, runId, token, lane, limitMs)
    try {
      const runnable = this.runnableFor(entry, values, token, runId, readable, chain, started)
      const running = runSteps(runnable, {
        pathPrefix: 'steps',
        isAborted: () => token.aborted,
        abortReason: 'the run was stopped',
        now: () => this.now(),
        onFailure: (failure) => {
          this.logger.warn('action step failed — stopping the sequence', {
            ...(failure.deviceId === undefined ? {} : { tags: { deviceId: failure.deviceId } }),
            meta: {
              actionId: entry.id,
              runId,
              step: failure.index,
              error: failure.message,
            },
          })
        },
        onContinuedFailure: (failure) => {
          this.logger.warn(
            'action step failed — continuing, the step is marked to be passed over',
            {
              ...(failure.deviceId === undefined ? {} : { tags: { deviceId: failure.deviceId } }),
              meta: {
                actionId: entry.id,
                runId,
                step: failure.index,
                error: failure.message,
              },
            },
          )
        },
        onGuardUnknown: (skipped) => {
          this.logger.warn('action step skipped — its condition could not be read', {
            ...(skipped.deviceId === undefined ? {} : { tags: { deviceId: skipped.deviceId } }),
            meta: { actionId: entry.id, runId, step: skipped.index, reason: skipped.reason },
          })
        },
      })
      const result = await Promise.race([running, deadline.expired])
      if (result !== 'expired') {
        steps = result.steps
        outcome = result.failed
          ? 'failed'
          : result.aborted
            ? token.superseded && !token.timedOut
              ? 'superseded'
              : 'aborted'
            : 'ran'
        message = result.steps.find((s) => s.outcome === 'error')?.message
        if (outcome === 'superseded') message = 'replaced by a newer run (restart mode)'
      }
      if (token.timedOut) {
        outcome = 'failed'
        message = this.timeoutMessage()
      }
    } catch (err: unknown) {
      message = errorMessage(err)
      this.logger.error('action run crashed', {
        meta: { actionId: entry.id, runId, error: message },
      })
    } finally {
      deadline.disarm()
    }
    const endedAt = this.now()
    const trace: AutomationRunTrace = {
      runId,
      startedAt,
      endedAt,
      trigger,
      conditions: [],
      verdict,
      steps: [...steps],
      outcome,
      ...(message !== undefined && !steps.some((s) => s.message === message)
        ? { error: message }
        : {}),
      repeat: 1,
      lastAt: endedAt,
    }
    await this.record(entry.id, trace, startedAt)
    this.retire(entry.id, lane, runId)
    this.emit({
      actionId: entry.id,
      runId,
      // a run that replaced this one (or a start waiting its turn) keeps the action running
      isRunning: lane.gate.activeRuns > 0,
      outcome,
      lastRunAt: startedAt,
      lastError: outcome === 'failed' ? (message ?? 'the run failed') : null,
    })
    return {
      runId,
      outcome: token.timedOut ? 'timed-out' : outcome,
      ...(message === undefined ? {} : { message }),
    }
  }

  private timeoutMessage(): string {
    return `the run reached the ${spanLabel(this.maxRunMs)} limit and was stopped`
  }

  /**
   * The run's ceiling. At `maxRunMs` the run is stopped through the same path
   * an operator's stop takes; a run that does not wind down within the grace
   * (an addon script that ignores the stop) is answered `expired` anyway, so a
   * waiting caller is never held past the limit.
   */
  private armDeadline(
    actionId: string,
    runId: string,
    token: RunToken,
    lane: ActionLane,
    limitMs: number,
  ): { readonly expired: Promise<'expired'>; disarm(): void } {
    let grace: ReturnType<typeof setTimeout> | null = null
    let expire: (value: 'expired') => void = () => undefined
    const expired = new Promise<'expired'>((resolve) => {
      expire = resolve
    })
    const limit = setTimeout(() => {
      token.timedOut = true
      this.logger.error('action run reached its time limit — stopping it', {
        meta: { actionId, runId, maxRunMs: this.maxRunMs },
      })
      const run = lane.runs.get(runId)
      const stopping = run === undefined ? Promise.resolve() : this.abortRun(actionId, run)
      void stopping.catch((err: unknown) => {
        this.logger.warn('stopping a timed-out action run failed', {
          meta: { actionId, runId, error: errorMessage(err) },
        })
      })
      grace = setTimeout(() => expire('expired'), this.stopGraceMs)
    }, limitMs)
    return {
      expired,
      disarm: () => {
        clearTimeout(limit)
        if (grace !== null) clearTimeout(grace)
      },
    }
  }

  private runnableFor(
    entry: ActionEntry,
    values: Readonly<Record<string, ActionVariableValue>>,
    token: RunToken,
    runId: string,
    readable: readonly number[] | undefined,
    chain: RunChain,
    started: RunInput,
  ): RunnableStep[] {
    if (entry.source === 'internal') {
      const ruleFire = ruleFireOfClaim(readCurrentCommandOrigin())
      return buildActionSteps(entry.steps ?? [], values, {
        invokeCap: (call) =>
          this.invokeCap({
            ...call,
            origin: {
              kind: 'action',
              actionId: entry.id,
              runId,
              ...(ruleFire !== undefined ? { ruleFire } : {}),
            },
          }),
        sleep: (ms) => token.sleep(ms),
        resolveTarget: (target, actionId, vars, origin) =>
          this.targets.resolve(target, actionId, vars, origin),
        owner: entry.id,
        renderTemplates: stepRenderer(this.templates, readable),
        ...conditionDeps(stepConditionEvaluator(this.conditions, readable)),
        onMissingVar: (name) =>
          this.logger.warn('action template referenced a variable that was never set', {
            meta: { actionId: entry.id, variable: name },
          }),
        now: this.now,
        isAborted: () => token.aborted,
        info: (message, meta) =>
          this.logger.info(message, { meta: { actionId: entry.id, runId, ...meta } }),
        runAction: async ({ actionId, variables }) => {
          // the Action it runs is reached as the caller that started this one: no wider
          const result = await this.runUnder(
            {
              caller: started.caller,
              actionId,
              variables,
              wait: true,
              ...(started.deviceId === undefined ? {} : { deviceId: started.deviceId }),
            },
            chain,
            token,
          )
          return { outcome: result.outcome, message: result.message }
        },
        ...(this.effects?.fetch === undefined ? {} : { fetch: this.effects.fetch }),
        ...(this.effects?.connect === undefined ? {} : { connect: this.effects.connect }),
        ...(this.effects?.sendNotification === undefined
          ? {}
          : { sendNotification: this.effects.sendNotification }),
      })
    }
    return [
      {
        meta: { kind: 'addon' },
        run: () =>
          this.sources.run({
            addonId: entry.addonId,
            actionId: entry.id,
            variables: values,
          }),
      },
    ]
  }

  /** A ledger write that fails is on the record; it never fails the run it describes. */
  private async record(
    actionId: string,
    trace: AutomationRunTrace,
    runStartedAt?: number,
  ): Promise<void> {
    try {
      await this.ledger.report(actionOwner(actionId), {
        trace,
        keepTraces: ACTION_TRACE_KEEP,
        ...(runStartedAt === undefined ? {} : { runStartedAt }),
      })
    } catch (err: unknown) {
      this.logger.warn('action run could not be written to the runs ledger', {
        meta: { actionId, runId: trace.runId, error: errorMessage(err) },
      })
    }
  }

  /** Stop one run: its token (which wakes a sleeping wait), and the addon script behind it. */
  private async abortRun(actionId: string, run: RunningRun): Promise<void> {
    run.token.abort()
    if (run.addonId !== null) {
      await this.sources.stop({ addonId: run.addonId, actionId })
    }
  }

  /** Stops every run in flight and drops every start still waiting its turn. */
  async stop(input: { actionId: string }): Promise<void> {
    const lane = this.lanes.get(input.actionId)
    if (lane === undefined || (lane.runs.size === 0 && lane.queue.length === 0)) {
      this.logger.info('action stop ignored — it is not running', {
        meta: { actionId: input.actionId },
      })
      return
    }
    lane.latestStart = null
    const dropped = lane.gate.cancelQueued()
    for (const resolve of lane.queue.splice(0)) resolve(false)
    if (dropped > 0) {
      this.logger.info('action stop dropped the starts waiting their turn', {
        meta: { actionId: input.actionId, dropped },
      })
    }
    await Promise.all([...lane.runs.values()].map((run) => this.abortRun(input.actionId, run)))
  }

  // ── authoring (internal actions only) ───────────────────────────────────

  async create(input: Parameters<IActionsProvider['create']>[0]): Promise<{
    action: ActionEntry
    warnings?: UnitWarning[]
  }> {
    this.requireNumericBindings(input.action.steps, input.action.variables, input.action.name)
    this.requireWithinCeiling(input.action.steps, input.action.name)
    await this.requireOffered(input.action.steps, input.action.name)
    await this.requireServices(input.action.steps, input.action.name)
    const { steps, warnings } = this.normalizeSteps(input.action.steps, input.action.name)
    const action = await this.store.create({ ...input.action, steps })
    this.logger.info('internal action created', {
      meta: { actionId: action.id, name: action.name },
    })
    return { action, ...(warnings.length > 0 ? { warnings } : {}) }
  }

  /** A guard on a service value that cannot be read is refused at save, not found out at a run. */
  private async requireServices(steps: ActionInput['steps'], name: string): Promise<void> {
    const problem = await this.checkServices?.(serviceLeavesOfAction(steps), {
      kind: 'action',
      name,
    })
    if (problem !== undefined && problem !== null) throw new ActionError('invalid-steps', problem)
  }

  async update(input: Parameters<IActionsProvider['update']>[0]): Promise<{
    action: ActionEntry
    warnings?: UnitWarning[]
  }> {
    await this.requireInternal(input.actionId)
    const patch = input.action
    const existing = await this.existingForUpdate(input.actionId, patch)
    // Only a save that WRITES steps is held to the ceiling; renaming an action stored over it must still work.
    if (patch.steps !== undefined || patch.variables !== undefined) {
      this.requireNumericBindings(
        patch.steps ?? existing.steps ?? [],
        patch.variables ?? existing.variables,
        patch.name ?? existing.name,
      )
    }
    if (patch.steps !== undefined)
      this.requireWithinCeiling(patch.steps, patch.name ?? existing.name)
    if (patch.steps !== undefined) {
      await this.requireOffered(patch.steps, patch.name ?? existing.name)
      await this.requireServices(patch.steps, patch.name ?? existing.name)
    }
    const { steps, warnings } = this.normalizeSteps(
      patch.steps ?? existing.steps ?? [],
      patch.name ?? existing.name,
    )
    await this.requireNoCycle(input.actionId, steps, patch.name ?? existing.name)
    const action = await this.store.update(input.actionId, {
      name: patch.name ?? existing.name,
      steps,
      ...((patch.variables ?? existing.variables) === undefined
        ? {}
        : { variables: patch.variables ?? existing.variables }),
      ...((patch.minDelaySec ?? existing.minDelaySec) === undefined
        ? {}
        : { minDelaySec: patch.minDelaySec ?? existing.minDelaySec }),
      // Omitted = keep; the mode is replaced, never cleared (absent reads as the default, `restart`)
      ...((patch.runMode ?? existing.runMode) === undefined
        ? {}
        : { runMode: patch.runMode ?? existing.runMode }),
      // Omitted = keep, [] = clear (D1054): an edit that does not mention tags must not wipe them.
      ...((patch.tags ?? existing.tags) === undefined ? {} : { tags: patch.tags ?? existing.tags }),
    })
    this.logger.info('internal action updated', {
      meta: { actionId: action.id },
    })
    return { action, ...(warnings.length > 0 ? { warnings } : {}) }
  }

  /**
   * The action an update patches. A stored row that no longer parses (steps
   * from an older shape) is not read: a save carrying a whole new body — name
   * and steps — overwrites it under the same id, which is how the operator
   * converts it from the editor. A partial patch of such a row is refused.
   */
  private async existingForUpdate(
    actionId: string,
    patch: Parameters<IActionsProvider['update']>[0]['action'],
  ): Promise<ActionEntry> {
    const existing = await this.store.get(actionId)
    if (existing !== null) return existing
    if (!(await this.store.exists(actionId)))
      throw new ActionError('not-found', `no action "${actionId}"`)
    if (patch.name === undefined || patch.steps === undefined)
      throw new ActionError(
        'invalid-steps',
        `"${actionId}" is stored in a shape this version no longer reads — save it with a name and its steps`,
      )
    this.logger.info('internal action rewritten over a stored body that no longer parses', {
      meta: { actionId },
    })
    return {
      id: actionId,
      name: patch.name,
      addonId: CORE_BLOCKS_ADDON_ID,
      source: 'internal',
      readOnly: false,
      steps: patch.steps,
      status: IDLE_ACTION_STATUS,
    }
  }

  /** A step naming a device whose own bindings lack its action's cap is refused at save (D12). */
  private async requireOffered(steps: ActionInput['steps'], actionName: string): Promise<void> {
    try {
      await assertStepsOffered(steps, this.boundCaps)
    } catch (err: unknown) {
      if (err instanceof VocabActionError) {
        this.logger.warn(
          err.reason === 'device-missing'
            ? 'action save refused — a step names a device that no longer exists'
            : 'action save refused — a device does not offer the action',
          {
            ...(err.deviceId === undefined ? {} : { tags: { deviceId: err.deviceId } }),
            meta: {
              action: actionName,
              actionId: err.actionId,
              reason: err.reason,
              ...(err.stepIndex === undefined ? {} : { stepIndex: err.stepIndex }),
            },
          },
        )
        throw new ActionError(
          'invalid-steps',
          err.stepIndex === undefined ? err.message : `steps.${err.stepIndex}: ${err.message}`,
        )
      }
      throw err
    }
  }

  /** An Action that would run itself, directly or through others, is refused at save and names the cycle. */
  private async requireNoCycle(
    actionId: string,
    steps: ActionInput['steps'],
    actionName: string,
  ): Promise<void> {
    const cycle = await findActionCycle(actionId, steps, async (id) =>
      isInternalActionId(id) ? (await this.store.get(id))?.steps : undefined,
    )
    if (cycle === null) return
    const message = `action cycle: ${cycle.join(' -> ')}`
    this.logger.warn('action save refused — it would run itself', {
      meta: { action: actionName, actionId, cycle },
    })
    throw new ActionError('cycle', message)
  }

  /** A number bound to a variable must name a number variable the action declares. */
  private requireNumericBindings(
    steps: ActionInput['steps'],
    variables: ActionInput['variables'],
    actionName: string,
  ): void {
    const issues = numericBindingIssues(steps, variables)
    if (issues.length === 0) return
    this.logger.warn('action save refused — a bound number names no number variable', {
      meta: { action: actionName, issues },
    })
    throw new ActionError('invalid-steps', issues.join('; '))
  }

  /** An action whose waits alone exceed the run ceiling could never finish: refuse the save. */
  private requireWithinCeiling(steps: ActionInput['steps'], actionName: string): void {
    const total = actionWaitTotalMs(steps)
    if (total <= this.maxRunMs) return
    const message = `the wait steps add up to ${spanLabel(total)}; an action may run at most ${spanLabel(this.maxRunMs)}`
    this.logger.warn('action save refused — it could never finish within the run limit', {
      meta: {
        action: actionName,
        waitTotalMs: total,
        maxRunMs: this.maxRunMs,
      },
    })
    throw new ActionError('invalid-steps', message)
  }

  /**
   * D972: a quantity arg sent as `{ value, unit }` is converted to the unit the
   * method declares; a unit that cannot be that quantity refuses the save; a
   * bare number is accepted as the declared unit and answered as a warning.
   */
  private normalizeSteps(
    steps: ActionInput['steps'],
    actionName: string,
  ): { steps: ActionInput['steps']; warnings: UnitWarning[] } {
    try {
      const normalized = normalizeActionUnits(steps, this.units)
      for (const warning of normalized.warnings) {
        this.logger.warn('bare number on a quantity arg taken as its declared unit', {
          ...(warning.deviceId === undefined ? {} : { tags: { deviceId: warning.deviceId } }),
          meta: {
            action: actionName,
            path: warning.path,
            field: warning.field,
            value: warning.value,
            assumedUnit: warning.assumedUnit,
          },
        })
      }
      return { steps: normalized.value, warnings: [...normalized.warnings] }
    } catch (err: unknown) {
      if (err instanceof QuantityUnitError) {
        this.logger.warn('action save refused — a unit does not fit its quantity', {
          meta: { action: actionName, error: err.message },
        })
        throw new ActionError('invalid-steps', err.message)
      }
      throw err
    }
  }

  async delete(input: { actionId: string }): Promise<void> {
    await this.requireInternal(input.actionId)
    const removed = await this.store.delete(input.actionId)
    if (!removed) throw new ActionError('not-found', `no action "${input.actionId}"`)
    await this.ledger.delete(actionOwner(input.actionId))
    const unlinked = await this.store.unlinkAction(input.actionId)
    this.logger.info('internal action deleted', {
      meta: { actionId: input.actionId, camerasUnlinked: unlinked },
    })
  }

  /** Only an internal action is edited here; an addon one is edited where it was declared. */
  private async requireInternal(actionId: string): Promise<void> {
    if (isInternalActionId(actionId)) return
    const known = (await this.listSourceEntries()).some((e) => e.id === actionId)
    if (!known) throw new ActionError('not-found', `no action "${actionId}"`)
    this.logger.warn('action edit refused — the action is declared by an addon', {
      meta: { actionId },
    })
    throw new ActionError(
      'read-only',
      `"${actionId}" is declared by the "${addonIdOfActionId(actionId) ?? 'unknown'}" addon — edit it there`,
    )
  }

  // ── camera links ────────────────────────────────────────────────────────

  async getLinks(input: { deviceId: number }): Promise<ActionLinks> {
    const state = await this.store.linksStateOf(input.deviceId)
    return {
      deviceId: input.deviceId,
      actionIds: [...state.actionIds],
      notificationHiddenActionIds: [...state.notificationHiddenActionIds],
      updatedAt: state.updatedAt,
    }
  }

  async setLinks(input: ActionLinksSetInput): Promise<ActionLinks> {
    const outside = (input.notificationHiddenActionIds ?? []).filter(
      (id) => !input.actionIds.includes(id),
    )
    if (outside.length > 0) {
      this.logger.warn('camera action links refused — hidden in notification but not linked', {
        tags: { deviceId: input.deviceId },
        meta: { outside },
      })
      throw new ActionError(
        'not-linked',
        `${outside.join(', ')} cannot be hidden in the notification: not linked to device ${input.deviceId}`,
      )
    }
    try {
      const saved = await this.store.setLinks(
        input.deviceId,
        input.actionIds,
        input.expectedUpdatedAt,
        input.notificationHiddenActionIds,
      )
      this.logger.info('camera action links set', {
        tags: { deviceId: input.deviceId },
        meta: { count: saved.actionIds.length, updatedAt: saved.updatedAt },
      })
      return {
        deviceId: input.deviceId,
        actionIds: [...saved.actionIds],
        notificationHiddenActionIds: [...saved.notificationHiddenActionIds],
        updatedAt: saved.updatedAt,
      }
    } catch (err: unknown) {
      if (err instanceof StaleStampError) {
        this.logger.warn('camera action links refused — changed since read', {
          tags: { deviceId: input.deviceId },
          meta: { stored: err.stored, expected: err.expected },
        })
      }
      throw err
    }
  }

  /** The actions this camera links, live, with their variables. A dangling link is not listed. */
  async listForCamera(input: { deviceId: number }): Promise<ActionEntry[]> {
    const ids = await this.store.linksOf(input.deviceId)
    if (ids.length === 0) return []
    const wanted = new Set(ids)
    const internal = await Promise.all(
      ids.filter(isInternalActionId).map((id) => this.store.get(id)),
    )
    const addon = ids.some((id) => !isInternalActionId(id))
      ? (await this.listSourceEntries()).filter((e) => wanted.has(e.id))
      : []
    const found = [...internal.filter((e): e is ActionEntry => e !== null), ...addon]
    const ordered = ids
      .map((id) => found.find((e) => e.id === id))
      .filter((e): e is ActionEntry => e !== undefined)
    return this.withStatus(ordered)
  }
}
