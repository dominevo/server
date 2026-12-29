/** The hub's side of a download: one per node and model, in the background. */
import type { AiModelPreparation, ManagedModelRef } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ModelPreparer, type ModelPreparerDeps } from '../engines/model-preparer.js'
import { createTestLogger } from './support/logger.js'
import { makeProfile } from './support/profile.js'

const MODEL: ManagedModelRef = { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' }
const NO_NETWORK: AiModelPreparation = {
  state: 'failed',
  reason: 'network',
  message: 'fetch failed',
  retryAfterMs: 60_000,
}

function world(
  answers: readonly (AiModelPreparation | Error)[] = [],
  runtime: Partial<ModelPreparerDeps['runtime']> = {},
) {
  const calls: string[] = []
  const logs = createTestLogger()
  const preparer = new ModelPreparer({
    runtime: {
      installModel: async (nodeId) => {
        const answer = answers[calls.length] ?? { state: 'ready' }
        calls.push(nodeId)
        await Promise.resolve()
        if (answer instanceof Error) throw answer
        return answer
      },
      needsUpdate: async () => false,
      ...runtime,
    },
    logger: logs.logger,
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
    expect(w.calls).toEqual(['agent-1', 'agent-2'])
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
    expect(w.calls).toEqual(['agent-1'])
  })

  it('answers what the node said when it could not download it, and asks once', async () => {
    const w = world([NO_NETWORK])
    expect(await w.preparer.install('agent-1', MODEL)).toEqual(NO_NETWORK)
    expect(w.calls).toEqual(['agent-1'])
  })

  it('a node from before it could be asked needs its update', async () => {
    const w = world([new Error('no provider')], { needsUpdate: async () => true })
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
