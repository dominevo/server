/**
 * The conditions of one automation, held in memory (D49): the mirror of what they read, the clocks
 * of every `for`, the site clock and the service values. An event or a tick refreshes them; a run
 * judges what is held and never waits for a read of the tree.
 */
import { EventCategory } from '../../enums/event-category.js'
import type { TimeSite } from '../../time/time-spec.js'
import {
  collectWhenMirrorSources,
  type ConditionEvaluation,
  ConditionMirror,
  evaluateWhenTree,
  type MirrorRefreshFetchers,
  nextTimeBoundaryInMs,
  observeHoldLeaves,
  STABLE_ID_INVALIDATION_EVENTS,
  StableIdDirectory,
} from '../condition-eval.js'
import { HoldTracker, type TimerHandle } from '../hold.js'
import { serviceChangeOf, ServiceValueDirectory } from '../service-values.js'
import { evaluateStepCondition, type StepConditionReading } from '../step-condition.js'
import { type AutomationWhen, eventLeafIdAt } from '../when.js'
import { MAX_TIMER_MS } from './device-commands.js'
import type { AutomationHost, AutomationLog } from './host.js'
import type { HubReads } from './hub-reads.js'
import type { RecipeFacts } from './recipe-facts.js'
import { RECONCILE_MS, type TriggerOccurrence } from './triggers.js'

export interface RuleTreeDeps {
  readonly host: AutomationHost
  readonly reads: HubReads
  readonly when: AutomationWhen
  readonly facts: RecipeFacts
  /** A tree of states only went false → true. */
  readonly onBecameTrue: () => void
  /** A service value may read differently now: whoever waits on a condition reads it again. */
  readonly onServiceValues: () => void
}

export class RuleTree {
  private readonly log: AutomationLog
  private readonly mirror: ConditionMirror
  private readonly holds = new HoldTracker()
  private readonly guardMirror: ConditionMirror
  private readonly guardHolds = new HoldTracker()
  private readonly stableIds: StableIdDirectory
  private readonly serviceValues: ServiceValueDirectory
  private readonly readsNothing: boolean
  private holdTimer: TimerHandle | undefined
  private site: TimeSite | undefined
  /**
   * What the tree said last. The FIRST answer only seeds it: a tree that is already true when the
   * automation starts must not fire. A tree about which nothing is known neither seeds nor moves it.
   */
  private wasTrue: boolean | undefined
  private watching = false
  private stopped = false

  constructor(private readonly deps: RuleTreeDeps) {
    const { host, when, facts } = deps
    this.log = host.logger
    const sources = collectWhenMirrorSources(when)
    this.mirror = new ConditionMirror(sources)
    this.guardMirror = new ConditionMirror(
      collectWhenMirrorSources({ kind: 'all', children: facts.guardHoldTrees.map((t) => t.when) }),
    )
    this.readsNothing = sources.length === 0 && facts.guardHoldTrees.length === 0 && !facts.hasTime
    const now = (): number => host.clock.now()
    this.stableIds = new StableIdDirectory(
      () => host.api.deviceManager.listAll.query({ projection: 'slim' }),
      now,
    )
    this.serviceValues = new ServiceValueDirectory(
      async (refs) => (await host.api.services.read.query({ refs: [...refs] })).answers,
      now,
    )
  }

  /** The first fill; from here on a tree of states may fire. */
  async fill(): Promise<void> {
    if (this.deps.facts.hasTime) await this.refreshSite()
    await this.refreshMirror()
    this.feedHolds()
    this.watching = true
    this.judgeStates()
  }

  /** The events and ticks that keep what is held fresh. Returns what ends them. */
  watch(): ReadonlyArray<() => void> {
    return [
      ...(this.readsNothing ? [] : this.watchDevices()),
      ...(this.deps.facts.serviceRefs.length === 0 ? [] : this.watchServices()),
    ]
  }

  stop(): void {
    this.stopped = true
    if (this.holdTimer !== undefined) this.deps.host.clock.clearTimeout(this.holdTimer)
    this.holdTimer = undefined
  }

  /** The whole tree at this instant, for a run that `trigger` started. */
  judge(trigger: TriggerOccurrence): ConditionEvaluation {
    const firedLeaf = trigger['leaf']
    return evaluateWhenTree(this.deps.when, this.mirror, this.deps.host.clock.now(), {
      holds: this.holds,
      ...this.siteField(),
      ...(typeof firedLeaf === 'string' ? { firedPath: firedLeaf } : {}),
      ...(trigger['kind'] === 'manual' ? { triggerSkipped: true } : {}),
    })
  }

  /**
   * A condition of a step, read on a mirror filled for exactly its leaves, NOW (unread = unknown). A
   * service value comes from memory. `triggered-by` asks which leaf started the run: the bag says.
   */
  readStepCondition(
    when: AutomationWhen,
    path: string,
    vars: Readonly<Record<string, unknown>>,
  ): Promise<StepConditionReading> {
    const firedLeaf = vars['leaf']
    const history = this.deps.facts.guardHoldTrees.some((t) => t.path === path)
      ? { mirror: this.guardMirror, holds: this.guardHolds, rootPath: path }
      : undefined
    return evaluateStepCondition(
      when,
      this.fetchers(),
      () => this.deps.host.clock.now(),
      history,
      this.site,
      {
        leafId: typeof firedLeaf === 'string' ? eventLeafIdAt(this.deps.when, firedLeaf) : null,
      },
    )
  }

  private siteField(): { readonly site?: TimeSite } {
    return this.site === undefined ? {} : { site: this.site }
  }

  private watchDevices(): ReadonlyArray<() => void> {
    const { host, facts } = this.deps
    const unsubscribe = [
      host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
        const data: Readonly<Record<string, unknown>> = event.data
        const { deviceId, capName } = data
        if (typeof deviceId !== 'number' || typeof capName !== 'string') return
        // what the device reported: a held command is never a condition (D1061)
        const slice = data['confirmed'] ?? data['slice']
        this.mirror.apply(deviceId, capName, slice)
        this.guardMirror.apply(deviceId, capName, slice)
        this.judgeAgain()
      }),
      ...STABLE_ID_INVALIDATION_EVENTS.map((category) =>
        host.eventBus.subscribe({ category }, () => this.stableIds.invalidate()),
      ),
    ]
    const reconcile = host.clock.setInterval(() => {
      const read = facts.hasTime
        ? Promise.all([this.refreshSite(), this.refreshMirror()])
        : this.refreshMirror()
      void read.then(() => this.judgeAgain())
    }, RECONCILE_MS)
    return [...unsubscribe, () => host.clock.clearInterval(reconcile)]
  }

  /** The tick asks for the values whose time is over, so a dropped event only delays. */
  private watchServices(): ReadonlyArray<() => void> {
    const { host } = this.deps
    const unsubscribe = host.eventBus.subscribe(
      { category: EventCategory.ServiceChanged },
      (event) => {
        const change = serviceChangeOf(event.data)
        if (change === null || !this.serviceValues.changed(change)) return
        void this.refreshServices()
      },
    )
    const tick = host.clock.setInterval(() => void this.refreshServices(), RECONCILE_MS)
    void this.refreshServices()
    return [unsubscribe, () => host.clock.clearInterval(tick)]
  }

  /** Ask for the ones that are due, then judge again. The only place that waits for a service. */
  private async refreshServices(): Promise<void> {
    await this.serviceValues.refresh(this.deps.facts.serviceRefs)
    if (this.stopped) return
    await Promise.all([
      this.mirror.refreshServices(this.fetchers()),
      this.guardMirror.refreshServices(this.fetchers()),
    ])
    this.judgeAgain()
    this.deps.onServiceValues()
  }

  private async refreshSite(): Promise<void> {
    this.site = (await this.deps.reads.site()) ?? this.site
  }

  private async refreshMirror(): Promise<void> {
    const report = await this.mirror.refresh(this.fetchers())
    if (report.kept > 0) {
      this.log.debug('condition mirror kept stale values for sources it could not read', {
        ...report,
      })
    }
    if (this.deps.facts.guardHoldTrees.length > 0) await this.guardMirror.refresh(this.fetchers())
  }

  private fetchers(): MirrorRefreshFetchers {
    return {
      fetchSlice: (deviceId, cap) => this.deps.reads.fetchSlice(deviceId, cap),
      // read once and held: a registry event marks it stale, never the whole listing every tick
      fetchStableIds: () => this.stableIds.read(),
      ...(this.deps.facts.serviceRefs.length === 0
        ? {}
        : // from memory: what waits here is a run
          { fetchServices: async (refs) => this.serviceValues.heldOf(refs) }),
    }
  }

  private judgeAgain(): void {
    this.feedHolds()
    this.judgeStates()
  }

  /** Feed the clock of every `for`, and arm a timer for the soonest one so it completes ON TIME. */
  private feedHolds(): void {
    if (this.stopped) return
    const { host, when, facts } = this.deps
    const now = host.clock.now()
    const dues = [
      facts.hasHold ? observeHoldLeaves(when, this.mirror, now, this.holds) : undefined,
      ...facts.guardHoldTrees.map((tree) =>
        observeHoldLeaves(tree.when, this.guardMirror, now, this.guardHolds, tree.path),
      ),
      // a time-is leaf changes sides at a boundary with no device event
      facts.hasTime ? nextTimeBoundaryInMs(when, now, this.site) : undefined,
    ].filter((due) => due !== undefined)
    if (this.holdTimer !== undefined) host.clock.clearTimeout(this.holdTimer)
    this.holdTimer = undefined
    if (dues.length === 0) return
    this.holdTimer = host.clock.setTimeout(
      () => this.judgeAgain(),
      Math.min(Math.max(Math.min(...dues), 0), MAX_TIMER_MS),
    )
  }

  /** A tree of states only fires when it goes false → true. */
  private judgeStates(): void {
    if (!this.deps.facts.stateOnly || !this.watching || this.stopped) return
    const evaluation = evaluateWhenTree(this.deps.when, this.mirror, this.deps.host.clock.now(), {
      holds: this.holds,
      ...this.siteField(),
    })
    if (evaluation.unknown) return
    const was = this.wasTrue
    this.wasTrue = evaluation.pass
    if (was === false && evaluation.pass) this.deps.onBecameTrue()
  }
}
