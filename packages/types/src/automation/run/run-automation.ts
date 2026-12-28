/**
 * The ONE implementation of an automation made in the app: a recipe in, a running automation out
 * (D1305). The block the generator writes holds the recipe, one function per code step and one call
 * to {@link runAutomation}; nothing about how an automation behaves is written in a block.
 *
 * It keeps nothing outside the call: a process may run many, each with its own host, and what the
 * call returns ends every timer and subscription it made.
 */
import { EventCategory } from '../../enums/event-category.js'
import { resolveNumericInput } from '../numeric-input.js'
import type { AutomationRecipe } from '../recipe.js'
import { RunGate } from '../run-gate.js'
import type { BodyEnv } from '../step-bodies.js'
import { runSteps, type StepFailure, type StepGuardUnknown } from '../step-runner.js'
import {
  type AutomationConditionTraceNode,
  type AutomationRunTrace,
  type AutomationRunVerdict,
  type AutomationStateDoc,
  type AutomationStepTrace,
  buildTriggerTrace,
} from '../trace.js'
import { buildAutomationSteps } from './build-steps.js'
import type { AutomationCodeSteps } from './code-steps.js'
import { DeviceCommands } from './device-commands.js'
import { type AutomationHost, type AutomationLog, errorText } from './host.js'
import { HubReads } from './hub-reads.js'
import { LinkPauses, linkBrakingOf } from './link-brake.js'
import { recipeFactsOf, type RecipeFacts } from './recipe-facts.js'
import { RuleTree } from './rule-tree.js'
import { RunLedger } from './run-ledger.js'
import { Pauses, type RunToken } from './pauses.js'
import { armTrigger, RECONCILE_MS, type TriggerOccurrence } from './triggers.js'

interface QueuedRun {
  readonly trigger: TriggerOccurrence
  readonly reason: string
  readonly queuedAt: number
  readonly evaluateConditions: boolean
}

/** How a run ended, for its trace. */
interface RunEnd {
  readonly outcome: AutomationRunTrace['outcome']
  readonly verdict: AutomationRunVerdict
  readonly conditions: readonly AutomationConditionTraceNode[]
  readonly steps: readonly AutomationStepTrace[]
  readonly error?: string
}

/** Start a recipe. The returned function stops it; it is safe to call once. */
export function runAutomation(
  host: AutomationHost,
  recipe: AutomationRecipe,
  codeSteps: AutomationCodeSteps = {},
): () => void {
  const running = new RunningAutomation(host, recipe, codeSteps)
  try {
    running.start()
  } catch (error: unknown) {
    running.stop()
    throw error
  }
  return () => running.stop()
}

function deviceTags(trigger: TriggerOccurrence): { readonly tags?: { readonly deviceId: number } } {
  const deviceId = trigger['deviceId']
  return typeof deviceId === 'number' ? { tags: { deviceId } } : {}
}

/** `step` counts from 0, like the trace's paths; `stepNumber` is the number the editor shows. */
function stepPlace(step: StepFailure | StepGuardUnknown) {
  return { step: step.index, stepNumber: step.index + 1 }
}

function stepTags(step: StepFailure | StepGuardUnknown) {
  return step.deviceId === undefined ? {} : { tags: { deviceId: step.deviceId } }
}

class RunningAutomation {
  private readonly log: AutomationLog
  private readonly facts: RecipeFacts
  private readonly gate: RunGate
  private readonly reads: HubReads
  private readonly ledger: RunLedger
  private readonly commands: DeviceCommands
  private readonly tree: RuleTree
  private readonly pauses: Pauses
  private readonly linkPauses: LinkPauses
  private readonly disposers: Array<() => void> = []
  private readonly runs = new Set<RunToken>()
  private readonly queue: QueuedRun[] = []
  private ready: Promise<void> = Promise.resolve()
  /** The cooldown stamp: memory is the authority at fire time (D49); the ledger is read once at start. */
  private lastRunStartedAt: number | null = null
  /** The stamp could not be read at start: the first run is let through and says so. */
  private stampUnknown = false
  private runCounter = 0
  private stopped = false
  private readonly startedAt: number

  constructor(
    private readonly host: AutomationHost,
    private readonly recipe: AutomationRecipe,
    private readonly codeSteps: AutomationCodeSteps,
  ) {
    this.log = host.logger
    this.startedAt = host.clock.now()
    this.facts = recipeFactsOf(recipe)
    this.gate = new RunGate(this.facts.runMode)
    this.pauses = new Pauses(host.clock, RECONCILE_MS)
    this.reads = new HubReads(host)
    this.ledger = new RunLedger(host, this.facts.keepTraces)
    this.linkPauses = new LinkPauses((linkPauses) => {
      if (!this.stopped) void this.ledger.send({ linkPauses: [...linkPauses] })
    })
    this.commands = new DeviceCommands(host, this.reads, this.ledger, this.facts)
    this.tree = new RuleTree({
      host,
      reads: this.reads,
      when: recipe.when,
      facts: this.facts,
      onBecameTrue: () => {
        void this.run(
          { kind: 'state', leaf: 'when', at: host.clock.now() },
          'the rules became true',
        )
      },
      onServiceValues: () => this.pauses.wakeAll(),
    })
  }

  start(): void {
    const { facts, host, commands } = this
    if (facts.hasDomainTarget) this.disposers.push(...commands.watchRegistry())
    this.disposers.push(() => commands.dispose())
    if (facts.hasOnFor) this.disposers.push(commands.watchHeldDevices())
    this.ready = this.load()
    this.disposers.push(...this.tree.watch())
    if (facts.hasWaitUntil) this.disposers.push(this.watchPausedRuns())
    this.disposers.push(this.watchManualRuns())
    for (const { leaf, path } of facts.eventLeaves) {
      armTrigger(leaf, path, {
        host,
        reads: this.reads,
        run: (trigger, reason, accepted) => this.run(trigger, reason, accepted),
        recordSkip: (trigger, reason, accepted) =>
          this.ledger.record(
            this.skipTrace(trigger, reason, 'skipped-trigger', undefined, accepted),
          ),
        sleep: (ms) => this.pauses.untilStopped(ms),
        linkBrakingOf: (of) => linkBrakingOf(this.recipe, of),
        linkPauses: this.linkPauses,
        onStop: (dispose) => this.disposers.push(dispose),
      })
    }
  }

  stop(): void {
    this.stopped = true
    this.tree.stop()
    this.queue.length = 0
    this.ledger.close()
    this.pauses.stop()
    for (const token of this.runs) this.pauses.abort(token)
    for (const dispose of this.disposers) dispose()
  }

  // ── what is known at the start ──────────────────────────────────────────

  private async load(): Promise<void> {
    await this.loadState()
    await this.tree.fill()
  }

  private async loadState(): Promise<void> {
    const { blockId } = this.host
    if (blockId === null) {
      this.log.warn(
        'this is not a core-block addon id — no run ledger, cooldown and traces will not survive a restart',
        { addonId: this.host.ownerId },
      )
      return
    }
    try {
      const state = await this.host.api.coreBlocks.getAutomationRunState.query({ blockId })
      this.lastRunStartedAt = state.lastRunStartedAt
      this.restore(state)
    } catch (error: unknown) {
      this.stampUnknown = true
      if (this.facts.hasOnFor || this.linkPauses.used) this.restoreLater(blockId)
      this.log.warn('could not read the stored cooldown stamp — the first run is let through', {
        blockId,
        error: errorText(error),
      })
    }
  }

  /** The holds and the link pauses a previous life of this automation left. */
  private restore(state: AutomationStateDoc): void {
    if (this.stopped) return
    this.commands.restoreHolds(state.onForHolds ?? [])
    this.linkPauses.restore(state.linkPauses ?? [], this.startedAt)
  }

  /** What was stored could not be read at start: asked again until the hub answers. */
  private restoreLater(blockId: string): void {
    if (this.stopped) return
    const timer = this.host.clock.setTimeout(() => {
      if (this.stopped) return
      this.host.api.coreBlocks.getAutomationRunState.query({ blockId }).then(
        (state) => this.restore(state),
        () => this.restoreLater(blockId),
      )
    }, RECONCILE_MS)
    this.disposers.push(() => this.host.clock.clearTimeout(timer))
  }

  // ── the doors that are not a leaf of the tree ───────────────────────────

  /** A paused run reads its condition again when one of its devices reports. */
  private watchPausedRuns(): () => void {
    return this.host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
      this.pauses.deviceReported(event.data['deviceId'])
    })
  }

  /**
   * A run by hand (`core-blocks.runNow`): the trigger is skipped, the conditions only when asked.
   * The hub keeps the request and the event is only the fast path, so the pending ones are CLAIMED
   * (consumed once, expired ones dropped by the hub) on the event and once at start.
   */
  private watchManualRuns(): () => void {
    const unsubscribe = this.host.eventBus.subscribe(
      { category: EventCategory.AutomationRunRequested },
      (event) => {
        if (event.data['blockId'] === this.host.blockId) void this.claimManualRuns()
      },
    )
    void this.claimManualRuns()
    return unsubscribe
  }

  private async claimManualRuns(): Promise<void> {
    const { blockId } = this.host
    if (blockId === null) return
    try {
      const { runs } = await this.host.api.coreBlocks.claimManualRuns.mutate({ blockId })
      for (const { evaluateConditions } of runs) {
        void this.run(
          { kind: 'manual', at: this.host.clock.now() },
          evaluateConditions
            ? 'run by hand, conditions evaluated'
            : 'run by hand, conditions skipped',
          true,
          evaluateConditions,
        )
      }
    } catch (error: unknown) {
      this.log.warn('could not claim the manual run requests', { error: errorText(error) })
    }
  }

  // ── from a trigger to a run ─────────────────────────────────────────────

  /** Every trigger lands here. `accepted: false` = the trigger itself was not satisfied: only traced. */
  private async run(
    trigger: TriggerOccurrence,
    reason = 'fired',
    accepted = true,
    evaluateConditions = true,
  ): Promise<void> {
    try {
      await this.admit(trigger, reason, accepted, evaluateConditions)
    } finally {
      // a manual run answers an operator: its skip is on the record now, not after the folding wait
      if (trigger['kind'] === 'manual') this.ledger.flushSkip()
    }
  }

  private async admit(
    trigger: TriggerOccurrence,
    reason: string,
    accepted: boolean,
    evaluateConditions: boolean,
  ): Promise<void> {
    await this.ready
    if (this.stopped) return
    if (!accepted) {
      this.ledger.record(this.skipTrace(trigger, reason, 'skipped-trigger', undefined, false))
      return
    }
    const admission = this.gate.admit()
    const verdict: AutomationRunVerdict = {
      mode: this.facts.runMode,
      decision: admission.decision,
      reason: admission.reason,
    }
    switch (admission.decision) {
      case 'drop':
        this.log.info(`automation trigger dropped — ${admission.reason}`, deviceTags(trigger))
        this.ledger.record(this.skipTrace(trigger, reason, 'skipped-overlap', verdict, true))
        return
      case 'queued':
        this.log.info(`automation trigger queued — ${admission.reason}`, deviceTags(trigger))
        this.queue.push({
          trigger,
          reason,
          queuedAt: this.host.clock.now(),
          evaluateConditions,
        })
        return
      case 'restart':
        this.log.info(`automation restarting — ${admission.reason}`, deviceTags(trigger))
        for (const token of this.runs) this.pauses.abort(token)
        break
      case 'run':
        break
    }
    await this.execute(trigger, reason, verdict, evaluateConditions)
  }

  /** One admitted run: the conditions (memory only), the cooldown, the steps. */
  private async execute(
    trigger: TriggerOccurrence,
    reason: string,
    admission: AutomationRunVerdict,
    evaluateConditions: boolean,
  ): Promise<void> {
    const token: RunToken = { aborted: false, wakes: new Set() }
    this.runs.add(token)
    const startedAt = this.host.clock.now()
    const runId = this.newRunId(startedAt)
    let end: RunEnd = { outcome: 'ran', verdict: admission, conditions: [], steps: [] }
    try {
      // no await before a refusal: a run that does not start frees the gate at once, so a second
      // trigger of the same instant is judged and not dropped as an overlap
      end = this.judge(trigger, admission, evaluateConditions)
      if (end.outcome !== 'ran') return
      // Stamped when the steps START, and reported to the hub before they run,
      // so a restart mid-run cannot fire again inside the window.
      this.lastRunStartedAt = startedAt
      this.stampUnknown = false
      await this.ledger.send({ runStartedAt: startedAt })
      this.log.info('automation running', { trigger, ...deviceTags(trigger) })
      const { steps, failed } = await this.runSteps({ ...trigger }, token)
      end = { ...end, steps, outcome: token.aborted ? 'aborted' : failed ? 'failed' : 'ran' }
    } catch (error: unknown) {
      const message = errorText(error)
      end = { ...end, outcome: 'failed', error: message }
      this.log.warn('automation run failed', { error: message, ...deviceTags(trigger) })
    } finally {
      this.runs.delete(token)
      const endedAt = this.host.clock.now()
      this.ledger.record({
        runId,
        startedAt,
        endedAt,
        trigger: buildTriggerTrace(trigger, 'pass', reason),
        conditions: [...end.conditions],
        verdict: end.verdict,
        steps: [...end.steps],
        outcome: end.outcome,
        ...(end.error === undefined ? {} : { error: end.error }),
        repeat: 1,
        lastAt: endedAt,
      })
      if (this.gate.release()) this.runNextQueued()
    }
  }

  private runNextQueued(): void {
    const next = this.queue.shift()
    if (next === undefined || this.stopped) return
    const waitedMs = this.host.clock.now() - next.queuedAt
    void this.execute(
      next.trigger,
      next.reason,
      {
        mode: this.facts.runMode,
        decision: 'queued',
        reason: `queued, then ran after waiting ${waitedMs} ms`,
      },
      next.evaluateConditions,
    )
  }

  /** Do the conditions and the cooldown let this run start? `ran` = yes. Memory only (D49). */
  private judge(
    trigger: TriggerOccurrence,
    admission: AutomationRunVerdict,
    evaluateConditions: boolean,
  ): RunEnd {
    // a run by hand may skip the conditions when the operator said so: its trace carries none
    const evaluation = evaluateConditions ? this.tree.judge(trigger) : null
    const conditions = evaluation?.nodes ?? []
    this.warnUnknownStates(conditions)
    if (evaluation !== null && !evaluation.pass) {
      const why = evaluation.result === 'unknown' ? 'not known' : 'false'
      this.log.debug(`automation did not run — the rule tree was ${why} at that instant`, {
        trigger,
        ...deviceTags(trigger),
      })
      return { outcome: 'skipped-conditions', verdict: admission, conditions, steps: [] }
    }
    const { ok, bypassed, reason } = this.cooldownOf(trigger)
    const mode = this.facts.runMode
    if (!ok) {
      this.log.info(`automation did not run — ${reason}`, deviceTags(trigger))
      const verdict: AutomationRunVerdict = { mode, decision: 'cooldown', reason }
      return { outcome: 'skipped-cooldown', verdict, conditions, steps: [] }
    }
    const verdict: AutomationRunVerdict = bypassed
      ? { mode, decision: 'bypass', reason }
      : admission
    return { outcome: 'ran', verdict, conditions, steps: [] }
  }

  private warnUnknownStates(nodes: readonly AutomationConditionTraceNode[]): void {
    for (const node of nodes) {
      if (node.kind !== 'device-is' || node.observed !== null || node.deviceId === undefined) {
        continue
      }
      this.log.warn('a condition reads a value that is not known', {
        tags: { deviceId: node.deviceId },
        path: node.path,
        cap: node.cap,
        fieldPath: node.fieldPath,
      })
    }
  }

  private cooldownOf(trigger: TriggerOccurrence): ReturnType<RunGate['cooldown']> {
    if (this.stampUnknown && this.facts.runMode.mode === 'cooldown') {
      return {
        ok: true,
        bypassed: true,
        reason: 'cooldown stamp unreadable at start — run let through',
      }
    }
    return this.gate.cooldown({
      manual: trigger['kind'] === 'manual',
      now: this.host.clock.now(),
      lastRunStartedAt: this.lastRunStartedAt,
    })
  }

  /** The THEN half, through the ONE shared step runner. */
  private runSteps(vars: Record<string, unknown>, token: RunToken) {
    const { host, log, commands } = this
    const env: BodyEnv = {
      vars,
      substitute: (value) => commands.substitute(value, vars),
      sleep: (ms) => this.pauses.sleep(ms, token),
      now: () => host.clock.now(),
      isAborted: () => token.aborted,
      info: (message, meta) => log.info(message, meta),
      number: (input, rule) => resolveNumericInput(input, rule, (name) => vars[name]),
    }
    const steps = buildAutomationSteps(
      this.recipe.actions,
      { host, commands, codeSteps: this.codeSteps },
      {
        env,
        condition: (when, path) => this.tree.readStepCondition(when, path, vars),
        nextWake: (ms, deviceIds) => this.pauses.untilReport(ms, token, deviceIds),
      },
    )
    return runSteps(steps, {
      pathPrefix: 'actions',
      isAborted: () => token.aborted,
      abortReason: 'aborted by a restart',
      now: () => host.clock.now(),
      onFailure: (failure) =>
        log.warn('action failed — stopping the sequence', {
          ...stepTags(failure),
          ...stepPlace(failure),
          error: failure.message,
        }),
      onContinuedFailure: (failure) =>
        log.warn('action failed — continuing, the step is marked to be passed over', {
          ...stepTags(failure),
          ...stepPlace(failure),
          error: failure.message,
        }),
      onGuardUnknown: (skipped) =>
        log.warn('step skipped — its condition could not be read', {
          ...stepTags(skipped),
          ...stepPlace(skipped),
          reason: skipped.reason,
        }),
    })
  }

  private newRunId(at: number): string {
    this.runCounter += 1
    return `${at.toString(36)}-${this.runCounter.toString(36)}`
  }

  /** A trigger that never became a run (rejected, or dropped by the run mode). */
  private skipTrace(
    trigger: TriggerOccurrence,
    reason: string,
    outcome: AutomationRunTrace['outcome'],
    verdict: AutomationRunVerdict | undefined,
    accepted: boolean,
  ): AutomationRunTrace {
    const now = this.host.clock.now()
    return {
      runId: this.newRunId(now),
      startedAt: now,
      endedAt: now,
      trigger: buildTriggerTrace(trigger, accepted ? 'pass' : 'fail', reason),
      conditions: [],
      ...(verdict === undefined ? {} : { verdict }),
      steps: [],
      outcome,
      repeat: 1,
      lastAt: now,
    }
  }
}
