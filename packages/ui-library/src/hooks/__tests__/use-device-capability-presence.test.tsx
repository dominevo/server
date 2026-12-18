// @vitest-environment jsdom
/**
 * A device-native cap is absent from the registry (`providers: []`) yet bound to the
 * device: the per-device presence follows the device's bindings, not the registry.
 */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const bindings = vi.hoisted(() => ({
  state: { status: 'success', data: { entries: [{ capName: 'lock-credentials' }] } } as {
    status: 'pending' | 'error' | 'success'
    data?: { entries: { capName: string }[] }
  },
}))

vi.mock('../../trpc-react.js', () => ({
  trpc: {
    capabilities: {
      getCapability: {
        useQuery: () => ({
          status: 'success',
          data: { name: 'lock-credentials', mode: 'singleton', providers: [] },
        }),
      },
    },
    deviceManager: { getBindings: { useQuery: () => bindings.state } },
  },
}))

const { useDeviceCapabilityPresence, useCapabilityPresence } = await import(
  '../use-capability-presence'
)

describe('useDeviceCapabilityPresence', () => {
  it('is present for a bound device while the global registry has no provider', () => {
    expect(renderHook(() => useCapabilityPresence('lock-credentials')).result.current).toBe(
      'absent',
    )
    expect(
      renderHook(() => useDeviceCapabilityPresence(7, 'lock-credentials')).result.current,
    ).toBe('present')
  })
  it('is absent for a device whose bindings lack the cap', () => {
    bindings.state = { status: 'success', data: { entries: [{ capName: 'lock-control' }] } }
    expect(
      renderHook(() => useDeviceCapabilityPresence(7, 'lock-credentials')).result.current,
    ).toBe('absent')
  })
  it('stays pending while the bindings are unanswered', () => {
    bindings.state = { status: 'pending' }
    expect(
      renderHook(() => useDeviceCapabilityPresence(7, 'lock-credentials')).result.current,
    ).toBe('pending')
  })
})
