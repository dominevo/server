/**
 * Converging the running block processes onto the stored blocks.
 *
 * Reconcile against the registry, not one-shot reactions to events: a spawn
 * that was missed because an event was dropped (D8 — events are telemetry) has
 * to be fixed by the next pass, and an operator restarting the hub must end up
 * with exactly the blocks the store says are enabled. So `converge()` is
 * idempotent and safe to call from a timer, from a write, and from boot.
 *
 * **The supervision itself is not in this file, and that is deliberate.** A
 * block that never returns is bounded by `process-service`'s `CrashSupervisor`
 * (D6) — the same circuit-breaker that bounds every addon. This class only
 * decides which runners should exist and translates their state back into
 * something the author can read. Re-implementing backoff here would be a second
 * supervisor to keep in step with the first.
 *
 * The invariant it exists to hold: **a block that is not running says why.**
 * Every path out of `converge()` that does not end in a live process writes a
 * status the operator can see, with the reason attached. A block that is
 * silently absent is the failure mode this whole feature has to avoid.
 */

import {
  type ComposerUnreadableBlock,
  type CoreBlock,
  coreBlockSourceKind,
  errMsg,
  type IScopedLogger,
  type UnreleasedClaim,
} from '@dominevo/types'
import { AutomationHostConverger } from './automation-host-converger.js'
import type { AutomationHostPort } from './automation-host-port.js'
import { AutomationHostWatch } from './automation-host-watch.js'
import { moveRank, nextBatch } from './automation-moves.js'
import { AutomationPlacement } from './automation-placement.js'
import { isUntouchedLink } from './automation-template-instances.js'
import type { BlockAlerts } from './block-alerts.js'
import { BlockLauncher } from './block-launch.js'
import {
  inLanes,
  type LaunchOutcome,
  type LaunchRecord,
  LINK_LAUNCH_LANES,
  summarizeLaunches,
} from './block-launch-queue.js'
import { blockAddonId, blockIdFromAddonId, removeBlockPackage } from './block-package.js'
import type {
  BlockCompileOutcome,
  BlockCompileSource,
  BlockProcessHost,
  BlockRunnerSnapshot,
  BlockRunnerState,
} from './block-supervisor-ports.js'
import { type ComposerPort, CompositionConverger } from './composition-converger.js'
import { reportBlockStatus } from './report-block-status.js'

export type { AutomationHostPort } from './automation-host-port.js'
export type * from './block-supervisor-ports.js'
export type { ComposerPort } from './composition-converger.js'

export interface BlockSupervisorDeps {
  /** This node's id, already stripped of any `/<addon>` runner suffix. */
  readonly nodeId: string
  /** Where block packages are materialised — one directory per block. */
  readonly root: string
  readonly store: BlockStoreView
  readonly host: BlockProcessHost
  readonly compile: (source: BlockCompileSource) => Promise<BlockCompileOutcome>
  /**
   * Names the compiler that would build a block now (its revision and the
   * `@dominevo/types` it inlines). With it, a launch whose build on disk came
   * from the same source and the same compiler skips the compile; without it,
   * every launch compiles. May throw — then the launch compiles, and a failure
   * there falls back like any other.
   */
  readonly compilerStamp?: () => Promise<string>
  readonly logger: IScopedLogger
  /** Null when this node exposes no composer, and then every composition says so. */
  readonly composer: ComposerPort | null
  /** The shared automation host (D1339). Absent or null: every automation has its own process. */
  readonly automationHost?: AutomationHostPort | null
  /** Where a hosted automation that stopped for good, or a silent host, is told to the operator. */
  readonly alerts?: BlockAlerts
  /** The runner ids of the alerts still open, to end those of blocks that are gone. */
  readonly openAlerts?: () => Promise<readonly string[]>
  /** The cluster setting that keeps automations on the shared host; on when absent. */
  readonly sharedHostEnabled?: () => Promise<boolean>
  /** The shared Blocks integration, null until it has reconciled. */
  readonly integrationId: () => string | null
  /** False while the `core_blocks` read has not succeeded — the composer then withdraws nothing (D49). */
  readonly storeLoaded: () => boolean
  /** Re-read `core_blocks`. Called by a converge while `storeLoaded()` is false — the converge IS the retry (D3). Never throws. */
  readonly loadStore: () => Promise<void>
  /** Runs after every launch pass and composition pass, for retries that need no timer. */
  readonly afterPass?: () => void
}

/** The slice of `CoreBlockStore` the supervisor uses. */
export interface BlockStoreView {
  list(): readonly CoreBlock[]
  get(blockId: string): CoreBlock | null
  /** Stored composition rows that do not parse: sent to the composer so their devices are held (D49). */
  unreadableCompositions(): readonly ComposerUnreadableBlock[]
  setStatus(blockId: string, status: CoreBlock['status'], error?: string): Promise<void>
}

/** Runner state → what the author should read. `crashed` is the window between
 *  an exit and the scheduled respawn, so it reads as `starting` with the reason
 *  attached rather than as a terminal failure it is not. */
const RUNNER_STATE_TO_STATUS: Readonly<Record<BlockRunnerState, CoreBlock['status'] | null>> = {
  starting: 'starting',
  running: 'running',
  crashed: 'starting',
  failed: 'failed',
  refused: 'failed',
  // A runner on its way out is not a state the block should report — the next
  // pass sees it gone and reports `stopped`.
  stopping: null,
  stopped: null,
}

/**
 * How long the first pass waits for the shipped templates to reach their instances. The wait saves
 * one restart of a link; a wait that never ended would start no block at all. After an update each
 * regenerated link compiles once: about 2.2 s was measured on a hub that is starting, eight at a
 * time, so some 50 links need about 14 s. Past 20 s starting the blocks is worth more: a link that
 * is regenerated later is restarted by its save.
 */
export const TEMPLATES_WAIT_MS = 20_000

/** The blocks of one batch changing plane, and whether more are waiting their turn. */
interface Moves {
  readonly toHost: readonly string[]
  readonly toProcess: readonly string[]
  readonly more: boolean
}

/** A block a pass found without a process, or with one that runs older code. */
interface QueuedLaunch {
  readonly blockId: string
  readonly link: boolean
  /** An automation that runs on its own because nothing is placed on the host: not one by one. */
  readonly moved: boolean
  /** Lower goes first among those started in lanes. */
  readonly rank: number
  /** Its process runs the code of an earlier save: it is stopped first. */
  readonly restart: boolean
}

export class BlockSupervisor {
  private readonly deps: BlockSupervisorDeps
  private readonly launcher: BlockLauncher
  /** Hosted blocks whose package directory is gone already. */
  private readonly cleared = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  /** Serialises passes so a timer tick cannot interleave with a write-driven
   *  converge and spawn the same runner twice. */
  private inFlight: Promise<void> = Promise.resolve()
  /** Set by {@link stop}: the queue in progress starts nothing more. */
  private halted = false
  /** True until the queue of the hub's start has emptied and said so once. */
  private startQueuePending = true
  /** Blocks whose launch is under way. */
  private readonly launching = new Set<string>()
  /** Launch passes asked for and not ended. */
  private passes = 0
  private readonly compositions: CompositionConverger
  private readonly placement: AutomationPlacement
  private readonly automations: AutomationHostConverger
  private readonly watch: AutomationHostWatch | null
  /** Hosted-kind blocks whose process stays: the host cannot take them over yet. */
  private keptProcesses: ReadonlySet<string> = new Set()

  constructor(deps: BlockSupervisorDeps) {
    this.deps = deps
    this.compositions = new CompositionConverger({
      store: deps.store,
      host: deps.host,
      composer: deps.composer,
      integrationId: deps.integrationId,
      storeLoaded: deps.storeLoaded,
      logger: deps.logger,
      isLaunching: (blockId) => this.launching.has(blockId),
      isHalted: () => this.halted,
      ...(deps.afterPass === undefined ? {} : { afterPass: deps.afterPass }),
    })
    const port = deps.automationHost ?? null
    this.placement = new AutomationPlacement({
      enabled: deps.sharedHostEnabled ?? (() => Promise.resolve(true)),
      available: port !== null,
      logger: deps.logger,
    })
    this.automations = new AutomationHostConverger({
      store: deps.store,
      host: deps.host,
      port,
      placement: this.placement,
      storeLoaded: deps.storeLoaded,
      logger: deps.logger,
      ...(deps.alerts === undefined ? {} : { alerts: deps.alerts }),
      ...(deps.openAlerts === undefined ? {} : { openAlerts: deps.openAlerts }),
      isLaunching: (blockId) => this.launching.has(blockId),
      hasProcess: (blockId) => this.launcher.materialized.has(blockId),
      isHalted: () => this.halted,
    })
    this.launcher = new BlockLauncher({
      root: deps.root,
      host: deps.host,
      compile: deps.compile,
      ...(deps.compilerStamp === undefined ? {} : { compilerStamp: deps.compilerStamp }),
      logger: deps.logger,
      report: (blockId, status, error) => this.report(blockId, status, error),
      stillWanted: (blockId) => this.wantedNow(blockId) !== null,
      drop: (blockId) => this.dropLaunch(blockId),
      noteFor: (block) => this.placement.noteFor(block),
    })
    this.watch =
      port === null
        ? null
        : new AutomationHostWatch({
            host: deps.host,
            port,
            placement: this.placement,
            automations: this.automations,
            logger: deps.logger,
            ...(deps.alerts === undefined ? {} : { alerts: deps.alerts }),
            converge: () => {
              if (!this.halted) void this.converge()
            },
          })
  }

  /** Why an automation that should be running on the host is not; null when nothing is wrong. */
  notRunningReason(blockId: string): string | null {
    const block = this.deps.store.get(blockId)
    return block === null ? null : this.automations.notRunningReason(block)
  }

  /**
   * Start the reconcile timer. The first pass runs once `before` has settled, however it settled,
   * or after {@link TEMPLATES_WAIT_MS}: the boot brings the shipped templates to their instances
   * there, and a block started before its code is regenerated would be stopped and started again.
   */
  start(intervalMs: number, before: Promise<void> = Promise.resolve()): void {
    if (this.timer !== null) return
    this.halted = false
    const settled = this.settledInTime(before)
    this.compositions.holdUntil(settled)
    this.automations.holdUntil(settled)
    this.inFlight = this.inFlight.then(
      () => settled,
      () => settled,
    )
    if (this.deps.storeLoaded()) {
      void this.automations.markUnconfirmed().catch((err: unknown) => {
        this.deps.logger.warn('core block status not written, the next pass tries again', {
          meta: { error: errMsg(err) },
        })
      })
    }
    void this.converge()
    this.watch?.start()
    this.timer = setInterval(() => void this.converge(), intervalMs)
    this.timer.unref?.()
  }

  /** Resolves when `before` has settled or the wait is over, whichever is first. Says why it was cut. */
  private settledInTime(before: Promise<void>): Promise<void> {
    return new Promise((resolve) => {
      const goOn = (reason: string): void => {
        this.deps.logger.warn('core blocks start before the templates reached their instances', {
          meta: { reason },
        })
        resolve()
      }
      const limit = setTimeout(
        () => goOn(`not finished after ${TEMPLATES_WAIT_MS} ms`),
        TEMPLATES_WAIT_MS,
      )
      limit.unref?.()
      before.then(
        () => {
          clearTimeout(limit)
          resolve()
        },
        (error: unknown) => {
          clearTimeout(limit)
          goOn(errMsg(error))
        },
      )
    })
  }

  /** Stops the timer, and the queue in progress after the launches already under way. */
  stop(): void {
    this.halted = true
    this.watch?.stop()
    this.automations.stop()
    if (this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
  }

  /**
   * One converge. Never throws — a pass that failed must not stop the next one,
   * and the reason belongs in the log. Resolves when a launch pass asked for now
   * has ended AND the composer has answered a composition pass that began after
   * this call.
   */
  converge(): Promise<void> {
    const { launched, composed, hosted } = this.requestPasses()
    return Promise.all([launched, composed, hosted]).then(() => undefined)
  }

  /**
   * The three chains. With no launch pass under way, the next one sends the
   * compositions and the hosted automations once the runners that must go are
   * stopped. With one under way (a queue can take over a minute) they are sent
   * at once, never behind it.
   */
  private requestPasses(): {
    readonly launched: Promise<void>
    readonly composed: Promise<void>
    readonly hosted: Promise<void>
  } {
    const busy = this.passes > 0
    const now = busy ? this.compositions.request() : null
    const hostNow = busy ? this.automations.request() : null
    this.passes += 1
    const pass = this.inFlight.then(
      () => this.runPass(),
      () => this.runPass(),
    )
    this.inFlight = pass.then(() => {
      this.passes -= 1
    })
    // Boxed: the pass hands the composition promise on without waiting for it.
    const composed = now ?? pass.then(({ composed: asked }) => asked)
    const hosted = hostNow ?? pass.then(({ hosted: asked }) => asked)
    return { launched: this.inFlight, composed, hosted }
  }

  /**
   * Stop one block's runner and let the pass that follows bring it back.
   *
   * The same path a code change already takes (see `stale` in `reconcile`),
   * exposed on purpose. It writes NO state of its own: forgetting the
   * materialised `updatedAt` is what makes the next pass treat the block as
   * needing a launch, and that pass is still the authority — so a restart that
   * raced a converge ends with one runner, not two.
   *
   * Queued on the same chain as `converge()`: a restart that interleaved with a
   * timer tick could stop a runner the tick had just decided was healthy and
   * then never re-launch it.
   */
  /**
   * The block row is already gone. ONE composer apply names it retired so its
   * claims are released before this resolves: in turn with the composition
   * passes, and never behind a launch. A release that does not land is
   * returned; the id stays retired so the following pass tries again.
   */
  retireComposition(blockId: string): Promise<readonly UnreleasedClaim[]> {
    return this.compositions.releaseRetired(blockId)
  }

  /**
   * Awaits the composer's answer, not the launch queue. Used when an edit
   * replaced a block's caps: the composer releases what the new plan dropped
   * before this resolves.
   */
  convergeForClaims(): Promise<readonly UnreleasedClaim[]> {
    if (this.deps.composer === null) {
      return Promise.reject(
        new Error('core-blocks: no composer is available — a replaced claim cannot be released'),
      )
    }
    return this.requestPasses().composed.then(() => {
      const { error, unreleased } = this.compositions.releaseReport
      if (error !== null) {
        throw new Error(`core-blocks: a replaced claim was not released — ${error}`)
      }
      return unreleased
    })
  }

  restart(blockId: string): Promise<void> {
    const block = this.deps.store.get(blockId)
    if (block !== null && coreBlockSourceKind(block) === 'composition') {
      // No runner of its own to stop: the composer rebuilds its runtime on the
      // next apply, which this converge sends.
      this.compositions.askRestart(blockId)
      return this.requestPasses().composed
    }
    // One block's restart never restarts the shared host: whether that is needed is the watch's.
    return this.restartPlaced(blockId).then(() => this.refuseWhileHostBusy(blockId))
  }

  private refuseWhileHostBusy(blockId: string): void {
    if (this.automations.isAnswering) return
    if (!this.automations.restartPending(blockId) && !this.automations.mayHold(blockId)) return
    const name = this.deps.store.get(blockId)?.name ?? blockId
    throw new Error(
      `core-blocks: the shared automation host is busy — "${name}" was not restarted yet, ` +
        'try again shortly. The other automations are left running.',
    )
  }

  private restartPlaced(blockId: string): Promise<void> {
    const block = this.deps.store.get(blockId)
    if (
      block !== null &&
      this.placement.isHosted(block) &&
      !this.launcher.materialized.has(blockId)
    ) {
      // The same as a composition: the host rebuilds its runtime.
      this.automations.askRestart(blockId)
      return this.requestPasses().hosted
    }
    this.passes += 1
    const restarted = this.inFlight.then(
      () => this.runRestart(blockId),
      () => this.runRestart(blockId),
    )
    this.inFlight = restarted.then(() => {
      this.passes -= 1
    })
    return this.inFlight
  }

  private async runRestart(blockId: string): Promise<void> {
    try {
      await this.deps.host.stop(blockAddonId(blockId))
      this.deps.logger.info('core block runner stopped for restart', { meta: { blockId } })
    } catch (err) {
      // A runner that was not there is already the state the stop wanted; the
      // pass below is what starts it. Logged either way — a restart that only
      // half happened must not be inferred from a block that stayed stopped.
      this.deps.logger.warn('could not stop the core block runner before restart', {
        meta: { blockId, error: err instanceof Error ? err.message : String(err) },
      })
    }
    this.launcher.forget(blockId)
    await this.runPass()
  }

  /**
   * The launch half of a converge, one batch of moving automations after another. `composed` and
   * `hosted` are the passes it asked for, not awaited, except where a block waits for the host.
   */
  private async runPass(): Promise<{
    readonly composed: Promise<void>
    readonly hosted: Promise<void>
  }> {
    let composed: Promise<void> | null = null
    let hosted: Promise<void> = Promise.resolve()
    if (this.halted) return { composed: Promise.resolve(), hosted }
    try {
      for (;;) {
        const { queued, moves } = await this.reconcile()
        // Asked here, after the runners that had to go are stopped.
        const asked = this.compositions.request()
        composed ??= asked
        hosted = this.automations.request()
        await this.runQueue(queued, hosted)
        if (!moves.more || this.halted) break
        await hosted
        // A batch that did not land stops the move: only the batch in hand is down.
        if (!this.landed(moves)) break
      }
      if (!this.halted) this.deps.afterPass?.()
    } catch (err) {
      this.deps.logger.error('core-blocks converge failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
    return { composed: composed ?? Promise.resolve(), hosted }
  }

  private landed({ toHost, toProcess }: Moves): boolean {
    return (
      toHost.every((id) => this.automations.answeredFor(id)) &&
      toProcess.every((id) => !this.automations.holds(id))
    )
  }

  /** The next batch of automations to change plane, and those that keep running until theirs. */
  private planMoves(
    code: readonly CoreBlock[],
    runners: ReadonlyMap<string, BlockRunnerSnapshot>,
  ): Moves {
    const rank = (block: CoreBlock): number =>
      moveRank(this.placement.recipeOf(block), isUntouchedLink(block))
    const ids = (blocks: readonly CoreBlock[]): string[] => blocks.map((block) => block.id)
    const hosted = code.filter((b) => this.placement.isHosted(b) && runners.has(b.id))
    const takes = this.placement.hostUp && this.automations.isAnswering
    const toHost = nextBatch(takes ? hosted : [], rank)
    // Only when nothing is placed any more: an edited block moves by itself.
    const back = this.placement.placing
      ? []
      : code.filter((b) => this.automations.holds(b.id) && !runners.has(b.id))
    const toProcess = nextBatch(back, rank)
    const moving = new Set(ids(toHost.now))
    this.keptProcesses = new Set(ids(hosted).filter((id) => !moving.has(id)))
    this.automations.retain(new Set(ids(toProcess.later)))
    return {
      toHost: ids(toHost.now),
      toProcess: ids(toProcess.now),
      more: toHost.later.length > 0 || toProcess.later.length > 0,
    }
  }

  private async reconcile(): Promise<{
    readonly queued: readonly QueuedLaunch[]
    readonly moves: Moves
  }> {
    if (!this.deps.storeLoaded()) await this.deps.loadStore()
    const blocks = this.deps.store.list()
    const shared = this.placement.available && (await this.placement.read())
    const snapshots = await this.deps.host.list()
    this.placement.noteRunners(snapshots)
    await this.automations.markUnconfirmed()
    const runners = new Map(
      snapshots
        .map((r) => [blockIdFromAddonId(r.name), r] as const)
        .filter((pair): pair is readonly [string, BlockRunnerSnapshot] => pair[0] !== null),
    )

    // Only CODE blocks get a runner of their own, and not those the shared host runs (D1339). A
    // composition goes to the composer; a recipe is refused by name. A hosted automation that
    // still has its process keeps it until its turn on the host.
    const code = blocks.filter((b) => b.enabled && coreBlockSourceKind(b) === 'code')
    // In one turn with the plan: no host pass may see the setting without what the plan retains.
    this.placement.use(shared)
    const moves = this.planMoves(code, runners)
    const waitingTheirTurn = new Set(
      this.placement.placing
        ? []
        : code
            .filter((b) => this.automations.holds(b.id) && !moves.toProcess.includes(b.id))
            .map((b) => b.id),
    )
    const mine = code.filter(
      (b) =>
        (!this.placement.isHosted(b) || this.keptProcesses.has(b.id)) &&
        !waitingTheirTurn.has(b.id),
    )

    // Tear down every block runner that should not be up: disabled, no longer
    // a code block, or deleted outright (the store knows nothing about it, so
    // its own runner name is the only handle on it).
    const wanted = new Set(mine.map((b) => b.id))
    const unwanted = [...runners].filter(([blockId]) => !wanted.has(blockId))
    await Promise.all(
      unwanted.map(async ([blockId, runner]) => {
        this.deps.logger.info('stopping core block runner', {
          meta: { blockId, runnerState: runner.state, reason: this.stopReason(blockId) },
        })
        await this.deps.host.stop(blockAddonId(blockId))
        this.launcher.forget(blockId)
        const moved = code.some((b) => b.id === blockId)
        if (this.deps.store.get(blockId) !== null) {
          // A block that moved to the host is not stopped: the host's pass says what it is.
          if (!moved) await this.reportStopped(blockId)
        } else {
          await removeBlockPackage(this.deps.root, blockId)
        }
      }),
    )
    await this.removeHostedPackages(blocks, runners)

    for (const block of blocks) {
      if (block.enabled && coreBlockSourceKind(block) === 'recipe') {
        await this.report(
          block.id,
          'failed',
          'a recipe block cannot run yet — recipes are stored, not executed, in this release',
        )
      }
    }

    // 3. Read back the state of the runners that are up, and bring every other
    //    wanted block to one.
    const queued: QueuedLaunch[] = []
    for (const block of mine) {
      const runner = runners.get(block.id)
      const stale =
        runner !== undefined && this.launcher.materialized.get(block.id) !== block.updatedAt
      if (runner !== undefined && !stale) {
        // A status that cannot be written must not cost the other blocks their start.
        await this.reportRunnerState(block, runner).catch((err: unknown) =>
          this.deps.logger.warn('core block status not written, the next pass tries again', {
            meta: { blockId: block.id, error: errMsg(err) },
          }),
        )
        continue
      }
      const link = isUntouchedLink(block)
      const recipe = this.placement.available ? this.placement.recipeOf(block) : null
      queued.push({
        blockId: block.id,
        link,
        moved: recipe !== null && !this.placement.placing,
        rank: moveRank(recipe, link),
        restart: stale,
      })
    }
    return { queued, moves }
  }

  /** A block the host runs has no package on disk, whenever it moved there. */
  private async removeHostedPackages(
    blocks: readonly CoreBlock[],
    runners: ReadonlyMap<string, BlockRunnerSnapshot>,
  ): Promise<void> {
    for (const block of blocks) {
      if (!this.placement.isHosted(block) || this.keptProcesses.has(block.id)) continue
      this.launcher.forget(block.id)
      if (this.cleared.has(block.id)) continue
      await removeBlockPackage(this.deps.root, block.id)
      // Only once its runner is gone: a stop may still be under way.
      if (!runners.has(block.id)) this.cleared.add(block.id)
    }
  }

  /**
   * The ones the host does not hold start at once; the others once it answered. In lanes: links and
   * automations moving back, guards first. Then the rest, one after another.
   */
  private async runQueue(queued: readonly QueuedLaunch[], hosted: Promise<void>): Promise<void> {
    const startedAt = performance.now()
    const records: LaunchRecord[] = []
    const work = async (one: QueuedLaunch): Promise<void> => {
      const outcome = await this.launchQueued(one)
      records.push({ link: one.link, outcome, endedMs: elapsedMs(startedAt) })
    }
    const inOrder = async (some: readonly QueuedLaunch[]): Promise<void> => {
      const together = some.filter((q) => q.link || q.moved).toSorted((a, b) => a.rank - b.rank)
      await inLanes(together, LINK_LAUNCH_LANES, work)
      await inLanes(
        some.filter((q) => !q.link && !q.moved),
        1,
        work,
      )
    }
    const held = queued.filter((q) => this.automations.mayHold(q.blockId))
    await Promise.all([
      inOrder(queued.filter((q) => !held.includes(q))),
      held.length === 0 ? Promise.resolve() : hosted.then(() => inOrder(held)),
    ])
    // A store that has not been read yet shows no blocks: that is not the queue of the start.
    if (!this.startQueuePending || this.halted || !this.deps.storeLoaded()) return
    this.startQueuePending = false
    this.deps.logger.info('core blocks start queue is empty', {
      meta: {
        ...summarizeLaunches(records),
        lanes: LINK_LAUNCH_LANES,
        hubUptimeMs: Math.round(process.uptime() * 1000),
      },
    })
  }

  /** One turn of the queue. Never throws: whatever happens to a block, the next one has its turn. */
  private async launchQueued({ blockId, link, restart }: QueuedLaunch): Promise<LaunchOutcome> {
    this.launching.add(blockId)
    try {
      // Read again: the block may have been saved, switched off or deleted while it waited.
      const block = this.wantedNow(blockId)
      if (block === null) return await this.dropLaunch(blockId)
      // Checked after the block is marked as launching, so the host's pass cannot take it now.
      if (this.automations.mayHold(blockId)) return await this.waitForHost(blockId)
      if (restart) {
        this.deps.logger.info('core block code changed — restarting its runner', {
          meta: { blockId, name: block.name },
        })
        await this.deps.host.stop(blockAddonId(blockId))
        this.launcher.forget(blockId)
      }
      this.cleared.delete(blockId)
      return await this.launcher.launch(block, link, restart)
    } catch (err: unknown) {
      this.deps.logger.error('core block launch failed, the queue goes on', {
        meta: { blockId, error: errMsg(err) },
      })
      return 'failed'
    } finally {
      this.launching.delete(blockId)
    }
  }

  /** The block as stored now, or null when nothing should start it any more. */
  private wantedNow(blockId: string): CoreBlock | null {
    if (this.halted) return null
    const block = this.deps.store.get(blockId)
    if (block === null || !block.enabled || coreBlockSourceKind(block) !== 'code') return null
    return this.placement.isHosted(block) && !this.keptProcesses.has(blockId) ? null : block
  }

  /** The host may still run it: started by a following pass, once the host says it does not. */
  private async waitForHost(blockId: string): Promise<LaunchOutcome> {
    this.deps.logger.info('core block waits for the shared automation host to stop it', {
      meta: { blockId },
    })
    await this.report(
      blockId,
      'starting',
      'waiting for the shared automation host to stop it before it starts on its own',
    )
    return 'dropped'
  }

  /** A block that is no longer wanted when its turn comes is left as a stopped one is. */
  private async dropLaunch(blockId: string): Promise<LaunchOutcome> {
    const reason = this.halted ? 'the hub is stopping' : this.stopReason(blockId)
    const now = this.deps.store.get(blockId)
    const moved = now !== null && now.enabled && this.placement.isHosted(now)
    this.deps.logger.info('core block not started, it is no longer wanted', {
      meta: { blockId, reason },
    })
    if (this.halted || moved) return 'dropped'
    if (this.deps.store.get(blockId) === null) await removeBlockPackage(this.deps.root, blockId)
    else await this.reportStopped(blockId)
    return 'dropped'
  }

  private async reportRunnerState(block: CoreBlock, runner: BlockRunnerSnapshot): Promise<void> {
    const status = RUNNER_STATE_TO_STATUS[runner.state]
    if (status === null) return
    if (runner.state === 'refused') {
      await this.report(block.id, 'failed', 'the block was refused at start and is not respawned')
      return
    }
    if (runner.state === 'failed') {
      await this.report(
        block.id,
        'failed',
        'the crash circuit-breaker tripped — the block crashed repeatedly and will not be respawned. ' +
          'Fix it and save, or disable and re-enable it.',
      )
      return
    }
    if (runner.state === 'crashed') {
      await this.report(block.id, 'starting', 'the block crashed — a respawn is scheduled')
      return
    }
    await this.report(
      block.id,
      status,
      this.launcher.fallbackNotes.get(block.id) ?? this.placement.noteFor(block),
    )
  }

  private report(blockId: string, status: CoreBlock['status'], error?: string): Promise<void> {
    return reportBlockStatus(this.deps.store, blockId, status, error)
  }

  /** A composition's status is the composition chain's to write. */
  private async reportStopped(blockId: string): Promise<void> {
    const block = this.deps.store.get(blockId)
    if (block !== null && coreBlockSourceKind(block) === 'composition') return
    await this.report(blockId, 'stopped')
  }

  private stopReason(blockId: string): string {
    const block = this.deps.store.get(blockId)
    if (block === null) return 'deleted'
    if (!block.enabled) return 'disabled'
    if (this.placement.isHosted(block)) return 'moved to the shared automation host'
    return 'not a code block'
  }
}

function elapsedMs(since: number): number {
  return Math.round(performance.now() - since)
}
