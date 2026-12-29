/** The hub's side of a download: one per node and model, in the background, relayed when cut off. */
import type { AiModelPreparation, ManagedModelRef } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ModelPreparer, type ModelPreparerDeps } from '../engines/model-preparer.js'
import { catalogById } from '../runtime/llm-model-catalog.js'
import { createTestLogger } from './support/logger.js'
import { makeProfile } from './support/profile.js'

const MODEL: ManagedModelRef = { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' }
const PICTURES = { kind: 'catalog', catalogId: 'llm-qwen3-vl-2b-instruct-q4' } as const
const NO_NETWORK: AiModelPreparation = {
  state: 'failed',
  reason: 'network',
  message: 'fetch failed',
  retryAfterMs: 60_000,
}

interface NodeCall {
  readonly nodeId: string
  readonly verifyExisting: boolean
}

function world(
  answers: readonly (AiModelPreparation | Error)[] = [],
  distributeModel?: ModelPreparerDeps['distributeModel'],
  runtime: Partial<ModelPreparerDeps['runtime']> = {},
) {
  const calls: NodeCall[] = []
  const logs = createTestLogger()
  const preparer = new ModelPreparer({
    runtime: {
      installModel: async (nodeId, _model, verifyExisting) => {
        const answer = answers[calls.length] ?? { state: 'ready' }
        calls.push({ nodeId, verifyExisting })
        await Promise.resolve()
        if (answer instanceof Error) throw answer
        return answer
      },
      modelState: async () => ({ state: 'ready' }),
      listLocalModels: async () => [],
      needsUpdate: async () => false,
      ...runtime,
    },
    logger: logs.logger,
    ...(distributeModel !== undefined ? { distributeModel } : {}),
  })
  return { preparer, calls, logs }
}

describe('ModelPreparer', () => {
  it('asks a node once however many ask, and again once it ended', async () => {
    const w = world()
    w.preparer.prepare('agent-1', MODEL)
    expect(w.preparer.isRunning('agent-1', MODEL)).toBe(true)
    await Promise.all([w.preparer.install('agent-1', MODEL), w.preparer.install('agent-1', MODEL)])
    expect(w.calls).toHaveLength(1)
    expect(w.preparer.isRunning('agent-1', MODEL)).toBe(false)
    await w.preparer.install('agent-1', MODEL)
    expect(w.calls).toHaveLength(2)
  })

  it('two nodes are two downloads', async () => {
    const w = world()
    await Promise.all([w.preparer.install('agent-1', MODEL), w.preparer.install('agent-2', MODEL)])
    expect(w.calls.map(({ nodeId }) => nodeId)).toEqual(['agent-1', 'agent-2'])
  })

  it('only an enabled profile that runs on a node has something to fetch', () => {
    const w = world()
    const runtime = {
      nodeId: 'agent-1',
      engine: 'llama-cpp',
      model: MODEL,
      contextSize: 4096,
      gpuLayers: 0,
    }
    w.preparer.prepareProfile(makeProfile())
    w.preparer.prepareProfile(makeProfile({ kind: 'managed-local', runtime, enabled: false }))
    expect(w.calls).toEqual([])
    w.preparer.prepareProfile(makeProfile({ kind: 'managed-local', runtime }))
    expect(w.calls).toEqual([{ nodeId: 'agent-1', verifyExisting: false }])
  })

  it('sends the files itself when the node has no way out, and has the node check them', async () => {
    const sent: string[] = []
    const w = world([NO_NETWORK], async (nodeId) => {
      sent.push(nodeId)
      return { missingFiles: [] }
    })
    expect(await w.preparer.install('agent-1', MODEL)).toEqual({ state: 'ready' })
    expect(sent).toEqual(['agent-1'])
    expect(w.calls.map(({ verifyExisting }) => verifyExisting)).toEqual([false, true])
  })

  it('answers what the node said when the hub cannot send them either', async () => {
    const w = world([NO_NETWORK], async () => {
      throw new Error('not on the hub')
    })
    expect(await w.preparer.install('agent-1', MODEL)).toEqual(NO_NETWORK)
    expect(w.calls).toHaveLength(1)
  })

  it('never relays a model the node refused, nor to the hub itself', async () => {
    const sent: string[] = []
    const relay: ModelPreparerDeps['distributeModel'] = async (nodeId) => {
      sent.push(nodeId)
      return { missingFiles: [] }
    }
    const refused: AiModelPreparation = { state: 'refused', reason: 'memory', message: 'no' }
    expect(await world([refused], relay).preparer.install('agent-1', MODEL)).toEqual(refused)
    expect(await world([NO_NETWORK], relay).preparer.install('hub', MODEL)).toEqual(NO_NETWORK)
    expect(sent).toEqual([])
  })

  it('sends only what the node lacks, once its own copy has the names of today', async () => {
    const [weights, projector] = catalogById(PICTURES.catalogId)?.meta.builds[0]?.files ?? []
    if (weights === undefined || projector === undefined) throw new Error('no picture model')
    const order: string[] = []
    const w = world(
      [NO_NETWORK],
      async (_nodeId, _model, skipFiles) => {
        order.push(`send without ${skipFiles.join()}`)
        return { missingFiles: [] }
      },
      {
        modelState: async (nodeId) => {
          order.push(`look on ${nodeId}`)
          return { state: 'ready' }
        },
        listLocalModels: async () => [
          { file: weights.filename, sizeBytes: weights.sizeBytes, path: '' },
          { file: projector.filename, sizeBytes: 5, path: '' },
        ],
      },
    )
    await w.preparer.install('agent-1', PICTURES)
    expect(order).toEqual(['look on hub', `send without ${weights.filename}`])
  })

  it('says which files the hub does not have either', async () => {
    const w = world([NO_NETWORK, NO_NETWORK], async () => ({ missingFiles: ['p.gguf'] }))
    expect(await w.preparer.install('agent-1', MODEL)).toEqual(NO_NETWORK)
    const said = w.logs.entries.filter(({ level }) => level === 'warn')
    expect(JSON.stringify(said)).toContain('p.gguf')
  })

  it('a node from before it could be asked needs its update', async () => {
    const w = world([new Error('no provider')], undefined, { needsUpdate: async () => true })
    expect(await w.preparer.install('agent-1', MODEL)).toMatchObject({
      state: 'failed',
      reason: 'node-outdated',
      message: expect.stringContaining('update'),
    })
  })

  it('a node that does not answer is an outcome and a log line, never a rejection', async () => {
    const w = world([new Error('offline')])
    expect(await w.preparer.install('agent-1', MODEL)).toMatchObject({
      state: 'failed',
      reason: 'error',
    })
    expect(w.logs.entries.some(({ level }) => level === 'warn')).toBe(true)
  })
})
