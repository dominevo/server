/**
 * The hub's side of a download: asks a node to fetch a model, once per node and model however many
 * ask.
 *
 * The node downloads the files itself and owns the rules (fit, digest, waiting after a failure).
 * Here is only who may start one: a profile that was saved or switched on, a model that was used, an
 * administrator.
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

export interface ModelPreparerDeps {
  readonly runtime: Pick<RuntimeClient, 'installModel' | 'needsUpdate'>
  readonly logger: IScopedLogger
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
    const started = this.askNode(nodeId, model).finally(() => this.running.delete(key))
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

  private async askNode(nodeId: string, model: ManagedModelRef): Promise<AiModelPreparation> {
    try {
      const outcome = await this.deps.runtime.installModel(nodeId, model)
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
