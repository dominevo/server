/** `ai-engines`: the engines and models of the house, over each node's runtime. */
import type { ManagedModelRef } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AutoStart } from '../engines/auto-start.js'
import { createEnginesProvider, type EnginesProviderDeps } from '../engines/engines-provider.js'
import { ModelPreparer } from '../engines/model-preparer.js'
import type { RuntimeClient } from '../provider.js'
import { catalogById, LLM_MODEL_CATALOG } from '../runtime/llm-model-catalog.js'
import { fakeRuntimeClient } from './support/fake-runtime.js'
import { createTestLogger } from './support/logger.js'
import { roomyNode } from './support/node-models.js'
import { makeProfile } from './support/profile.js'

const MODEL_ID = 'llm-qwen3-vl-2b-instruct-q4'
const MODEL: ManagedModelRef = { kind: 'catalog', catalogId: MODEL_ID }
const [WEIGHTS = '', PROJECTOR = ''] =
  catalogById(MODEL_ID)?.meta.builds[0]?.files.map(({ filename }) => filename) ?? []

function managed(id: string, overrides: Record<string, unknown> = {}, nodeId = 'agent-1') {
  return makeProfile({
    id,
    name: `Profile ${id}`,
    kind: 'managed-local',
    runtime: {
      nodeId,
      engine: 'llama-cpp',
      model: MODEL,
      contextSize: 4096,
      gpuLayers: 0,
      autoStart: true,
    },
    ...overrides,
  })
}

function world(
  profiles: readonly ReturnType<typeof makeProfile>[] = [],
  overrides: Partial<RuntimeClient> = {},
) {
  const deleted: string[] = []
  const stopped: string[] = []
  const started: string[] = []
  const { runtime } = fakeRuntimeClient({
    deleteModel: async (_nodeId, file) => {
      deleted.push(file)
    },
    stopRuntime: async (nodeId) => {
      stopped.push(nodeId)
    },
    ensureStarted: async (nodeId, { model }) => {
      started.push(model.kind)
      return { nodeId, state: 'ready', crashesInWindow: 0 }
    },
    ...overrides,
  })
  const { logger } = createTestLogger()
  const store: EnginesProviderDeps['store'] = {
    list: async () => [...profiles],
    getById: async (id) => profiles.find((profile) => profile.id === id) ?? null,
  }
  const engines = createEnginesProvider({
    store,
    catalog: LLM_MODEL_CATALOG.map(({ meta }) => meta),
    logger,
    runtime,
    preparer: new ModelPreparer({ runtime, logger }),
  })
  return { engines, deleted, stopped, started, runtime, store, logger }
}

describe('listModelCatalog', () => {
  it('answers for one node: its facts, and every model with its fit and mark', async () => {
    const answer = await world().engines.listModelCatalog({ targetNodeId: 'agent-1' })
    if (answer.status !== 'ok') throw new Error(answer.status)
    expect(answer.facts.nodeId).toBe('agent-1')
    expect(answer.models).toHaveLength(LLM_MODEL_CATALOG.length)
    expect(answer.models.some(({ recommendedFor }) => recommendedFor.includes('chat'))).toBe(true)
  })

  it('a node that does not answer is said to be out of reach', async () => {
    const { engines } = world([], {
      facts: async () => {
        throw new Error('offline')
      },
    })
    expect(await engines.listModelCatalog({ targetNodeId: 'gone' })).toEqual({
      status: 'not-reachable',
      nodeId: 'gone',
      error: 'offline',
    })
  })

  it('a node from before it could be asked is said to need its update', async () => {
    const { engines } = world([], {
      facts: async () => {
        throw new Error('no provider')
      },
      needsUpdate: async (nodeId) => nodeId === 'old',
    })
    expect(await engines.listModelCatalog({ targetNodeId: 'old' })).toEqual({
      status: 'needs-update',
      nodeId: 'old',
    })
  })

  it('the model that is running fits a node it left no memory on', async () => {
    const { engines } = world([], {
      facts: async (nodeId) => roomyNode({ nodeId, availableRamBytes: 1 }),
      status: async (nodeId) => ({
        nodeId,
        state: 'ready',
        crashesInWindow: 0,
        modelId: MODEL_ID,
      }),
    })
    const answer = await engines.listModelCatalog({ targetNodeId: 'agent-1' })
    if (answer.status !== 'ok') throw new Error(answer.status)
    const fitting = answer.models.filter(({ builds }) => builds.some(({ fit }) => fit.fits))
    expect(fitting.map(({ id }) => id)).toEqual([MODEL_ID])
  })
})

describe('listRuntimeNodes', () => {
  it('a node that does not answer is listed, not reachable', async () => {
    const { engines } = world([], {
      listRuntimeNodes: async () => ({
        current: ['agent-1', 'agent-bad'],
        outdated: ['agent-old'],
      }),
      status: async (nodeId) => {
        if (nodeId === 'agent-bad') throw new Error('unreachable')
        return { nodeId, state: 'ready', crashesInWindow: 0 }
      },
    })
    const nodes = await engines.listRuntimeNodes({})
    expect(nodes.map((node) => [node.nodeId, node.reachable, node.needsUpdate])).toEqual([
      ['agent-1', true, undefined],
      ['agent-bad', false, undefined],
      ['agent-old', false, true],
    ])
  })
})

describe('deleteModel', () => {
  const users = [
    managed('a'),
    managed('off', { enabled: false }),
    managed('elsewhere', {}, 'agent-2'),
  ]

  it.each([
    WEIGHTS,
    PROJECTOR,
  ])('names the enabled profiles of that node that run on %s and removes nothing', async (file) => {
    const w = world(users)
    expect(await w.engines.deleteModel({ targetNodeId: 'agent-1', file })).toEqual({
      status: 'in-use',
      profiles: [{ profileId: 'a', name: 'Profile a' }],
    })
    expect(w.deleted).toEqual([])
  })

  it('confirmed, stops the engine that holds the file and removes it', async () => {
    const w = world(users, {
      status: async (nodeId) => ({
        nodeId,
        state: 'ready',
        crashesInWindow: 0,
        modelPath: `/data/models/${WEIGHTS}`,
      }),
    })
    const outcome = await w.engines.deleteModel({
      targetNodeId: 'agent-1',
      file: WEIGHTS,
      confirm: true,
    })
    expect(outcome).toEqual({ status: 'removed' })
    expect(w.stopped).toEqual(['agent-1'])
    expect(w.deleted).toEqual([WEIGHTS])
  })

  it('a file nobody uses goes at once, and no engine is stopped', async () => {
    const w = world(users)
    expect(await w.engines.deleteModel({ targetNodeId: 'agent-1', file: 'other.gguf' })).toEqual({
      status: 'removed',
    })
    expect(w.stopped).toEqual([])
    expect(w.deleted).toEqual(['other.gguf'])
  })
})

describe('the engine of a profile', () => {
  it('is started and stopped on its node; a profile that has none is an error', async () => {
    const w = world([managed('a'), makeProfile({ id: 'cloud' })])
    expect(await w.engines.startRuntime({ profileId: 'a' })).toMatchObject({ state: 'ready' })
    await w.engines.stopRuntime({ profileId: 'a' })
    expect(w.stopped).toEqual(['agent-1'])
    await expect(w.engines.startRuntime({ profileId: 'cloud' })).rejects.toThrow(/managed-local/)
    await expect(w.engines.getRuntimeStatus({ profileId: 'none' })).rejects.toThrow(/not found/)
  })
})

describe('at the start of the hub', () => {
  it('an engine whose model is on its node is started', async () => {
    const w = world([managed('a'), managed('off', { enabled: false })])
    await new AutoStart(w).start()
    expect(w.started).toHaveLength(1)
  })

  it('a model that was removed is not fetched again', async () => {
    const w = world([managed('a')], { modelState: async () => ({ state: 'missing' }) })
    await new AutoStart(w).start()
    expect(w.started).toEqual([])
  })

  it('one whose node did not answer is started when the node appears, once', async () => {
    let up = false
    const w = world([managed('a'), managed('b', {}, 'agent-2')], {
      modelState: async (nodeId) => {
        if (nodeId === 'agent-1' && !up) throw new Error('no provider')
        return { state: 'ready' }
      },
    })
    const auto = new AutoStart(w)
    await auto.start()
    expect(w.started).toHaveLength(1)
    // Its first words may come before it can answer.
    await auto.nodeReady('agent-1')
    expect(w.started).toHaveLength(1)
    up = true
    await auto.nodeReady('agent-2')
    expect(w.started).toHaveLength(1)
    // The node says it is there again and again.
    await Promise.all([auto.nodeReady('agent-1'), auto.nodeReady('agent-1')])
    await auto.nodeReady('agent-1')
    expect(w.started).toHaveLength(2)
  })

  it('but not a profile switched off in the meantime, nor an engine that would not start', async () => {
    let up = false
    let tries = 0
    const profiles = [managed('a')]
    const w = world(profiles, {
      modelState: async () => {
        if (!up) throw new Error('no provider')
        return { state: 'ready' }
      },
      ensureStarted: async () => {
        tries += 1
        throw new Error('will not start')
      },
    })
    const auto = new AutoStart(w)
    await auto.start()
    up = true
    profiles[0] = managed('a', { enabled: false })
    await auto.nodeReady('agent-1')
    expect(tries).toBe(0)
    profiles[0] = managed('a')
    await auto.start()
    await auto.nodeReady('agent-1')
    expect(tries).toBe(1)
  })
})
