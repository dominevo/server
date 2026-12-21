import { describe, it, expect, vi } from 'vitest'
import { doorbellCallCapability, type DeviceBindingEntry } from '@dominevo/types'
import { deriveDeviceConfigContribution, type AggregationDeps } from '../device-aggregation.js'

// planning#1433: the doorbell-call section vanished from the device page because the hub holds a
// PROXY for a forked provider, on which `typeof provider.getStatus === 'function'` is always
// true, and the cap declares no getStatus.
const OPTIONS = {
  supported: true,
  candidates: [{ recipient: 'user:u1', label: 'Una' }],
  entries: [],
}

function setup(def: Parameters<typeof deriveDeviceConfigContribution>[2], provider: object) {
  const warn = vi.fn()
  const deps = {
    ctx: { logger: { warn, debug: vi.fn() } },
    capabilityRegistry: undefined,
  } as unknown as AggregationDeps
  const registry = { getProviderForDevice: () => provider } as never
  const entry = {
    capName: def.name,
    providerAddonId: 'provider-personal-devices',
    providerNodeId: 'hub',
    nativeAddonId: 'provider-personal-devices',
  } as DeviceBindingEntry
  return {
    warn,
    run: (deviceId: number) =>
      deriveDeviceConfigContribution(deps, registry, def, entry, deviceId, 'settings'),
  }
}

const doorbellCall = doorbellCallCapability

describe('derived-form device-config: optional getStatus', () => {
  it('a forked-style proxy whose cap declares no getStatus still renders its section', async () => {
    const getStatus = vi.fn(async () => {
      throw new Error(
        "child-cap-dispatch: method 'getStatus' not found on provider 'doorbell-call'",
      )
    })
    const proxy = new Proxy(
      {},
      { get: (_t, prop) => (prop === 'getOptions' ? async () => OPTIONS : getStatus) },
    )
    const { run, warn } = setup(doorbellCall as never, proxy)
    const shape = await run(101)
    expect(shape?.sections.length).toBeGreaterThan(0)
    expect(getStatus).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('a real failure is logged once per episode, not on every poll', async () => {
    const failing = {
      getOptions: async () => {
        throw new Error('boom')
      },
    }
    const { run, warn } = setup(doorbellCall as never, failing)
    expect(await run(102)).toBeNull()
    expect(await run(102)).toBeNull()
    expect(await run(102)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ tags: { deviceId: 102 } })
  })
})
