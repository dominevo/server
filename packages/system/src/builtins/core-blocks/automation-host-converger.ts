/**
 * The shared host's half of the converge (D1339): the whole set of hosted automations, to the
 * `automation-host` builtin, and what each of them may be said to be doing.
 *
 * It has its own chain, apart from the launch queue, like the compositions'. One `applyBlocks` at a
 * time; requests made while one runs share exactly one more.
 *
 * It answers the question the launch queue asks before it starts a process: may the host be running
 * this block. A block is never sent while its own process is up or being launched, and never
 * launched while the host may run it: no event is handled twice.
 *
 * A hosted block reads `running` only once the host, as it now is, answered for it. Before that, and
 * whenever the host is down or does not answer, it reads `starting` with the reason.
 */
import {
  type AutomationHostApplyResult,
  type CoreBlock,
  coreBlockAddonId,
  coreBlockIdFromAddonId,
  errMsg,
  type HostedAutomation,
  type HostedAutomationVerdict,
  type IScopedLogger,
} from '@dominevo/types'
import type { AutomationHostPort } from './automation-host-port.js'
import { type AutomationPlacement, couldHaveBeenHosted } from './automation-placement.js'
import { isUntouchedLink } from './automation-template-instances.js'
import type { BlockAlerts } from './block-alerts.js'
import { blockIdFromAddonId } from './block-package.js'
import type { BlockProcessHost, BlockStoreView } from './block-supervisor.js'
import { reportBlockStatus } from './report-block-status.js'
import { within } from './within.js'

export interface AutomationHostConvergerDeps {
  readonly store: BlockStoreView
  readonly host: Pick<BlockProcessHost, 'list'>
  /** Null when this node has no door to an automation host. */
  readonly port: AutomationHostPort | null
  readonly placement: AutomationPlacement
  readonly storeLoaded: () => boolean
  readonly logger: IScopedLogger
  readonly alerts?: BlockAlerts
  /** The runner ids of the alerts still open; rejects while the alert centre cannot be asked. */
  readonly openAlerts?: () => Promise<readonly string[]>
  /** A launch of this block's own process is under way. */
  readonly isLaunching: (blockId: string) => boolean
  /** This supervisor started a process for this block and has not stopped it. */
  readonly hasProcess: (blockId: string) => boolean
  readonly isHalted: () => boolean
}

/** One apply builds runtimes and returns; 84 links took 17 ms. */
export const HOST_APPLY_TIMEOUT_MS = 15_000
/** How soon a first apply that failed is tried again, at the start of the hub; then the timer's. */
export const FIRST_APPLY_RETRY_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 8_000]

const ORPHAN_SWEEPS = 20
export const NOT_APPLIED_REASON = 'waiting for the shared automation host'
const OWN_PROCESS_REASON =
  'its own process is still up — the shared automation host takes it once that is stopped'

export class AutomationHostConverger {
  /** The blocks the host may be running. Null until it is known what it holds. */
  private held: ReadonlySet<string> | null = null
  /** The blocks the host, as it now is, answered `running` for. */
  private confirmed: ReadonlySet<string> = new Set()
  /** The blocks of the last apply the host gave a verdict on. */
  private verdicts: ReadonlySet<string> = new Set()
  /** Blocks the host keeps running until their turn to move back to a process. */
  private retained: ReadonlySet<string> = new Set()
  /** False from a missed answer to the next one: nothing more is moved onto the host. */
  private answering = true
  private downReason: string = NOT_APPLIED_REASON
  private readonly alerted = new Set<string>()
  /** The blocks the last pass saw switched on: one of them may have an alert from before a restart. */
  private switchedOn: ReadonlySet<string> = new Set()
  /** How often the alerts of blocks deleted while the hub was down are still looked for. */
  private sweeps = ORPHAN_SWEEPS
  private pendingRestarts: ReadonlySet<string> = new Set()
  private answeredOnce = false
  /** Applies refused or not answered in a row by the process there is now. */
  private refusals = 0
  private firstRetries = 0
  private retry: ReturnType<typeof setTimeout> | null = null
  private passes: Promise<void> = Promise.resolve()
  private queued: Promise<void> | null = null

  constructor(private readonly deps: AutomationHostConvergerDeps) {}

  askRestart(blockId: string): void {
    this.pendingRestarts = new Set([...this.pendingRestarts, blockId])
  }

  /** Whether the host may be running this block, so that nothing else may. */
  mayHold(blockId: string): boolean {
    if (this.deps.port === null) return false
    if (this.held !== null) return this.held.has(blockId)
    const block = this.deps.store.get(blockId)
    return block !== null && couldHaveBeenHosted(block)
  }

  /** Whether the host is known to have been given this block and not to have let it go. */
  holds(blockId: string): boolean {
    return this.held?.has(blockId) === true
  }

  /** Whether the host gave a verdict on this block in its last answer. */
  answeredFor(blockId: string): boolean {
    return this.verdicts.has(blockId)
  }

  get isAnswering(): boolean {
    return this.answering
  }

  get failedApplies(): number {
    return this.refusals
  }

  /** What was refused while a process was starting is not held against it. */
  forgetFailedApplies(): void {
    this.refusals = 0
  }

  /** Whether a restart asked for has not been taken yet; the next apply carries it again. */
  restartPending(blockId: string): boolean {
    return this.pendingRestarts.has(blockId)
  }

  /** Keep these on the host although they are no longer placed there: not their turn yet. */
  retain(blockIds: ReadonlySet<string>): void {
    this.retained = blockIds
  }

  /** Why a block the host should run, or still holds, is not running; null when it is. */
  notRunningReason(block: CoreBlock): string | null {
    if (this.deps.port === null || !block.enabled) return null
    if (this.deps.hasProcess(block.id)) return null
    if (!this.deps.placement.isHosted(block) && !this.holds(block.id)) return null
    return this.confirmed.has(block.id) ? null : this.downReason
  }

  /** Persisted `running` says nothing about a host that has not answered for the block. */
  async markUnconfirmed(): Promise<void> {
    if (this.deps.port === null) return
    for (const block of this.deps.store.list()) {
      if (block.status !== 'running') continue
      const reason = this.notRunningReason(block)
      if (reason !== null) await this.status(block.id, 'starting', reason)
    }
  }

  /** The host's process ended: it holds nothing, and its blocks wait for the next one. */
  async hostGone(reason: string): Promise<void> {
    this.held = new Set()
    this.confirmed = new Set()
    this.verdicts = new Set()
    this.refusals = 0
    await this.markDown(reason)
  }

  /** The host did not answer. It may still be running what it held. */
  async hostSilent(reason: string): Promise<void> {
    this.answering = false
    this.confirmed = new Set()
    this.verdicts = new Set()
    await this.markDown(reason)
  }

  hostAnswered(): void {
    this.answering = true
  }

  /** No pass begins before `ready`. It never rejects. */
  holdUntil(ready: Promise<void>): void {
    this.passes = this.passes.then(() => ready)
  }

  /** A pass that begins after this call. Never rejects. */
  request(): Promise<void> {
    if (this.deps.port === null) return Promise.resolve()
    if (this.queued !== null) return this.queued
    const run = this.passes.then(() => {
      this.queued = null
      return this.pass()
    })
    this.queued = run
    this.passes = run
    return run
  }

  stop(): void {
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
  }

  private async markDown(reason: string): Promise<void> {
    this.downReason = reason
    for (const block of this.deps.store.list()) {
      if (this.notRunningReason(block) !== null && block.status !== 'failed') {
        await this.status(block.id, 'starting', reason)
      }
    }
  }

  private async pass(): Promise<void> {
    const { port, placement, store } = this.deps
    if (port === null || this.deps.isHalted() || !placement.planned) return
    try {
      // The setting is not read here: a pass uses the reading the launch plan was made with.
      // A launch under way now may have ended by the time the listing answers.
      const launching = new Set(
        store
          .list()
          .map((block) => block.id)
          .filter((id) => this.deps.isLaunching(id)),
      )
      const runners = await this.deps.host.list()
      placement.noteRunners(runners)
      // A host process that is not up holds nothing: it starts empty.
      if (!placement.hostMayBeRunningBlocks) {
        this.held = new Set()
        this.confirmed = new Set()
      }
      if (!placement.hostFailed) {
        if (!placement.hostUp) {
          await this.markDown('the shared automation host is not running yet')
          this.retrySoon()
        } else {
          const up = new Set(
            runners.filter((r) => r.state !== 'stopped').map((r) => blockIdFromAddonId(r.name)),
          )
          const busy = (id: string): boolean =>
            up.has(id) || launching.has(id) || this.deps.isLaunching(id) || this.deps.hasProcess(id)
          await this.apply(port, busy)
        }
      }
      await this.reportSwitchedOff()
      this.clearStaleAlerts()
      await this.clearOrphanedAlerts()
    } catch (err: unknown) {
      this.deps.logger.error('core-blocks converge failed', { meta: { error: errMsg(err) } })
    }
  }

  private async apply(port: AutomationHostPort, busy: (id: string) => boolean): Promise<void> {
    if (this.deps.isHalted()) return
    const { store, placement } = this.deps
    // Read HERE, after the last wait: a deleted block must not be sent.
    const hosted = store.list().filter(
      // A retained block is only KEPT: a host that no longer holds it is not given it again.
      (block) =>
        block.enabled &&
        (placement.isHosted(block) || (this.retained.has(block.id) && this.holds(block.id))),
    )
    const ready = hosted.filter((block) => !busy(block.id))
    const restart = new Set(
      ready.map((block) => block.id).filter((id) => this.pendingRestarts.has(id)),
    )
    if (ready.length === 0 && this.held !== null && this.held.size === 0) {
      await this.reportWaiting(hosted.filter((block) => busy(block.id)))
      return
    }
    for (const block of ready) {
      if (!this.confirmed.has(block.id) && block.status !== 'failed') {
        await this.status(block.id, 'starting', NOT_APPLIED_REASON)
      }
    }
    // Before the call: from here the host may run them, whether or not it answers.
    if (this.held !== null) {
      this.held = new Set([...this.held, ...ready.map((block) => block.id)])
    }
    let result: AutomationHostApplyResult
    try {
      result = await within(
        HOST_APPLY_TIMEOUT_MS,
        port.apply({
          storeLoaded: this.deps.storeLoaded(),
          blocks: this.payload(ready),
          restartBlockIds: [...restart],
        }),
      )
    } catch (err: unknown) {
      if (this.deps.isHalted()) return
      this.refusals += 1
      this.deps.logger.warn('the automation host did not take the automations', {
        meta: { error: errMsg(err), automations: ready.length },
      })
      await this.hostSilent(`the shared automation host does not answer: ${errMsg(err)}`)
      this.retrySoon()
      return
    }
    if (this.deps.isHalted()) return
    this.answering = true
    this.answeredOnce = true
    this.refusals = 0
    if (!result.acted) return
    this.held = new Set(result.runningBlockIds)
    this.pendingRestarts = new Set([...this.pendingRestarts].filter((id) => !restart.has(id)))
    await this.takeVerdicts(ready, result.blocks)
    await this.reportWaiting(hosted.filter((block) => busy(block.id)))
  }

  private async takeVerdicts(
    ready: readonly CoreBlock[],
    answered: readonly HostedAutomationVerdict[],
  ): Promise<void> {
    const byId = new Map(answered.map((verdict) => [verdict.blockId, verdict]))
    this.verdicts = new Set(byId.keys())
    const before = this.confirmed
    this.confirmed = new Set(
      answered.filter((verdict) => verdict.status === 'running').map((verdict) => verdict.blockId),
    )
    for (const block of ready) {
      const verdict = byId.get(block.id)
      if (verdict === undefined) {
        await this.status(block.id, 'starting', 'the automation host did not answer for this block')
        continue
      }
      await this.status(block.id, verdict.status, verdict.reason)
      this.alert(block, verdict, before.has(block.id))
    }
  }

  /** Stopped for good: an alert. Running anew, after a hub restart too: whatever alert is over. */
  private alert(block: CoreBlock, verdict: HostedAutomationVerdict, was: boolean): void {
    const runnerId = coreBlockAddonId(block.id)
    if (verdict.givenUp === true && !this.alerted.has(block.id)) {
      this.alerted.add(block.id)
      this.deps.alerts?.raise({
        runnerId,
        name: block.name,
        error: verdict.reason ?? 'it failed',
        notice: 'automation-stopped',
      })
      return
    }
    if (verdict.status === 'running' && (!was || this.alerted.has(block.id))) {
      this.alerted.delete(block.id)
      this.deps.alerts?.clear(runnerId)
    }
  }

  /** A block deleted or switched off is not failing any more. */
  private clearStaleAlerts(): void {
    const enabled = (id: string): boolean => this.deps.store.get(id)?.enabled === true
    for (const blockId of new Set([...this.switchedOn, ...this.alerted])) {
      if (enabled(blockId)) continue
      this.alerted.delete(blockId)
      this.deps.alerts?.clear(coreBlockAddonId(blockId))
    }
    this.switchedOn = new Set(
      this.deps.store
        .list()
        .map((block) => block.id)
        .filter(enabled),
    )
  }

  /** Once, with the store read: an alert of a block deleted or switched off meanwhile is over. */
  private async clearOrphanedAlerts(): Promise<void> {
    const { openAlerts, alerts, store } = this.deps
    if (this.sweeps === 0 || openAlerts === undefined || alerts === undefined) return
    if (!this.deps.storeLoaded()) return
    let open: readonly string[]
    try {
      open = await openAlerts()
    } catch (err: unknown) {
      this.deps.logger.debug('the open alerts could not be read, the next pass asks again', {
        meta: { error: errMsg(err) },
      })
      return
    }
    // An alert centre that is still starting answers with nothing: ask again for a while.
    this.sweeps = open.length === 0 ? this.sweeps - 1 : 0
    for (const runnerId of open) {
      const blockId = coreBlockIdFromAddonId(runnerId)
      if (blockId !== null && store.get(blockId)?.enabled !== true) alerts.clear(runnerId)
    }
  }

  private retrySoon(): void {
    const delay = FIRST_APPLY_RETRY_MS[this.firstRetries]
    if (this.answeredOnce || this.retry !== null || delay === undefined) return
    this.firstRetries += 1
    this.retry = setTimeout(() => {
      this.retry = null
      void this.request()
    }, delay)
    this.retry.unref?.()
  }

  /** The links first: they are what an operator waits for after a restart. */
  private payload(blocks: readonly CoreBlock[]): HostedAutomation[] {
    const links = blocks.filter((block) => isUntouchedLink(block))
    const rest = blocks.filter((block) => !links.includes(block))
    return [...links, ...rest].map((block) => ({
      id: block.id,
      name: block.name,
      updatedAt: block.updatedAt,
      recipe: this.deps.placement.recipeOf(block),
    }))
  }

  private async reportWaiting(blocks: readonly CoreBlock[]): Promise<void> {
    for (const block of blocks) await this.status(block.id, 'starting', OWN_PROCESS_REASON)
  }

  /** A hosted block that was switched off has no process whose stop would say so. */
  private async reportSwitchedOff(): Promise<void> {
    for (const block of this.deps.store.list()) {
      if (block.enabled || this.mayHold(block.id) || !couldHaveBeenHosted(block)) continue
      if (block.status === 'running' || block.status === 'starting') {
        await this.status(block.id, 'stopped')
      }
    }
  }

  private status(blockId: string, status: CoreBlock['status'], error?: string): Promise<void> {
    return reportBlockStatus(this.deps.store, blockId, status, error)
  }
}
