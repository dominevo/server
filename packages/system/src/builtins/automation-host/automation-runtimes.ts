/**
 * One runtime per hosted block (D1339), all through the ONE implementation of an automation
 * (`runAutomation`, D1305). The caller sends the whole set; a block whose `updatedAt` did not change
 * keeps its runtime, its queue and its timers.
 *
 * A runtime is torn down only when it cannot START. What throws while it runs is logged with the
 * block's id and the block goes on, as it did with a process of its own.
 */
import {
  type AutomationHost,
  type AutomationHostApplyInput,
  type AutomationHostApplyResult,
  type AutomationRecipe,
  AutomationRecipeSchema,
  errMsg,
  type HostedAutomation,
  type HostedAutomationVerdict,
  type IScopedLogger,
  runAutomation,
} from '@dominevo/types'
import { RepeatedErrors } from './repeated-errors.js'
import { createRuntimeScope, RuntimeGuard } from './runtime-guard.js'

/** A block that fails to start this many times within {@link FAILURE_WINDOW_MS} is not built again. */
export const MAX_FAILURES = 5
export const FAILURE_WINDOW_MS: number = 10 * 60_000

export interface AutomationRuntimesDeps {
  /** The host of one block: its identity, its hub client, its logger. */
  readonly hostOf: (blockId: string) => AutomationHost
  /** The implementation of an automation. */
  readonly run?: (host: AutomationHost, recipe: AutomationRecipe) => () => void
  readonly now: () => number
  /** The host's own log: what no block can be named for. */
  readonly logger: IScopedLogger
}

interface RunningRuntime {
  readonly state: 'running'
  readonly name: string
  readonly updatedAt: number
  readonly guard: RuntimeGuard
  readonly host: AutomationHost
  readonly errors: RepeatedErrors
  /** Absent while the automation is starting. */
  stop: (() => void) | null
}

interface FailedRuntime {
  readonly state: 'failed'
  readonly updatedAt: number
  readonly reason: string
  readonly givenUp: boolean
  /** The caller has been told: the next apply may build it again. */
  reported: boolean
}

type Runtime = RunningRuntime | FailedRuntime

export class AutomationRuntimes {
  private readonly runtimes = new Map<string, Runtime>()
  /** When each block failed, within the window. Forgotten when the block is saved or withdrawn. */
  private readonly failures = new Map<string, readonly number[]>()
  private readonly scope = createRuntimeScope()

  constructor(private readonly deps: AutomationRuntimesDeps) {}

  apply(input: AutomationHostApplyInput): AutomationHostApplyResult {
    if (!input.storeLoaded) {
      return { acted: false, blocks: [], runningBlockIds: this.runningIds() }
    }
    const wanted = new Set(input.blocks.map((block) => block.id))
    for (const blockId of [...this.runtimes.keys()]) {
      if (!wanted.has(blockId)) this.withdraw(blockId)
    }
    const restart = new Set(input.restartBlockIds)
    const blocks = input.blocks.map((block) => this.converge(block, restart.has(block.id)))
    return { acted: true, blocks, runningBlockIds: this.runningIds() }
  }

  shutdown(): void {
    for (const blockId of [...this.runtimes.keys()]) this.withdraw(blockId)
  }

  /** A rejected promise nobody awaited: logged as its block's, or as nobody's. */
  unhandled(reason: unknown): void {
    const guard = this.scope.getStore()
    if (guard === undefined) {
      this.deps.logger.error('unhandled rejection that no automation can be named for', {
        meta: { error: errMsg(reason) },
      })
      return
    }
    if (guard.isClosed) {
      this.deps.logger.debug('a stopped automation had work that failed', {
        meta: { error: errMsg(reason) },
      })
      return
    }
    guard.report(reason)
  }

  private runningIds(): string[] {
    return [...this.runtimes].flatMap(([blockId, runtime]) =>
      runtime.state === 'running' ? [blockId] : [],
    )
  }

  private converge(block: HostedAutomation, restart: boolean): HostedAutomationVerdict {
    const current = this.runtimes.get(block.id)
    if (current !== undefined && (restart || current.updatedAt !== block.updatedAt)) {
      this.withdraw(block.id)
    }
    const kept = this.runtimes.get(block.id)
    if (kept?.state === 'running') return { blockId: block.id, status: 'running' }
    if (kept?.state === 'failed' && (!kept.reported || kept.givenUp))
      return this.report(block.id, kept)
    this.start(block)
    const started = this.runtimes.get(block.id)
    return started?.state === 'failed'
      ? this.report(block.id, started)
      : { blockId: block.id, status: 'running' }
  }

  private report(blockId: string, runtime: FailedRuntime): HostedAutomationVerdict {
    runtime.reported = true
    return {
      blockId,
      status: 'failed',
      reason: runtime.reason,
      ...(runtime.givenUp ? { givenUp: true } : {}),
    }
  }

  private start(block: HostedAutomation): void {
    const host = this.deps.hostOf(block.id)
    const errors = new RepeatedErrors(this.deps.now, (error, deviceId, repeats) => {
      host.logger.error('automation work failed, the automation goes on', {
        ...(deviceId === undefined ? {} : { tags: { deviceId } }),
        meta: {
          blockId: block.id,
          name: block.name,
          error,
          ...(repeats === 0 ? {} : { repeats }),
        },
      })
    })
    const guard: RuntimeGuard = new RuntimeGuard(this.scope, (error, deviceId) =>
      errors.note(errMsg(error), deviceId),
    )
    const runtime: RunningRuntime = {
      state: 'running',
      name: block.name,
      updatedAt: block.updatedAt,
      guard,
      host,
      errors,
      stop: null,
    }
    this.runtimes.set(block.id, runtime)
    try {
      const recipe = this.recipeOf(block)
      const run = this.deps.run ?? runAutomation
      runtime.stop = guard.enter(() => run(guard.wrap(host), recipe))
    } catch (error: unknown) {
      this.fail(block.id, runtime, error)
      return
    }
    host.logger.info('core block started', {
      meta: { blockId: block.id, name: block.name, hosted: true },
    })
  }

  private recipeOf(block: HostedAutomation): AutomationRecipe {
    const recipe = AutomationRecipeSchema.parse(block.recipe)
    if (recipe.actions.some((action) => action.kind === 'code')) {
      throw new Error('it has a "Run code" step, which only a process of its own can run')
    }
    return recipe
  }

  /** It could not start: torn down, and tried again unless it keeps failing. */
  private fail(blockId: string, runtime: RunningRuntime, error: unknown): void {
    const now = this.deps.now()
    const recent = [
      ...(this.failures.get(blockId) ?? []).filter((at) => now - at < FAILURE_WINDOW_MS),
      now,
    ]
    this.failures.set(blockId, recent)
    const givenUp = recent.length >= MAX_FAILURES
    const reason = givenUp
      ? `it failed ${recent.length} times in ${FAILURE_WINDOW_MS / 60_000} minutes and is not started again until it is saved or restarted: ${errMsg(error)}`
      : `it could not start and is tried again: ${errMsg(error)}`
    this.runtimes.set(blockId, {
      state: 'failed',
      updatedAt: runtime.updatedAt,
      reason,
      givenUp,
      reported: false,
    })
    runtime.host.logger.error('automation failed to start, the others keep running', {
      meta: { blockId, name: runtime.name, error: errMsg(error), givenUp },
    })
    this.stopRuntime(blockId, runtime)
  }

  private withdraw(blockId: string): void {
    const runtime = this.runtimes.get(blockId)
    this.runtimes.delete(blockId)
    this.failures.delete(blockId)
    if (runtime?.state !== 'running') return
    this.stopRuntime(blockId, runtime)
    runtime.host.logger.info('core block stopped', { meta: { blockId, name: runtime.name } })
  }

  private stopRuntime(blockId: string, runtime: RunningRuntime): void {
    const stop = runtime.stop
    runtime.stop = null
    try {
      if (stop !== null) runtime.guard.enter(stop)
    } catch (error: unknown) {
      runtime.host.logger.warn('automation did not stop cleanly', {
        meta: { blockId, error: errMsg(error) },
      })
    } finally {
      // After the automation's own stop: what it wrote on the way out went first.
      runtime.guard.close(runtime.host.clock)
      runtime.errors.flush()
    }
  }
}
