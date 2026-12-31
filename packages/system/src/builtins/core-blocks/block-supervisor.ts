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

import * as path from 'node:path'
import {
  type ComposerUnreadableBlock,
  type CoreBlock,
  coreBlockSourceKind,
  errMsg,
  type IScopedLogger,
  resolveCoreBlockFiles,
  type UnreleasedClaim,
} from '@dominevo/types'
import { isUntouchedLink } from './automation-template-instances.js'
import {
  type BuildStamp,
  blockSourceHash,
  readBuildStamp,
  readBuiltJs,
} from './block-build-stamp.js'
import {
  inLanes,
  type LaunchOutcome,
  type LaunchRecord,
  LINK_LAUNCH_LANES,
  summarizeLaunches,
} from './block-launch-queue.js'
import {
  blockAddonId,
  blockIdFromAddonId,
  materializeBlock,
  removeBlockPackage,
} from './block-package.js'
import { type ComposerPort, CompositionConverger } from './composition-converger.js'
import { reportBlockStatus } from './report-block-status.js'

export type { ComposerPort } from './composition-converger.js'

/** The runner lifecycle states `$process.list` reports. `stopping`/`stopped`
 *  are transient states of a runner on its way out and are treated as absent. */
export type BlockRunnerState =
  | 'starting'
  | 'running'
  | 'stopping'
  | 'stopped'
  | 'crashed'
  | 'failed'

export interface BlockRunnerSnapshot {
  /** The runner id — equal to the generated addon id for a block runner. */
  readonly name: string
  readonly state: BlockRunnerState
}

/**
 * The process plane, narrowed to the three things a block needs.
 *
 * Injected rather than reached for, so the decision logic above is testable
 * without a broker — and so the day a block runs on an agent, only this
 * implementation changes.
 */
export interface BlockProcessHost {
  list(): Promise<readonly BlockRunnerSnapshot[]>
  spawn(input: { runnerId: string; addonId: string; addonDir: string }): Promise<void>
  stop(runnerId: string): Promise<void>
}

export interface BlockCompileOutcome {
  readonly ok: boolean
  readonly error?: string
  readonly js?: string
}

export interface BlockCompileSource {
  readonly code: string
  readonly files?: Readonly<Record<string, string>>
  readonly entry?: string
}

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

/** A block a pass found without a process, or with one that runs older code. */
interface QueuedLaunch {
  readonly blockId: string
  readonly link: boolean
  /** Its process runs the code of an earlier save: it is stopped first. */
  readonly restart: boolean
}

export class BlockSupervisor {
  private readonly deps: BlockSupervisorDeps
  /**
   * `blockId → updatedAt` of the source this supervisor last materialised.
   * The only way to know a running block is running YESTERDAY'S code: the
   * process is alive either way, and nothing on disk carries the version.
   * In-memory is correct — a hub restart takes every child with it.
   */
  private readonly materialized = new Map<string, number>()
  /**
   * `blockId → why the build now running is not today's compile`: the compile
   * failed and the last good build of the same source runs. Kept here because
   * a runner-state report with no error would otherwise wipe it from the row.
   */
  private readonly fallbackNote = new Map<string, string>()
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
    this.inFlight = this.inFlight.then(
      () => settled,
      () => settled,
    )
    void this.converge()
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
    const { launched, composed } = this.requestPasses()
    return Promise.all([launched, composed]).then(() => undefined)
  }

  /**
   * The two chains. With no launch pass under way, the next one sends the
   * compositions once the runners that must go are stopped. With one under way
   * (a queue can take over a minute) they are sent at once, never behind it.
   */
  private requestPasses(): {
    readonly launched: Promise<void>
    readonly composed: Promise<void>
  } {
    const now = this.passes > 0 ? this.compositions.request() : null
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
    return { launched: this.inFlight, composed }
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
    this.materialized.delete(blockId)
    this.fallbackNote.delete(blockId)
    await this.runPass()
  }

  /** The launch half of a converge. `composed` is the composition pass it asked for, not awaited. */
  private async runPass(): Promise<{ readonly composed: Promise<void> }> {
    let composed: Promise<void> = Promise.resolve()
    if (this.halted) return { composed }
    try {
      const { queued } = await this.reconcile()
      // Asked here, after the runners that had to go are stopped.
      composed = this.compositions.request()
      await this.runQueue(queued)
      if (!this.halted) this.deps.afterPass?.()
    } catch (err) {
      this.deps.logger.error('core-blocks converge failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
    return { composed }
  }

  private async reconcile(): Promise<{ readonly queued: readonly QueuedLaunch[] }> {
    if (!this.deps.storeLoaded()) await this.deps.loadStore()
    const blocks = this.deps.store.list()
    // Only CODE blocks get a runner of their own. A composition goes to the
    // composer (below); a recipe is refused by name.
    const mine = blocks.filter((b) => b.enabled && coreBlockSourceKind(b) === 'code')
    const snapshots = await this.deps.host.list()
    const runners = new Map(
      snapshots
        .map((r) => [blockIdFromAddonId(r.name), r] as const)
        .filter((pair): pair is readonly [string, BlockRunnerSnapshot] => pair[0] !== null),
    )

    // Tear down every block runner that should not be up: disabled, no longer
    // a code block, or deleted outright (the store knows nothing about it, so
    // its own runner name is the only handle on it).
    const wanted = new Set(mine.map((b) => b.id))
    for (const [blockId, runner] of runners) {
      if (wanted.has(blockId)) continue
      this.deps.logger.info('stopping core block runner', {
        meta: { blockId, runnerState: runner.state, reason: this.stopReason(blockId) },
      })
      await this.deps.host.stop(blockAddonId(blockId))
      this.materialized.delete(blockId)
      this.fallbackNote.delete(blockId)
      if (this.deps.store.get(blockId) !== null) {
        await this.reportStopped(blockId)
      } else {
        await removeBlockPackage(this.deps.root, blockId)
      }
    }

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
      const stale = runner !== undefined && this.materialized.get(block.id) !== block.updatedAt
      if (runner !== undefined && !stale) {
        // A status that cannot be written must not cost the other blocks their start.
        await this.reportRunnerState(block, runner).catch((err: unknown) =>
          this.deps.logger.warn('core block status not written, the next pass tries again', {
            meta: { blockId: block.id, error: errMsg(err) },
          }),
        )
        continue
      }
      queued.push({ blockId: block.id, link: isUntouchedLink(block), restart: stale })
    }
    return { queued }
  }

  /** The links first, {@link LINK_LAUNCH_LANES} at a time; then the rest, one after another. */
  private async runQueue(queued: readonly QueuedLaunch[]): Promise<void> {
    const startedAt = performance.now()
    const records: LaunchRecord[] = []
    const work = async (one: QueuedLaunch): Promise<void> => {
      const outcome = await this.launchQueued(one)
      records.push({ link: one.link, outcome, endedMs: elapsedMs(startedAt) })
    }
    await inLanes(
      queued.filter((q) => q.link),
      LINK_LAUNCH_LANES,
      work,
    )
    await inLanes(
      queued.filter((q) => !q.link),
      1,
      work,
    )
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
      if (restart) {
        this.deps.logger.info('core block code changed — restarting its runner', {
          meta: { blockId, name: block.name },
        })
        await this.deps.host.stop(blockAddonId(blockId))
        this.materialized.delete(blockId)
        this.fallbackNote.delete(blockId)
      }
      return await this.launch(block, link, restart)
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
    return block !== null && block.enabled && coreBlockSourceKind(block) === 'code' ? block : null
  }

  /** A block that is no longer wanted when its turn comes is left as a stopped one is. */
  private async dropLaunch(blockId: string): Promise<LaunchOutcome> {
    const reason = this.halted ? 'the hub is stopping' : this.stopReason(blockId)
    this.deps.logger.info('core block not started, it is no longer wanted', {
      meta: { blockId, reason },
    })
    if (this.halted) return 'dropped'
    if (this.deps.store.get(blockId) === null) await removeBlockPackage(this.deps.root, blockId)
    else await this.reportStopped(blockId)
    return 'dropped'
  }

  /** Compile, write the package, spawn. Each failure is reported ON the block
   *  — the author asked for this to run, so they are owed the reason it does
   *  not. */
  private async launch(
    block: CoreBlock,
    link: boolean,
    restarted: boolean,
  ): Promise<LaunchOutcome> {
    const startedAt = performance.now()
    const { files, entry } = resolveCoreBlockFiles(block)
    const source = { code: block.code, files, entry }
    const addonDir = path.join(this.deps.root, block.id)
    const sourceHash = blockSourceHash(source)
    const diskStamp = await readBuildStamp(addonDir)
    const sameSource = diskStamp !== null && diskStamp.source === sourceHash
    const compiler = await this.compilerNow()

    let js: string | undefined
    let stamp: BuildStamp | undefined
    let fallback: string | null = null
    let compile: 'skipped' | 'compiled' | 'last-good-build' = 'compiled'
    let compileMs: number | null = null
    this.fallbackNote.delete(block.id)

    // Built from this very source by this very compiler: nothing to compile.
    const cached =
      sameSource && compiler !== null && diskStamp.compiler === compiler
        ? await readBuiltJs(addonDir)
        : null
    if (cached !== null && diskStamp !== null) {
      js = cached
      stamp = diskStamp
      compile = 'skipped'
      this.deps.logger.info('core block build is current, compile skipped', {
        meta: { blockId: block.id, name: block.name },
      })
    } else {
      const compileAt = performance.now()
      const compiled = await this.deps.compile(source)
      compileMs = elapsedMs(compileAt)
      if (compiled.ok && compiled.js !== undefined) {
        js = compiled.js
        stamp = compiler !== null ? { source: sourceHash, compiler } : undefined
      } else {
        const reason = `the block does not compile: ${compiled.error ?? 'unknown'}`
        // The last good build of THIS source still runs: a compiler that broke
        // on the node (an upgrade, a missing package) must not kill a block
        // that worked yesterday. A different source never falls back — that
        // would run older logic than the operator saved.
        const last = sameSource ? await readBuiltJs(addonDir) : null
        if (last === null || diskStamp === null) {
          await this.report(block.id, 'failed', reason)
          return 'failed'
        }
        js = last
        compile = 'last-good-build'
        stamp = diskStamp
        fallback = `${reason} — running the last good build of this source`
        this.deps.logger.warn('core block compile failed, running the last good build', {
          meta: { blockId: block.id, name: block.name, error: compiled.error ?? 'unknown' },
        })
      }
    }
    // Switched off or deleted while it was compiling, or the hub is stopping.
    if (this.wantedNow(block.id) === null) return this.dropLaunch(block.id)
    if (fallback !== null) this.fallbackNote.set(block.id, fallback)
    try {
      const writeAt = performance.now()
      const pkg = await materializeBlock({
        root: this.deps.root,
        blockId: block.id,
        blockName: block.name,
        js,
        files,
        settingsSchema: block.settingsSchema,
        stamp,
      })
      const writeMs = elapsedMs(writeAt)
      const spawnAt = performance.now()
      await this.deps.host.spawn({
        runnerId: pkg.addonId,
        addonId: pkg.addonId,
        addonDir: pkg.addonDir,
      })
      this.materialized.set(block.id, block.updatedAt)
      this.deps.logger.info('core block runner spawned', {
        meta: {
          blockId: block.id,
          name: block.name,
          runnerId: pkg.addonId,
          link,
          restarted,
          compile,
          compileMs,
          writeMs,
          spawnMs: elapsedMs(spawnAt),
          launchMs: elapsedMs(startedAt),
        },
      })
      await this.report(block.id, 'starting', fallback ?? undefined)
      return 'spawned'
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // A runner that is already up is the outcome we wanted, reached by
      // somebody else — a converge that raced a write, most often. Reporting
      // `failed` there would tell the operator their running block is broken.
      // Same tolerance `ensureForkedRunner` applies to addons.
      if (/already running/i.test(message)) {
        this.materialized.set(block.id, block.updatedAt)
        await this.report(block.id, 'starting', fallback ?? undefined)
        return 'spawned'
      }
      this.deps.logger.error('core block failed to start', {
        meta: { blockId: block.id, name: block.name, error: message },
      })
      await this.report(block.id, 'failed', `could not start the block: ${message}`)
      return 'failed'
    }
  }

  private async reportRunnerState(block: CoreBlock, runner: BlockRunnerSnapshot): Promise<void> {
    const status = RUNNER_STATE_TO_STATUS[runner.state]
    if (status === null) return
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
    await this.report(block.id, status, this.fallbackNote.get(block.id))
  }

  /** The compiler stamp now, or null when it cannot be named (then nothing is skipped). */
  private async compilerNow(): Promise<string | null> {
    if (this.deps.compilerStamp === undefined) return null
    try {
      return await this.deps.compilerStamp()
    } catch {
      return null
    }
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
    return 'not a code block'
  }
}

function elapsedMs(since: number): number {
  return Math.round(performance.now() - since)
}
