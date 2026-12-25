import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildIntegrationsProvider } from '../../api/core/cap-providers'
import type { CapabilityRegistry } from '@dominevo/server/system'
import type { Integration } from '@dominevo/types'

// ── Minimal stubs ────────────────────────────────────────────────────────────

const INTEGRATION_ID = 'integ-abc-123'
const ADDON_ID = 'provider-test'

function makeIntegration(id = INTEGRATION_ID): Integration {
  return {
    id,
    addonId: ADDON_ID,
    name: 'Test Integration',
    enabled: true,
    info: null,
    settings: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as Integration
}

function makeIntegrationRegistry(integration: Integration | null = makeIntegration()) {
  return {
    getIntegration: vi.fn(async (_id: string) => integration),
    deleteIntegration: vi.fn(async (_id: string) => undefined),
    listIntegrations: vi.fn(async () => (integration ? [integration] : [])),
    createIntegration: vi.fn(),
    updateIntegration: vi.fn(),
    getIntegrationByAddonId: vi.fn(),
  }
}

function makeAddonRegistry(reg = makeIntegrationRegistry()) {
  return {
    getIntegrationRegistry: vi.fn(() => reg),
    listAddons: vi.fn(() => []),
    restartAddon: vi.fn(),
    getCapabilityRegistry: vi.fn(() => ({
      getProviderByAddon: vi.fn(() => null),
    })),
  }
}

function makeEventBus() {
  return { emit: vi.fn() }
}

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }
}

function makeLoggingService(log = makeLogger()) {
  return { createLogger: vi.fn(() => log) }
}

function makeCapabilityRegistry(
  removeByIntegration:
    | ((input: { integrationId: string }) => Promise<{ removed: number; failed: never[] }>)
    | null = vi.fn(async () => ({ removed: 2, failed: [] })),
): CapabilityRegistry {
  const repairOwnership = async () => ({
    status: 'answered',
    assigned: [],
    failed: [],
    left: [],
  })
  return {
    getSingleton: vi.fn((_cap: string) =>
      removeByIntegration ? { removeByIntegration, repairOwnership } : null,
    ),
  } as unknown as CapabilityRegistry
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('integrations.delete cascade-removes devices via removeByIntegration', () => {
  let integrationReg: ReturnType<typeof makeIntegrationRegistry>
  let addonReg: ReturnType<typeof makeAddonRegistry>
  let eb: ReturnType<typeof makeEventBus>
  let log: ReturnType<typeof makeLogger>
  let loggingService: ReturnType<typeof makeLoggingService>

  /** The provider over the current stubs; `capReg` is where the device-manager singleton lives. */
  const build = (capReg: CapabilityRegistry | null) => {
    const lifecycleDeps = {
      logger: log,
      integrations: () => integrationReg,
      deviceManager: () => capReg?.getSingleton('device-manager') ?? null,
      eventBus: eb,
      providerFor: () => null,
      holders: () => [],
      manifestRole: () => undefined,
    }
    return buildIntegrationsProvider(
      { ...addonReg, instanceLifecycleDeps: () => lifecycleDeps } as never,
      loggingService as never,
    )
  }

  beforeEach(() => {
    integrationReg = makeIntegrationRegistry()
    addonReg = makeAddonRegistry(integrationReg)
    eb = makeEventBus()
    log = makeLogger()
    loggingService = makeLoggingService(log)
  })

  it('refuses a FIXED integration before touching a single device', async () => {
    // The defect this pins: the registry's own `fixed` guard is the LAST step,
    // and the cascade above it is best-effort — so the refusal used to arrive
    // after every device was already gone. It destroyed the alarm panel, which
    // then came back with a new id and no state.
    const fixed = { ...makeIntegration(), info: { fixed: true } } as unknown as Integration
    integrationReg = makeIntegrationRegistry(fixed)
    addonReg = makeAddonRegistry(integrationReg)
    const removeByIntegration = vi.fn(async () => ({ removed: 1, failed: [] }))
    const capReg = makeCapabilityRegistry(removeByIntegration)

    const provider = build(capReg)

    await expect(provider.delete({ id: INTEGRATION_ID })).rejects.toThrow(/is fixed/)

    expect(removeByIntegration).not.toHaveBeenCalled()
    expect(integrationReg.deleteIntegration).not.toHaveBeenCalled()
    expect(eb.emit).not.toHaveBeenCalled()
  })

  it('calls removeByIntegration with the integration id before deleteIntegration', async () => {
    const removeByIntegration = vi.fn(async () => ({ removed: 3, failed: [] }))
    const capReg = makeCapabilityRegistry(removeByIntegration)

    const provider = build(capReg)
    await provider.delete({ id: INTEGRATION_ID })

    expect(removeByIntegration).toHaveBeenCalledOnce()
    expect(removeByIntegration).toHaveBeenCalledWith({ integrationId: INTEGRATION_ID })
  })

  it('still deletes the integration record and emits integration.deleted after the cascade', async () => {
    const capReg = makeCapabilityRegistry()

    const provider = build(capReg)
    const result = await provider.delete({ id: INTEGRATION_ID })

    expect(integrationReg.deleteIntegration).toHaveBeenCalledOnce()
    expect(integrationReg.deleteIntegration).toHaveBeenCalledWith(INTEGRATION_ID)

    expect(eb.emit).toHaveBeenCalledOnce()
    expect(eb.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'integration.deleted',
        data: expect.objectContaining({ integrationId: INTEGRATION_ID }),
      }),
    )

    expect(result).toEqual({ success: true, deletedId: INTEGRATION_ID })
  })

  it('logs the removed count from removeByIntegration', async () => {
    const removeByIntegration = vi.fn(async () => ({ removed: 5, failed: [] }))
    const capReg = makeCapabilityRegistry(removeByIntegration)

    const provider = build(capReg)
    await provider.delete({ id: INTEGRATION_ID })

    expect(log.info).toHaveBeenCalledWith(
      'cascade-removed devices',
      expect.objectContaining({ meta: expect.objectContaining({ removed: 5 }) }),
    )
  })

  it.each([
    [
      'removeByIntegration throws',
      () =>
        makeCapabilityRegistry(
          vi.fn(async () => {
            throw new Error('device-manager transient error')
          }),
        ),
    ],
    ['there is no capability registry', () => null],
    ['the device manager is not registered', () => makeCapabilityRegistry(null)],
  ])('keeps the integration when %s', async (_case, registry) => {
    const provider = build(registry())
    await expect(provider.delete({ id: INTEGRATION_ID })).rejects.toThrow(/was not deleted/)
    expect(integrationReg.deleteIntegration).not.toHaveBeenCalled()
    expect(eb.emit).not.toHaveBeenCalled()
    expect(log.warn).toHaveBeenCalledWith(
      'not deleted: its devices could not be checked',
      expect.anything(),
    )
  })

  it('deletes an integration whose addon is installed but down (no provider): record row, cascade, event', async () => {
    const removeByIntegration = vi.fn(async () => ({ removed: 1, failed: [] }))
    const provider = build(makeCapabilityRegistry(removeByIntegration))
    // makeAddonRegistry answers no provider for any addon: the addon crashed.
    await expect(provider.delete({ id: INTEGRATION_ID })).resolves.toEqual({
      success: true,
      deletedId: INTEGRATION_ID,
    })
    expect(removeByIntegration).toHaveBeenCalledWith({ integrationId: INTEGRATION_ID })
    expect(integrationReg.deleteIntegration).toHaveBeenCalledWith(INTEGRATION_ID)
    expect(eb.emit).toHaveBeenCalledOnce()
  })

  it('throws when the integration is not found (guard still fires before cascade)', async () => {
    integrationReg = makeIntegrationRegistry(null)
    addonReg = makeAddonRegistry(integrationReg)
    const capReg = makeCapabilityRegistry()

    const provider = build(capReg)

    await expect(provider.delete({ id: 'missing-id' })).rejects.toThrow('not found')

    // Nothing should have been cleaned up
    expect(integrationReg.deleteIntegration).not.toHaveBeenCalled()
    expect(eb.emit).not.toHaveBeenCalled()
  })
})
