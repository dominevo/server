/**
 * The hub's `ai-engines` provider: the engines and models of the house, over each node's
 * `ai-engine-runtime`. Administrators only; nothing here generates.
 */
import * as path from 'node:path'
import type {
  AiEngineRuntimeNode,
  AiModelUser,
  IAiEnginesProvider,
  IScopedLogger,
  ManagedModel,
  ManagedRuntimeConfig,
} from '@dominevo/types'
import type { AppleNodeView } from '../apple-profile.js'
import { managedRuntimeOf } from '../kinds/provider-config.js'
import type { ProfileStore } from '../profile-store.js'
import type { RuntimeClient } from '../provider.js'
import { resolveHfReference } from '../runtime/hf-ref.js'
import { refUsesFile } from '../runtime/model-plan.js'
import type { ModelPreparer } from './model-preparer.js'
import { catalogOfNode } from './node-catalog.js'

export interface EnginesProviderDeps {
  readonly store: Pick<ProfileStore, 'list' | 'getById'>
  readonly catalog: readonly ManagedModel[]
  readonly logger: IScopedLogger
  /** Both absent where no node can be asked. */
  readonly runtime?: RuntimeClient
  readonly preparer?: Pick<ModelPreparer, 'install'>
  /** The hub's mirror of each node's Apple availability. */
  readonly appleNodes?: AppleNodeView
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function createEnginesProvider(deps: EnginesProviderDeps): IAiEnginesProvider {
  function requireRuntime(): RuntimeClient {
    if (deps.runtime === undefined) throw new Error('ai-engine-runtime client not wired')
    return deps.runtime
  }

  async function managedConfigOf(profileId: string): Promise<ManagedRuntimeConfig> {
    const profile = await deps.store.getById(profileId)
    if (profile === null) throw new Error(`profile "${profileId}" not found`)
    const managed = managedRuntimeOf(profile)
    if (managed === null) throw new Error(`profile "${profileId}" is not a managed-local profile`)
    return managed
  }

  /** The enabled profiles that run on this file of this node. */
  async function usersOf(nodeId: string, file: string): Promise<AiModelUser[]> {
    return (await deps.store.list()).flatMap((profile) => {
      const managed = profile.enabled ? managedRuntimeOf(profile) : null
      return managed !== null && managed.nodeId === nodeId && refUsesFile(managed.model, file)
        ? [{ profileId: profile.id, name: profile.name }]
        : []
    })
  }

  return {
    listModelCatalog: async ({ targetNodeId: nodeId }) => {
      const runtime = requireRuntime()
      try {
        const [facts, installed] = await Promise.all([
          runtime.facts(nodeId),
          runtime.listLocalModels(nodeId),
        ])
        return { status: 'ok', facts, models: catalogOfNode(deps.catalog, facts, installed) }
      } catch (err) {
        return { status: 'not-reachable', nodeId, error: messageOf(err) }
      }
    },

    listRuntimeNodes: async () => {
      const runtime = requireRuntime()
      const nodeIds = await runtime.listRuntimeNodeIds()
      const nodes = await Promise.all(
        nodeIds.map(async (nodeId): Promise<AiEngineRuntimeNode> => {
          const [statusRes, diskRes, appleRes] = await Promise.allSettled([
            runtime.status(nodeId),
            runtime.getDiskUsage(nodeId),
            runtime.appleAvailability(nodeId),
          ])
          // This page asks every node anyway; its answer keeps the mirror warm.
          if (appleRes.status === 'fulfilled') deps.appleNodes?.observe(nodeId, appleRes.value)
          if (statusRes.status === 'rejected') {
            return {
              nodeId,
              reachable: false,
              error:
                statusRes.reason instanceof Error
                  ? statusRes.reason.message
                  : String(statusRes.reason),
            }
          }
          return {
            nodeId,
            reachable: true,
            status: statusRes.value,
            ...(diskRes.status === 'fulfilled' ? { disk: diskRes.value } : {}),
            // A node that did not answer carries no `apple`: unknown, not absent.
            ...(appleRes.status === 'fulfilled' ? { apple: appleRes.value } : {}),
          }
        }),
      )
      return nodes
    },

    listNodeModels: ({ targetNodeId }) => requireRuntime().listLocalModels(targetNodeId),

    /**
     * Hugging Face reference → a pinned `ManagedModelRef`, on the HUB.
     *
     * Never throws: a refusal ("this repo has 24 quantizations", "this is
     * gated", "23 GB is over the ceiling") is an ANSWER the operator has to
     * read and act on, and turning it into a tRPC error would reduce all of
     * them to a red toast with no candidate list and no override.
     */
    resolveModelRef: async ({ ref, maxBytes }) => {
      // Anonymous: Dominevo never sends a Hugging Face credential.
      const outcome = await resolveHfReference(ref, {
        ...(maxBytes !== undefined ? { maxBytes } : {}),
      })
      if (!outcome.ok) {
        deps.logger.info('llm model reference refused', {
          meta: { ref, code: outcome.error.code },
        })
        return {
          ok: false,
          code: outcome.error.code,
          message: outcome.error.message,
          ...(outcome.error.candidates !== undefined
            ? { candidates: [...outcome.error.candidates] }
            : {}),
          // `too-large` is the only refusal the operator can overrule, and it
          // is the only one that carries the number to overrule it WITH.
          ...(outcome.error.requiredBytes !== undefined
            ? { requiredBytes: outcome.error.requiredBytes }
            : {}),
        }
      }
      const { resolution } = outcome
      deps.logger.info('llm model reference resolved', {
        meta: {
          ref,
          repo: resolution.repo,
          quantization: resolution.quantization,
          purpose: resolution.purpose,
          totalBytes: resolution.totalBytes,
        },
      })
      return {
        ok: true,
        model: {
          kind: 'url',
          url: resolution.main.url,
          ...(resolution.main.sha256 !== undefined ? { sha256: resolution.main.sha256 } : {}),
          label: resolution.label,
          sizeBytes: resolution.main.sizeBytes,
          extraFiles: resolution.extras.map((e) => ({
            url: e.url,
            filename: e.filename,
            sizeBytes: e.sizeBytes,
            ...(e.sha256 !== undefined ? { sha256: e.sha256 } : {}),
          })),
        },
        label: resolution.label,
        repo: resolution.repo,
        quantization: resolution.quantization,
        purpose: resolution.purpose,
        totalBytes: resolution.totalBytes,
        extraFilenames: resolution.extras.map((e) => e.filename),
      }
    },

    installModel: async ({ targetNodeId, model }) => {
      if (deps.preparer === undefined) throw new Error('ai-engine-runtime client not wired')
      return deps.preparer.install(targetNodeId, model)
    },

    deleteModel: async ({ targetNodeId: nodeId, file, confirm }) => {
      const runtime = requireRuntime()
      const profiles = await usersOf(nodeId, file)
      if (profiles.length > 0 && confirm !== true) return { status: 'in-use', profiles }
      if (confirm === true) {
        // Confirmed, so a model that is loaded is stopped first: the node refuses to remove it.
        const { modelPath } = await runtime.status(nodeId)
        if (modelPath !== undefined && path.basename(modelPath) === file) {
          await runtime.stopRuntime(nodeId)
        }
      }
      await runtime.deleteModel(nodeId, file)
      deps.logger.info('model removed', {
        meta: { nodeId, file, profileIds: profiles.map(({ profileId }) => profileId) },
      })
      return { status: 'removed' }
    },

    getRuntimeStatus: async ({ profileId }) => {
      const { nodeId } = await managedConfigOf(profileId)
      return requireRuntime().status(nodeId)
    },

    startRuntime: async ({ profileId }) => {
      const managed = await managedConfigOf(profileId)
      return requireRuntime().ensureStarted(managed.nodeId, managed)
    },

    stopRuntime: async ({ profileId }) => {
      const { nodeId } = await managedConfigOf(profileId)
      await requireRuntime().stopRuntime(nodeId)
    },
  }
}

/**
 * At the start of the hub: warm up the engines of the profiles that ask for it. One whose model is
 * not on its node is left alone, because nobody saved or used it: it may have been removed.
 */
export async function autoStartEngines(
  deps: Pick<EnginesProviderDeps, 'store' | 'logger'> & { readonly runtime: RuntimeClient },
): Promise<void> {
  for (const profile of await deps.store.list()) {
    const managed = profile.enabled ? managedRuntimeOf(profile) : null
    if (managed === null || !managed.autoStart) continue
    const meta = { profileId: profile.id, nodeId: managed.nodeId }
    try {
      const { state } = await deps.runtime.modelState(managed.nodeId, managed.model)
      if (state === 'ready') await deps.runtime.ensureStarted(managed.nodeId, managed)
      else
        deps.logger.info('engine not started with the hub: its model is not ready', {
          meta: { ...meta, state },
        })
    } catch (err) {
      deps.logger.warn('engine not started with the hub', {
        meta: { ...meta, error: messageOf(err) },
      })
    }
  }
}
