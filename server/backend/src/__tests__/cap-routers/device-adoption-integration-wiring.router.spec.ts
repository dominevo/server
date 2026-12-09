/**
 * planning#1083: the router is built before the integration registry is wired
 * (`beforeAddonBoot` vs `wireHubMainOrphanRecords`). An integrationId-only
 * `deviceAdoption.*` call must resolve once the registry exists, and say why
 * while it does not — the resolver trpc.router.ts hands the runtime is this one.
 */
import { buildCapRouters, CapabilityRegistry } from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { deviceAdoptionCapability, kebabToCamel } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  createCapRouterPrimitives,
  createCapRouterServices,
} from '../../api/trpc/cap-router-runtime.js'
import {
  createIntegrationAddonResolver,
  type IntegrationLookup,
  type IntegrationRegistrySource,
} from '../../api/trpc/integration-addon-resolver.js'
import { type CreateCallerCapableRouter, invokeProcedure, makeCtx } from './harness.js'

const ADDON = 'provider-x'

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

const lookup: IntegrationLookup = {
  getIntegration: async (id) =>
    id === 'int_0048'
      ? { id, addonId: ADDON, name: id, enabled: true, info: {}, createdAt: 0, updatedAt: 0 }
      : null,
}

function buildRouter(source: IntegrationRegistrySource): CreateCallerCapableRouter {
  const logger = makeLogger()
  const registry = new CapabilityRegistry(logger)
  registry.declareCapability(deviceAdoptionCapability)
  registry.registerProvider('device-adoption', ADDON, {
    listCandidates: async () => ({ candidates: [], totalCount: 0, page: 1, pageSize: 50 }),
  })
  const services = createCapRouterServices({
    capabilityRegistry: registry,
    moleculer: { createCapabilityProxy: () => null },
    serverProviders: {},
    logger,
    resolveIntegrationAddonId: createIntegrationAddonResolver(source),
  })
  const router = buildCapRouters(createCapRouterPrimitives(), services)[
    kebabToCamel('device-adoption')
  ]
  if (router === undefined) throw new Error('no device-adoption router')
  return router as CreateCallerCapableRouter
}

describe('deviceAdoption with an integrationId only, registry wired after the router', () => {
  it('says the registry is unavailable (with its reason) before it is wired, then resolves', async () => {
    let wired: IntegrationLookup | null = null
    const router = buildRouter({
      getIntegrationRegistry: () => wired,
      getIntegrationRegistryUnavailableReason: () => 'records wiring pending',
    })
    const input = { integrationId: 'int_0048', pageSize: 50 }

    const early = await invokeProcedure(router, 'listCandidates', makeCtx('admin'), input)
    expect(early.ok).toBe(false)
    expect(early.ok === false && early.message).toContain('registry is unavailable')
    expect(early.ok === false && early.message).toContain('records wiring pending')
    expect(early.ok === false && early.message).not.toContain('unknown integrationId')

    wired = lookup
    const late = await invokeProcedure(router, 'listCandidates', makeCtx('admin'), input)
    expect(late.ok).toBe(true)
  })

  it('still says unknown integrationId for an id the wired registry does not know', async () => {
    const router = buildRouter({
      getIntegrationRegistry: () => lookup,
      getIntegrationRegistryUnavailableReason: () => null,
    })
    const out = await invokeProcedure(router, 'listCandidates', makeCtx('admin'), {
      integrationId: 'int_9999',
      pageSize: 50,
    })
    expect(out.ok).toBe(false)
    expect(out.ok === false && out.message).toContain('unknown integrationId')
  })
})
