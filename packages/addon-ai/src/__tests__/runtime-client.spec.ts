import {
  type AiEngineRuntimeCompleteInput,
  type ManagedRuntimeConfig,
  nodePin,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createRuntimeClient, type RuntimeApi } from '../runtime-client.js'

const runtime: ManagedRuntimeConfig = {
  nodeId: 'agent-1',
  engine: 'llama-cpp',
  model: { kind: 'catalog', catalogId: 'x' },
  contextSize: 4096,
  gpuLayers: 0,
  parallel: 1,
  flashAttention: false,
  mlock: false,
  noMmap: false,
  extraArgs: [],
  autoStart: false,
  idleStopMinutes: 30,
}

interface Call {
  method: string
  input: unknown
  opts: unknown
}

function fakeApi(
  topology: RuntimeApi['nodes']['topology'] extends { query(): Promise<infer T> } ? T : never = [],
): {
  api: RuntimeApi
  calls: Call[]
} {
  const calls: Call[] = []
  const rec = (method: string) => async (input: unknown, opts?: unknown) => {
    calls.push({ method, input, opts })
    return undefined as never
  }
  const api: RuntimeApi = {
    aiEngineRuntime: {
      complete: { mutate: rec('complete') },
      ensureStarted: { mutate: rec('ensureStarted') },
      stop: { mutate: rec('stop') },
      status: { query: rec('status') },
      facts: { query: rec('facts') },
      modelState: { query: rec('modelState') },
      installModel: { mutate: rec('installModel') },
      deleteModel: { mutate: rec('deleteModel') },
      listLocalModels: { query: rec('listLocalModels') },
      getDiskUsage: { query: rec('getDiskUsage') },
      completeApple: { mutate: rec('completeApple') },
      cancel: { mutate: rec('cancel') },
      appleAvailability: { query: rec('appleAvailability') },
    },
    nodes: { topology: { query: async () => topology } },
    capabilities: {
      getCapability: {
        query: async ({ name }) =>
          name === 'ai-engine-runtime' ? { perNode: [{ nodeId: 'hub' }, { nodeId: 'mac' }] } : null,
      },
    },
  }
  return { api, calls }
}

describe('createRuntimeClient', () => {
  it('pins every runtime verb with nodePin(nodeId) as the second arg', async () => {
    const { api, calls } = fakeApi()
    const client = createRuntimeClient(api)
    const input: AiEngineRuntimeCompleteInput = { consumer: 'c', prompt: 'q', runtime }
    await client.complete('agent-1', input)
    await client.ensureStarted('agent-1', runtime)
    await client.stopRuntime('agent-1')
    await client.status('agent-1')
    await client.facts('agent-1')
    await client.modelState('agent-1', { kind: 'catalog', catalogId: 'x' })
    await client.installModel('agent-1', { kind: 'catalog', catalogId: 'x' }, true)
    await client.deleteModel('agent-1', 'a.gguf')
    await client.listLocalModels('agent-1')
    await client.getDiskUsage('agent-1')
    await client.completeApple('agent-1', { consumer: 'c', prompt: 'q' })
    await client.cancel('agent-1', 'r1')
    await client.appleAvailability('agent-1')
    for (const call of calls) {
      expect(call.opts).toEqual(nodePin('agent-1'))
    }
    expect(calls.map((c) => c.method)).toEqual([
      'complete',
      'ensureStarted',
      'stop',
      'status',
      'facts',
      'modelState',
      'installModel',
      'deleteModel',
      'listLocalModels',
      'getDiskUsage',
      'completeApple',
      'cancel',
      'appleAvailability',
    ])
    expect(calls.find((c) => c.method === 'cancel')?.input).toEqual({ requestId: 'r1' })
    expect(calls.find((c) => c.method === 'installModel')?.input).toEqual({
      model: { kind: 'catalog', catalogId: 'x' },
      verifyExisting: true,
    })
  })

  it('complete forwards the full input untouched', async () => {
    const { api, calls } = fakeApi()
    const client = createRuntimeClient(api)
    const input: AiEngineRuntimeCompleteInput = {
      consumer: 'c',
      prompt: 'q',
      runtime,
      timeoutMs: 9000,
    }
    await client.complete('agent-1', input)
    expect(calls[0]!.input).toEqual(input)
  })

  it('listRegisteredRuntimeNodeIds reads the REGISTRY, not the topology walk', async () => {
    const { api } = fakeApi()
    expect(await createRuntimeClient(api).listRegisteredRuntimeNodeIds()).toEqual(['hub', 'mac'])
  })

  it('a registry with no ai-engine-runtime entry answers null — "no answer", never "no nodes"', async () => {
    const { api } = fakeApi()
    const empty: RuntimeApi = {
      ...api,
      capabilities: { getCapability: { query: async () => null } },
    }
    expect(await createRuntimeClient(empty).listRegisteredRuntimeNodeIds()).toBeNull()
  })

  it('listRuntimeNodes: the hosts of the runtime, and those that still have the one before it', async () => {
    const { api } = fakeApi([
      { id: 'hub', addons: [{ capabilities: ['llm', 'ai-engine-runtime'] }] },
      {
        id: 'agent-1',
        addons: [{ capabilities: ['ai-engine-runtime'] }, { capabilities: ['decoder'] }],
      },
      { id: 'agent-2', addons: [{ capabilities: ['decoder'] }] },
      { id: 'agent-old', addons: [{ capabilities: ['llm-runtime'] }] },
    ])
    const client = createRuntimeClient(api)
    expect(await client.listRuntimeNodes()).toEqual({
      current: ['hub', 'agent-1'],
      outdated: ['agent-old'],
    })
  })

  it('needsUpdate walks the topology only for a node the registry answered without', async () => {
    let walks = 0
    const { api } = fakeApi()
    const client = createRuntimeClient({
      ...api,
      nodes: {
        topology: {
          query: async () => {
            walks += 1
            return [
              { id: 'old', addons: [{ capabilities: ['llm-runtime'] }] },
              { id: 'other', addons: [] },
            ]
          },
        },
      },
    })
    expect(await client.needsUpdate('hub')).toBe(false)
    expect(walks).toBe(0)
    expect(await client.needsUpdate('old')).toBe(true)
    expect(await client.needsUpdate('other')).toBe(false)
    expect(await client.needsUpdate('unknown')).toBe(false)
    const silent = createRuntimeClient({
      ...api,
      capabilities: { getCapability: { query: async () => null } },
    })
    expect(await silent.needsUpdate('old')).toBe(false)
  })
})
