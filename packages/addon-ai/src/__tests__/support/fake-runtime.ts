/**
 * One full `RuntimeClient` fake for the hub-side specs. Every verb answers a
 * harmless default and records what reached it; a spec overrides only the
 * verbs its assertion is about, so adding a verb to the seam is one edit here
 * rather than one per spec.
 */
import type {
  AiEngineRuntimeAppleCompleteInput,
  AiEngineRuntimeCompleteInput,
  AppleFmAvailability,
  LlmGenerateResult,
} from '@dominevo/types'
import type { RuntimeClient } from '../../provider.js'

export const OK_RESULT: LlmGenerateResult = {
  ok: true,
  text: 'local',
  model: 'q',
  usage: { inputTokens: 2, outputTokens: 1 },
  truncated: false,
  latencyMs: 3,
}

export interface RuntimeCalls {
  readonly complete: Array<{ nodeId: string; input: AiEngineRuntimeCompleteInput }>
  readonly completeApple: Array<{ nodeId: string; input: AiEngineRuntimeAppleCompleteInput }>
  readonly cancel: Array<{ nodeId: string; requestId: string }>
  readonly appleAvailability: string[]
}

export interface FakeRuntimeHandle {
  readonly runtime: RuntimeClient
  readonly calls: RuntimeCalls
}

export function fakeRuntimeClient(overrides: Partial<RuntimeClient> = {}): FakeRuntimeHandle {
  const calls: RuntimeCalls = { complete: [], completeApple: [], cancel: [], appleAvailability: [] }
  const available: AppleFmAvailability = {
    state: 'available',
    osVersion: '26.3.1',
    contextSize: 4096,
    languages: ['it-IT'],
    imageInput: false,
  }
  const runtime: RuntimeClient = {
    complete: async (nodeId, input) => {
      calls.complete.push({ nodeId, input })
      return OK_RESULT
    },
    completeApple: async (nodeId, input) => {
      calls.completeApple.push({ nodeId, input })
      return { ...OK_RESULT, model: 'apple-system' }
    },
    cancel: async (nodeId, requestId) => {
      calls.cancel.push({ nodeId, requestId })
    },
    appleAvailability: async (nodeId) => {
      calls.appleAvailability.push(nodeId)
      return available
    },
    ensureStarted: async (nodeId) => ({ nodeId, state: 'ready', crashesInWindow: 0 }),
    stopRuntime: async () => undefined,
    status: async (nodeId) => ({ nodeId, state: 'ready', crashesInWindow: 0 }),
    facts: async (nodeId) => ({
      nodeId,
      platform: 'linux',
      arch: 'x64',
      totalRamBytes: 32_000_000_000,
      availableRamBytes: 32_000_000_000,
      freeDiskBytes: 500_000_000_000,
      totalDiskBytes: 1_000_000_000_000,
      accelerators: ['cpu'],
      engines: [{ engine: 'llama-cpp', source: 'managed' }],
    }),
    modelState: async () => ({ state: 'ready' }),
    installModel: async () => ({ state: 'ready' }),
    deleteModel: async () => undefined,
    listLocalModels: async () => [],
    getDiskUsage: async (nodeId) => ({ nodeId, modelsBytes: 0 }),
    listRuntimeNodes: async () => ({ current: ['agent-1'], outdated: [] }),
    needsUpdate: async () => false,
    listRegisteredRuntimeNodeIds: async () => ['agent-1', 'mac'],
    ...overrides,
  }
  return { runtime, calls }
}
