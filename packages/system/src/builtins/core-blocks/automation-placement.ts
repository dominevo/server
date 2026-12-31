/**
 * Where a block runs (D1339): the shared automation host, or a process of its own. Read from
 * declared facts only: the recipe the code carries, its fingerprint, its step kinds, the cluster
 * setting and whether the host can run at all.
 */
import {
  AUTOMATION_HOST_RUNNER_ID,
  type AutomationRecipe,
  type CoreBlock,
  codeFingerprint,
  coreBlockSourceKind,
  errMsg,
  findRecipeLiteralJson,
  type IScopedLogger,
  readRecipeLiteral,
} from '@dominevo/types'
import { isGeneratedCode } from './automation-template-instances.js'
import type { BlockRunnerSnapshot, BlockRunnerState } from './block-supervisor.js'

/** Written on a block that runs in a process of its own because the host gave up. */
export const HOST_FAILED_NOTE =
  'the shared automation host failed — this automation runs in a process of its own'

/**
 * The recipe the host would interpret, or null: the block is not an automation made in the app, was
 * edited by hand, has a second file of its own, or has a "Run code" step.
 */
export function hostedRecipeOf(block: CoreBlock): AutomationRecipe | null {
  if (coreBlockSourceKind(block) !== 'code') return null
  if (block.files !== undefined && Object.keys(block.files).length > 1) return null
  const read = readRecipeLiteral(block.code)
  if (read.status !== 'recipe') return null
  const untouched =
    block.generatedHash === codeFingerprint(block.code) || isGeneratedCode(block.code, read.recipe)
  if (!untouched) return null
  return read.recipe.actions.some((action) => action.kind === 'code') ? null : read.recipe
}

/**
 * Whether the host may have been given this block: its code carries a recipe, and no "Run code"
 * step, which the host never runs.
 */
export function couldHaveBeenHosted(block: CoreBlock): boolean {
  if (coreBlockSourceKind(block) !== 'code' || findRecipeLiteralJson(block.code) === null) {
    return false
  }
  const read = readRecipeLiteral(block.code)
  return read.status !== 'recipe' || !read.recipe.actions.some((action) => action.kind === 'code')
}

export interface AutomationPlacementDeps {
  /** The cluster setting; rejects when it cannot be read. */
  readonly enabled: () => Promise<boolean>
  /** False on a node that has no door to the host. */
  readonly available: boolean
  readonly logger: IScopedLogger
}

export class AutomationPlacement {
  /** The setting as last read. On until a read says otherwise, which is its default. */
  private enabled = true
  private inForce = false
  private runnerState: BlockRunnerState | undefined
  /** True while the host keeps not answering: every automation has its own process. */
  private fallback = false
  /** Recipes by stored row: the store replaces the object on every write. */
  private readonly recipes = new WeakMap<CoreBlock, { readonly recipe: AutomationRecipe | null }>()

  constructor(private readonly deps: AutomationPlacementDeps) {}

  /** False on a node with no host: there is nothing to read. */
  get available(): boolean {
    return this.deps.available
  }

  /**
   * The setting as stored now, not yet in force: the launch plan puts it in force with
   * {@link use}, in the same turn it is made. A failed read changes nothing (D49).
   */
  async read(): Promise<boolean> {
    if (!this.deps.available) return this.enabled
    try {
      return await this.deps.enabled()
    } catch (err: unknown) {
      this.deps.logger.warn('the shared automation host setting could not be read', {
        meta: { error: errMsg(err), kept: this.enabled },
      })
      return this.enabled
    }
  }

  use(enabled: boolean): void {
    this.enabled = enabled
    this.inForce = true
  }

  /** False before the first launch plan: nothing is sent to the host, or withdrawn, until then. */
  get planned(): boolean {
    return this.inForce
  }

  noteRunners(runners: readonly BlockRunnerSnapshot[]): void {
    this.runnerState = runners.find((r) => r.name === AUTOMATION_HOST_RUNNER_ID)?.state
  }

  /** The supervisor gave up on the host (breaker or refusal): nothing is placed on it. */
  get hostFailed(): boolean {
    return this.runnerState === 'failed' || this.runnerState === 'refused'
  }

  setFallback(on: boolean): void {
    this.fallback = on
  }

  /** False while nothing at all is placed on the host. */
  get placing(): boolean {
    return this.deps.available && this.enabled && !this.hostFailed && !this.fallback
  }

  /** A host process that is up is the only one that can be holding runtimes. */
  get hostMayBeRunningBlocks(): boolean {
    return this.runnerState === 'running' || this.runnerState === 'stopping'
  }

  /** The host's process is up and can take a block over now. */
  get hostUp(): boolean {
    return this.runnerState === 'running'
  }

  recipeOf(block: CoreBlock): AutomationRecipe | null {
    const known = this.recipes.get(block)
    if (known !== undefined) return known.recipe
    const recipe = hostedRecipeOf(block)
    this.recipes.set(block, { recipe })
    return recipe
  }

  isHosted(block: CoreBlock): boolean {
    return this.placing && this.recipeOf(block) !== null
  }

  /** Why an eligible block runs on its own, when that is something to tell. */
  noteFor(block: CoreBlock): string | undefined {
    const gaveUp = this.hostFailed || this.fallback
    return this.deps.available && this.enabled && gaveUp && this.recipeOf(block) !== null
      ? HOST_FAILED_NOTE
      : undefined
  }
}
