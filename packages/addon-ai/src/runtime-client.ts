/**
 * `RuntimeClient` over the cap plane — every verb pins the target node with
 * `nodePin(nodeId)` (transport-level, never a hand-rolled routing field). The
 * CapRouteResolver classifies the pin into hub-local-uds / remote-moleculer /
 * agent-child-forward transparently (spec §4.1; the model-studio cross-node
 * convert precedent). Node enumeration is the `nodes.topology` roster filtered
 * to nodes advertising the `ai-engine-runtime` cap — never a shadow registry.
 */
import {
  type AiEngineRuntimeAppleCompleteInput,
  type AiEngineRuntimeCompleteInput,
  type AiEngineRuntimeDiskUsage,
  type AiEngineRuntimeStatus,
  type AiModelPreparation,
  type AiNodeFacts,
  type AppleFmAvailability,
  type LlmGenerateResult,
  type LlmNodeModel,
  type ManagedModelRef,
  type ManagedRuntimeConfig,
  nodePin,
} from '@dominevo/types'
import type { RuntimeClient } from './provider.js'

interface PinOpts {
  readonly context: Readonly<Record<string, string>>
}

interface TopologyAddon {
  readonly capabilities: readonly string[]
}
/** The slice of the registry's `CapabilityInfo` this client reads. */
interface RegisteredCapability {
  readonly perNode?: readonly { readonly nodeId: string }[]
}
interface TopologyNode {
  readonly id: string
  readonly addons: readonly TopologyAddon[]
}

/** The narrow slice of `AddonApi` the runtime client uses. `ctx.api` (the full
 *  tRPC client) satisfies this structurally. */
export interface RuntimeApi {
  readonly aiEngineRuntime: {
    readonly complete: {
      mutate(input: AiEngineRuntimeCompleteInput, opts?: PinOpts): Promise<LlmGenerateResult>
    }
    readonly completeApple: {
      mutate(input: AiEngineRuntimeAppleCompleteInput, opts?: PinOpts): Promise<LlmGenerateResult>
    }
    readonly cancel: { mutate(input: { requestId: string }, opts?: PinOpts): Promise<void> }
    readonly appleAvailability: {
      query(input: Record<never, never>, opts?: PinOpts): Promise<AppleFmAvailability>
    }
    readonly ensureStarted: {
      mutate(
        input: { runtime: ManagedRuntimeConfig },
        opts?: PinOpts,
      ): Promise<AiEngineRuntimeStatus>
    }
    readonly stop: { mutate(input: Record<never, never>, opts?: PinOpts): Promise<void> }
    readonly status: {
      query(input: Record<never, never>, opts?: PinOpts): Promise<AiEngineRuntimeStatus>
    }
    readonly installModel: {
      mutate(
        input: { model: ManagedModelRef; verifyExisting?: boolean },
        opts?: PinOpts,
      ): Promise<AiModelPreparation>
    }
    readonly facts: { query(input: Record<never, never>, opts?: PinOpts): Promise<AiNodeFacts> }
    readonly modelState: {
      query(input: { model: ManagedModelRef }, opts?: PinOpts): Promise<AiModelPreparation>
    }
    readonly deleteModel: { mutate(input: { file: string }, opts?: PinOpts): Promise<void> }
    readonly listLocalModels: {
      query(input: Record<never, never>, opts?: PinOpts): Promise<LlmNodeModel[]>
    }
    readonly getDiskUsage: {
      query(input: Record<never, never>, opts?: PinOpts): Promise<AiEngineRuntimeDiskUsage>
    }
  }
  readonly nodes: {
    readonly topology: { query(): Promise<readonly TopologyNode[]> }
  }
  readonly capabilities: {
    readonly getCapability: {
      query(input: { name: string }): Promise<RegisteredCapability | null>
    }
  }
}

const AI_ENGINE_RUNTIME_CAP = 'ai-engine-runtime'

export function createRuntimeClient(api: RuntimeApi): RuntimeClient {
  return {
    complete: (nodeId, input) => api.aiEngineRuntime.complete.mutate(input, nodePin(nodeId)),
    completeApple: (nodeId, input) =>
      api.aiEngineRuntime.completeApple.mutate(input, nodePin(nodeId)),
    cancel: (nodeId, requestId) =>
      api.aiEngineRuntime.cancel.mutate({ requestId }, nodePin(nodeId)),
    appleAvailability: (nodeId) => api.aiEngineRuntime.appleAvailability.query({}, nodePin(nodeId)),
    ensureStarted: (nodeId, runtime) =>
      api.aiEngineRuntime.ensureStarted.mutate({ runtime }, nodePin(nodeId)),
    stopRuntime: (nodeId) => api.aiEngineRuntime.stop.mutate({}, nodePin(nodeId)),
    status: (nodeId) => api.aiEngineRuntime.status.query({}, nodePin(nodeId)),
    facts: (nodeId) => api.aiEngineRuntime.facts.query({}, nodePin(nodeId)),
    modelState: (nodeId, model) => api.aiEngineRuntime.modelState.query({ model }, nodePin(nodeId)),
    installModel: (nodeId, model, verifyExisting) =>
      api.aiEngineRuntime.installModel.mutate({ model, verifyExisting }, nodePin(nodeId)),
    deleteModel: (nodeId, file) =>
      api.aiEngineRuntime.deleteModel.mutate({ file }, nodePin(nodeId)),
    listLocalModels: (nodeId) => api.aiEngineRuntime.listLocalModels.query({}, nodePin(nodeId)),
    getDiskUsage: (nodeId) => api.aiEngineRuntime.getDiskUsage.query({}, nodePin(nodeId)),
    listRegisteredRuntimeNodeIds: async () => {
      const info = await api.capabilities.getCapability.query({ name: AI_ENGINE_RUNTIME_CAP })
      // No entry is "no answer", not "no nodes": an empty list here would
      // declare every Apple node offline on a registry that is still booting.
      if (info === null || info.perNode === undefined) return null
      return info.perNode.map((n) => n.nodeId)
    },
    listRuntimeNodeIds: async () => {
      const topology = await api.nodes.topology.query()
      const ids = new Set<string>()
      for (const node of topology) {
        if (node.addons.some((a) => a.capabilities.includes(AI_ENGINE_RUNTIME_CAP))) {
          ids.add(node.id)
        }
      }
      return [...ids]
    },
  }
}
