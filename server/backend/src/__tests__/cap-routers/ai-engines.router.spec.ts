/** Codegen'd `ai-engines` router: the engines and models of the house, for administrators only. */
import type { IAiEnginesProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const STATUS = { nodeId: 'hub', state: 'stopped', crashesInWindow: 0 } as const

const provider: IAiEnginesProvider = {
  listModelCatalog: async ({ targetNodeId }) => ({
    status: 'not-reachable',
    nodeId: targetNodeId,
    error: 'offline',
  }),
  listRuntimeNodes: async () => [],
  listNodeModels: async () => [],
  resolveModelRef: async () => ({ ok: false, code: 'not-found', message: 'no such repo' }),
  installModel: async () => ({
    state: 'refused',
    reason: 'memory',
    message: 'too large',
    needBytes: 2,
    haveBytes: 1,
  }),
  deleteModel: async () => ({ status: 'in-use', profiles: [{ profileId: 'p', name: 'Home' }] }),
  getRuntimeStatus: async () => STATUS,
  startRuntime: async () => STATUS,
  stopRuntime: async () => undefined,
}

const INPUTS = {
  listModelCatalog: { targetNodeId: 'hub' },
  listRuntimeNodes: {},
  listNodeModels: { targetNodeId: 'hub' },
  resolveModelRef: { ref: 'org/repo' },
  installModel: { targetNodeId: 'hub', model: { kind: 'catalog', catalogId: 'x' } },
  deleteModel: { targetNodeId: 'hub', file: 'x.gguf' },
  getRuntimeStatus: { profileId: 'p' },
  startRuntime: { profileId: 'p' },
  stopRuntime: { profileId: 'p' },
}

describe('ai-engines router', () => {
  const router = buildCapRouterForTest('ai-engines', () => provider)

  it.each(
    Object.entries(INPUTS),
  )('%s answers an administrator and nobody else', async (method, input) => {
    expect((await invokeProcedure(router, method, makeCtx('admin'), input)).ok).toBe(true)
    expect((await invokeProcedure(router, method, makeCtx('user'), input)).ok).toBe(false)
  })

  it('the node a call is about reaches the provider, and the reasons survive the output schema', async () => {
    const admin = makeCtx('admin')
    const answers = await Promise.all(
      (['listModelCatalog', 'installModel', 'deleteModel'] as const).map((method) =>
        invokeProcedure(router, method, admin, INPUTS[method]),
      ),
    )
    expect(answers.map((answer) => (answer.ok ? answer.value : null))).toEqual([
      { status: 'not-reachable', nodeId: 'hub', error: 'offline' },
      { state: 'refused', reason: 'memory', message: 'too large', needBytes: 2, haveBytes: 1 },
      { status: 'in-use', profiles: [{ profileId: 'p', name: 'Home' }] },
    ])
  })
})
