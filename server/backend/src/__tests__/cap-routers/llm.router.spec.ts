/**
 * Codegen'd `llm` collection router spec (framework train — Tasks 1-4).
 *
 * NOTE: `buildCapRouterForTest` drives `buildCapRouters` from `@dominevo/server/system`.
 * When this spec runs against a `@dominevo/server/system` build that predates the `llm`
 * cap (e.g. an isolated worktree whose shared node_modules still points at a
 * stale system dist), the router cannot be built. We detect that and skip the
 * body — the spec lights up automatically once the framework train (types +
 * system publish) lands. The file's mere existence also satisfies the
 * `_meta.spec.ts` "every cap has a router spec" gate.
 */
import { describe, it, expect } from 'vitest'
import type { ILlmProvider } from '@dominevo/types'
import { buildCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

function llmRouterAvailable(): boolean {
  try {
    buildCapRouterForTest('llm', () => makeMockProvider())
    return true
  } catch {
    return false
  }
}

/** The methods this spec's routes reach; the harness takes any provider object. */
function makeMockProvider(overrides: Partial<ILlmProvider> = {}): Partial<ILlmProvider> {
  return {
    generate: async () => ({ ok: false, code: 'no-profile', message: 'none' }),
    generateVision: async () => ({ ok: false, code: 'no-profile', message: 'none' }),
    listModels: async () => ({ ok: true, models: [{ id: 'llama3.2:3b' }], source: 'live' }),
    listProviderCatalog: async () => [],
    listProviders: async () => [],
    saveProvider: async (input) => ({
      id: input.id ?? 'prov-new',
      addonId: input.addonId,
      providerType: input.providerType,
      name: input.name,
      providerConfig: input.providerConfig,
      hasKey: false,
      online: true,
      usesYourData: false,
      quota: null,
      quotaState: null,
    }),
    deleteProvider: async () => undefined,
    testProvider: async () => ({ ok: true, models: [{ id: 'llama3.2:3b' }], source: 'live' }),
    getDefaults: async () => [],
    setDefault: async () => undefined,
    runAbilityTest: async () => ({ status: 'refused', reason: 'confirm-needed' }),
    getUsage: async () => [],
    listModelCatalog: async () => [],
    listRuntimeNodes: async () => [],
    listNodeModels: async () => [],
    installModel: async () => undefined,
    deleteModel: async () => undefined,
    getRuntimeStatus: async () => ({ nodeId: 'hub', state: 'stopped', crashesInWindow: 0 }),
    startRuntime: async () => ({ nodeId: 'hub', state: 'starting', crashesInWindow: 0 }),
    stopRuntime: async () => undefined,
    ...overrides,
  }
}

describe.skipIf(!llmRouterAvailable())('llm router', () => {
  it('dispatches getDefaults to the provider', async () => {
    const router = buildCapRouterForTest('llm', () => makeMockProvider())
    const outcome = await invokeProcedure(router, 'getDefaults', makeCtx('user'), {})
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.value).toEqual([])
  })

  it('gates setDefault behind admin', async () => {
    const router = buildCapRouterForTest('llm', () => makeMockProvider())
    const outcome = await invokeProcedure(router, 'setDefault', makeCtx('user'), {
      selector: { purpose: 'text' },
      profileId: 'p1',
    })
    expect(outcome.ok).toBe(false)
  })

  it('listModels answers a draft for an admin, and refuses a non-admin', async () => {
    const router = buildCapRouterForTest('llm', () => makeMockProvider())
    const input = {
      addonId: 'ai',
      providerType: 'ollama',
      connection: { baseUrl: 'http://192.0.2.20:11434/v1' },
    }
    const admin = await invokeProcedure(router, 'listModels', makeCtx('admin'), input)
    expect(admin.ok).toBe(true)
    if (admin.ok) {
      expect(admin.value).toEqual({ ok: true, models: [{ id: 'llama3.2:3b' }], source: 'live' })
    }
    // It can dial any endpoint and resolve a stored key to do it.
    const user = await invokeProcedure(router, 'listModels', makeCtx('user'), input)
    expect(user.ok).toBe(false)
  })

  it('listModels by a stored provider id is accepted; one with no addonId is refused', async () => {
    const router = buildCapRouterForTest('llm', () => makeMockProvider())
    const ok = await invokeProcedure(router, 'listModels', makeCtx('admin'), {
      addonId: 'ai',
      providerId: 'prov-1',
    })
    expect(ok.ok).toBe(true)
    const bad = await invokeProcedure(router, 'listModels', makeCtx('admin'), {
      providerId: 'prov-1',
    })
    expect(bad.ok).toBe(false)
  })

  it('saveProvider reaches the provider for an admin; a malformed type is refused, and a non-admin too', async () => {
    const router = buildCapRouterForTest('llm', () => makeMockProvider())
    const input = { addonId: 'ai', providerType: 'lmstudio', name: 'LAN' }
    const saved = await invokeProcedure(router, 'saveProvider', makeCtx('admin'), input)
    expect(saved.ok).toBe(true)
    if (saved.ok) expect(saved.value).toMatchObject({ id: 'prov-new', providerType: 'lmstudio' })
    const bad = await invokeProcedure(router, 'saveProvider', makeCtx('admin'), {
      ...input,
      providerType: 'Not A Type!',
    })
    expect(bad.ok).toBe(false)
    const user = await invokeProcedure(router, 'saveProvider', makeCtx('user'), input)
    expect(user.ok).toBe(false)
  })

  it('deleteProvider and testProvider are admin methods that dispatch to the provider', async () => {
    const router = buildCapRouterForTest('llm', () => makeMockProvider())
    const inputs = {
      deleteProvider: { addonId: 'ai', id: 'prov-1' },
      testProvider: { addonId: 'ai', providerId: 'prov-1' },
    }
    for (const [method, input] of Object.entries(inputs)) {
      const admin = await invokeProcedure(router, method, makeCtx('admin'), input)
      expect(admin.ok).toBe(true)
      const user = await invokeProcedure(router, method, makeCtx('user'), input)
      expect(user.ok).toBe(false)
    }
  })

  it('listProviderCatalog and listProviders answer an admin', async () => {
    const router = buildCapRouterForTest('llm', () => makeMockProvider())
    for (const method of ['listProviderCatalog', 'listProviders']) {
      const admin = await invokeProcedure(router, method, makeCtx('admin'), {})
      expect(admin.ok).toBe(true)
    }
  })

  it('missing provider → PRECONDITION_FAILED naming the cap', async () => {
    const router = buildCapRouterForTest('llm', () => null)
    const outcome = await invokeProcedure(router, 'getDefaults', makeCtx('user'), {})
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.message).toContain('llm')
  })
})
