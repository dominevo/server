/** Doubles for the node side of the models: what a node says of itself, and its files. */
import { DEFAULT_MODELS_KEEP_FREE_BYTES, type ModelRooms } from '@dominevo/types/node'
import type { AiNodeFacts, ManagedModelRef } from '@dominevo/types'
import type { NodePreparations } from '../../runtime/runtime-provider.js'

/** A machine every built-in model fits, whatever the machine the test runs on. */
export function roomyNode(overrides: Partial<AiNodeFacts> = {}): AiNodeFacts {
  return {
    nodeId: 'agent-1',
    platform: 'linux',
    arch: 'x64',
    totalRamBytes: 64_000_000_000,
    availableRamBytes: 64_000_000_000,
    freeDiskBytes: 500_000_000_000,
    totalDiskBytes: 1_000_000_000_000,
    accelerators: ['cpu'],
    engines: [{ engine: 'llama-cpp', source: 'managed' }],
    ...overrides,
  }
}

export interface FakePreparations {
  readonly preparations: NodePreparations
  readonly removed: string[]
  readonly installed: ManagedModelRef[]
}

/** Every model is on the node, unless a test says otherwise. */
export function fakePreparations(overrides: Partial<NodePreparations> = {}): FakePreparations {
  const removed: string[] = []
  const installed: ManagedModelRef[] = []
  const preparations: NodePreparations = {
    state: () => ({ state: 'ready' }),
    forUse: async () => ({ state: 'ready' }),
    install: async (model) => {
      installed.push(model)
      return { state: 'ready' }
    },
    remove: async (file) => {
      removed.push(file)
    },
    current: () => null,
    lastFailure: () => undefined,
    adopt: async () => undefined,
    ...overrides,
  }
  return { preparations, removed, installed }
}

/** The disk of the models: `freeBytes` of it free (`null` = unreadable), under the given limit. */
export const roomsOf = (
  freeBytes: number | null,
  keepFreeBytes: number = DEFAULT_MODELS_KEEP_FREE_BYTES,
): Pick<ModelRooms, 'disk' | 'keepFreeBytes'> => ({
  disk: async () => (freeBytes === null ? null : { freeBytes, totalBytes: null }),
  keepFreeBytes: async () => keepFreeBytes,
})
