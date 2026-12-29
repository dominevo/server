/**
 * The hub's side of a download: asks a node to fetch a model, once per node and model however many
 * ask, and passes the files on itself when the node has no way out to the internet.
 *
 * The node owns the rules (fit, digest, waiting after a failure). Here is only who may start one: a
 * profile that was saved or switched on, a model that was used, an administrator.
 */
import type {
  AiModelPreparation,
  IScopedLogger,
  LlmProfile,
  ManagedModelRef,
} from '@dominevo/types'
import { managedRuntimeOf } from '../kinds/provider-config.js'
import type { RuntimeClient } from '../provider.js'
import { planOf } from '../runtime/model-plan.js'

const HUB_NODE_ID = 'hub'

/** What the hub could not send, because it does not have it. */
export interface RelayOutcome {
  readonly missingFiles: readonly string[]
}

/** Sends a model the hub has to a node that could not fetch it. `skipFiles`: the node has them. */
export type DistributeModel = (
  nodeId: string,
  model: ManagedModelRef,
  skipFiles: readonly string[],
) => Promise<RelayOutcome>

export interface ModelPreparerDeps {
  readonly runtime: Pick<
    RuntimeClient,
    'installModel' | 'modelState' | 'listLocalModels' | 'needsUpdate'
  >
  readonly logger: IScopedLogger
  readonly distributeModel?: DistributeModel
}

/** What the provider and the instances need of it. */
export type ModelStarter = Pick<ModelPreparer, 'prepare' | 'prepareProfile' | 'isRunning'>

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

function keyOf(nodeId: string, model: ManagedModelRef): string {
  return `${nodeId}\u0000${planOf(model)?.modelId ?? JSON.stringify(model)}`
}

export class ModelPreparer {
  private readonly running = new Map<string, Promise<AiModelPreparation>>()

  constructor(private readonly deps: ModelPreparerDeps) {}

  isRunning(nodeId: string, model: ManagedModelRef): boolean {
    return this.running.has(keyOf(nodeId, model))
  }

  /** Fetch a model to a node and wait for the outcome. Never rejects. */
  install(nodeId: string, model: ManagedModelRef): Promise<AiModelPreparation> {
    const key = keyOf(nodeId, model)
    const existing = this.running.get(key)
    if (existing !== undefined) return existing
    const started = this.run(nodeId, model).finally(() => this.running.delete(key))
    this.running.set(key, started)
    return started
  }

  /** The same in the background: whoever saves or uses a model does not wait for its files. */
  prepare(nodeId: string, model: ManagedModelRef): void {
    void this.install(nodeId, model)
  }

  /** The model of an enabled profile that runs on a node; anything else has nothing to fetch. */
  prepareProfile(profile: LlmProfile): void {
    const managed = profile.enabled ? managedRuntimeOf(profile) : null
    if (managed !== null) this.prepare(managed.nodeId, managed.model)
  }

  private async run(nodeId: string, model: ManagedModelRef): Promise<AiModelPreparation> {
    const outcome = await this.askNode(nodeId, model, false)
    const { distributeModel, logger } = this.deps
    const cutOff =
      outcome.state === 'failed' && (outcome.reason === 'network' || outcome.reason === 'http')
    if (!cutOff || distributeModel === undefined || nodeId === HUB_NODE_ID) return outcome
    logger.warn('the node could not fetch the model; the hub sends it', {
      meta: { nodeId, reason: outcome.reason, error: outcome.message },
    })
    try {
      // The hub's own copy may still have the names of an earlier version: looking at it renames it.
      await this.deps.runtime.modelState(HUB_NODE_ID, model)
      const { missingFiles } = await distributeModel(
        nodeId,
        model,
        await this.filesOnNode(nodeId, model),
      )
      if (missingFiles.length > 0) {
        logger.warn('the hub does not have every file of the model either', {
          meta: { nodeId, model: planOf(model)?.modelId, missingFiles },
        })
      }
    } catch (err) {
      // The hub may not have the model either: what the node said is the reason worth reading.
      logger.warn('the hub could not send the model to the node', {
        meta: { nodeId, error: messageOf(err) },
      })
      return outcome
    }
    return this.askNode(nodeId, model, true)
  }

  /** The files of the model the node already has whole, by the only sign the hub sees: their size. */
  private async filesOnNode(nodeId: string, model: ManagedModelRef): Promise<string[]> {
    const installed = await this.deps.runtime.listLocalModels(nodeId)
    return (planOf(model)?.files ?? []).flatMap(({ filename, sizeBytes }) =>
      installed.some((file) => file.file === filename && file.sizeBytes === sizeBytes)
        ? [filename]
        : [],
    )
  }

  private async askNode(
    nodeId: string,
    model: ManagedModelRef,
    verifyExisting: boolean,
  ): Promise<AiModelPreparation> {
    try {
      const outcome = await this.deps.runtime.installModel(nodeId, model, verifyExisting)
      if (outcome.state !== 'ready') {
        this.deps.logger.warn('a model is not ready on its node', {
          meta: { nodeId, model: planOf(model)?.modelId, ...outcome },
        })
      }
      return outcome
    } catch (err) {
      const outdated = await this.deps.runtime.needsUpdate(nodeId).catch(() => false)
      const message = outdated
        ? `node "${nodeId}" needs an update before it can be asked for a model`
        : `node "${nodeId}" did not answer: ${messageOf(err)}`
      this.deps.logger.warn('a model could not be prepared', {
        meta: { nodeId, outdated, error: messageOf(err) },
      })
      const reason = outdated ? 'node-outdated' : 'error'
      return { state: 'failed', reason, message, retryAfterMs: 0 }
    }
  }
}
