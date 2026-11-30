/**
 * Regression (planning#794): `integration-instances` is a COLLECTION cap, and a call that names an
 * instance but no `addonId` used to land on the FIRST registered provider (the storage locations),
 * which answered "storage location '<id>' not found" for an instance another addon owns. The router
 * now resolves the owner from the instance id, and REFUSES, naming why, when it cannot.
 */
import { buildCapRouters, CapabilityRegistry } from '@dominevo/server/system'
import type { IIntegrationInstancesProvider, IScopedLogger } from '@dominevo/types'
import { integrationInstancesCapability, kebabToCamel } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  type CapProxyProvider,
  createCapRouterPrimitives,
  createCapRouterServices,
} from '../../api/trpc/cap-router-runtime.js'
import { type CreateCallerCapableRouter, invokeProcedure, makeCtx } from './harness.js'

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

function makeHolder(
  owns: readonly string[],
  onEnable: (id: string) => void,
): IIntegrationInstancesProvider {
  const row = (id: string) => ({
    id,
    name: id,
    configured: true,
    enabled: true,
    kind: 'k',
    formValues: {},
  })
  return {
    describe: vi.fn(async () => ({
      role: 'services' as const,
      instanceMode: 'multiple' as const,
      kind: 'k',
      canTest: false,
      kinds: [{ id: 'k', label: 'K', functionCap: 'broker' }],
    })),
    instanceFormSchema: vi.fn(async () => ({ sections: [] })),
    listInstances: vi.fn(async () => owns.map(row)),
    getInstance: vi.fn(async ({ id }: { id: string }) => (owns.includes(id) ? row(id) : null)),
    createInstance: vi.fn(async () => ({ id: 'minted' })),
    updateInstance: vi.fn(async () => ({ ok: true as const })),
    setInstanceEnabled: vi.fn(async ({ id }: { id: string }) => {
      if (!owns.includes(id)) throw new Error(`storage location '${id}' not found`)
      onEnable(id)
      return { ok: true as const }
    }),
    deleteInstance: vi.fn(async () => ({ ok: true as const })),
  }
}

function build(holders: Record<string, readonly string[]>) {
  const logger = makeLogger()
  const registry = new CapabilityRegistry(logger)
  registry.declareCapability(integrationInstancesCapability)
  const enabledBy: string[] = []
  for (const [addonId, owns] of Object.entries(holders)) {
    registry.registerProvider(
      'integration-instances',
      addonId,
      makeHolder(owns, () => enabledBy.push(addonId)),
    )
  }
  const moleculer: CapProxyProvider = { createCapabilityProxy: () => null }
  const services = createCapRouterServices({
    capabilityRegistry: registry,
    moleculer,
    serverProviders: {},
    logger,
  })
  const routers = buildCapRouters(createCapRouterPrimitives(), services)
  const router = routers[kebabToCamel('integration-instances')] as CreateCallerCapableRouter
  return { router, enabledBy }
}

describe('integration-instances without addonId', () => {
  it('routes setInstanceEnabled to the provider that owns the instance id', async () => {
    // storage-orchestrator registers FIRST: the old first-provider fallthrough landed there.
    const { router, enabledBy } = build({
      'storage-orchestrator': ['loc-1'],
      'matter-broker': ['inst-65c80cbb'],
    })
    const out = await invokeProcedure(router, 'setInstanceEnabled', makeCtx('admin'), {
      id: 'inst-65c80cbb',
      enabled: false,
    })
    expect(out.ok).toBe(true)
    expect(enabledBy).toEqual(['matter-broker'])
  })

  it('resolves the owner for every method that names an instance', async () => {
    const { router } = build({ first: ['a'], second: ['b'] })
    const ctx = makeCtx('admin')
    expect((await invokeProcedure(router, 'getInstance', ctx, { id: 'b' })).ok).toBe(true)
    expect((await invokeProcedure(router, 'updateInstance', ctx, { id: 'b', values: {} })).ok).toBe(
      true,
    )
    expect((await invokeProcedure(router, 'deleteInstance', ctx, { id: 'b' })).ok).toBe(true)
  })

  it('REFUSES with a typed reason when no provider owns the instance', async () => {
    const { router, enabledBy } = build({ first: ['a'], second: ['b'] })
    const out = await invokeProcedure(router, 'setInstanceEnabled', makeCtx('admin'), {
      id: 'ghost',
      enabled: true,
    })
    expect(out.ok).toBe(false)
    expect(out.ok === false && out.code).toBe('BAD_REQUEST')
    expect(out.ok === false && out.message).toContain('addonId required')
    expect(out.ok === false && out.message).toContain('ghost')
    expect(enabledBy).toEqual([])
  })

  it('REFUSES when two providers claim the id (never picks one)', async () => {
    const { router, enabledBy } = build({ first: ['dup'], second: ['dup'] })
    const out = await invokeProcedure(router, 'setInstanceEnabled', makeCtx('admin'), {
      id: 'dup',
      enabled: true,
    })
    expect(out.ok).toBe(false)
    expect(out.ok === false && out.message).toContain('first')
    expect(out.ok === false && out.message).toContain('second')
    expect(enabledBy).toEqual([])
  })

  it('REFUSES createInstance without addonId (no owner exists yet)', async () => {
    const { router } = build({ first: ['a'], second: ['b'] })
    const out = await invokeProcedure(router, 'createInstance', makeCtx('admin'), { name: 'n' })
    expect(out.ok).toBe(false)
    expect(out.ok === false && out.message).toContain('addonId required')
  })

  it('an explicit addonId still wins', async () => {
    const { router, enabledBy } = build({ first: ['a'], second: ['b'] })
    const out = await invokeProcedure(router, 'setInstanceEnabled', makeCtx('admin'), {
      addonId: 'second',
      id: 'b',
      enabled: true,
    })
    expect(out.ok).toBe(true)
    expect(enabledBy).toEqual(['second'])
  })
})
