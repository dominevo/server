/**
 * The provider section's hook (planning#815 P1b): Save sends `setWrapperActive`
 * once per changed row, reads the bindings back, and clears what landed; a
 * rejected row keeps its pick and is named; a binding that moves underneath
 * drops the pick made against the old provider; a device with no wrapper to
 * choose lists nothing.
 */
import { type DeviceInfo, DeviceType } from '@dominevo/types'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'

interface Entry {
  capName: string
  providerAddonId: string
  providerNodeId: string
  nativeAddonId: string
}
interface Bindable {
  capName: string
  wrappers: string[]
}
const store = vi.hoisted(
  (): {
    entries: Entry[]
    bindable: Bindable[]
    calls: Record<string, unknown>[]
    refetches: number
    reject: Set<string>
    refetchError: Error | null
    section: {
      pendingCount: number
      save: () => Promise<string | null>
      discard: () => void
    } | null
  } => ({
    entries: [],
    bindable: [],
    calls: [],
    refetches: 0,
    reject: new Set(),
    refetchError: null,
    section: null,
  }),
)

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useEventInvalidation: () => undefined,
    useDeviceManagerGetBindings: () => ({
      data: { entries: store.entries.map((e) => ({ ...e })) },
      error: null,
      refetch: async () => {
        store.refetches += 1
        // react-query resolves a failed refetch instead of throwing
        return store.refetchError === null
          ? { isError: false as const, error: null }
          : { isError: true as const, error: store.refetchError }
      },
    }),
    useDeviceManagerListBindableCapsForDeviceType: () => ({
      data: store.bindable,
      error: null,
    }),
    useDeviceManagerSetWrapperActive: () => ({
      mutateAsync: async (input: { capName: string; wrapperAddonId: string; active: boolean }) => {
        store.calls.push(input)
        if (store.reject.has(input.capName)) throw new Error(`refused ${input.capName}`)
        const entry = store.entries.find((e) => e.capName === input.capName)
        if (entry !== undefined)
          entry.providerAddonId = input.active ? input.wrapperAddonId : entry.nativeAddonId
      },
    }),
  }
})
vi.mock('../../customize-draft', () => ({
  useDraftSection: (_id: string, section: NonNullable<typeof store.section>) => {
    store.section = section
  },
}))

import { useProviders } from '../ProviderRows'

function deviceOf(id: number, type: DeviceType): DeviceInfo {
  return {
    id,
    name: `device ${id}`,
    stableId: `d${id}`,
    addonId: 'test',
    type,
    location: null,
    disabled: false,
    parentDeviceId: null,
    online: true,
    features: [],
    isCamera: type === DeviceType.Camera,
    config: {},
    integrationId: 'int_test',
  }
}
const camera = deviceOf(7, DeviceType.Camera)
const sensor = deviceOf(8, DeviceType.Sensor)
const native = (capName: string): Entry => ({
  capName,
  providerAddonId: 'native-a',
  providerNodeId: 'hub',
  nativeAddonId: 'native-a',
})

beforeEach(() => {
  store.entries = [native('snapshot'), native('stream')]
  store.bindable = [
    { capName: 'snapshot', wrappers: ['stream-broker'] },
    { capName: 'stream', wrappers: ['stream-broker'] },
  ]
  store.calls = []
  store.refetches = 0
  store.reject = new Set()
  store.refetchError = null
  store.section = null
})

function pickBoth(result: { current: ReturnType<typeof useProviders> }): void {
  act(() => result.current.pick('snapshot', 'stream-broker'))
  act(() => result.current.pick('stream', 'stream-broker'))
}

describe('useProviders', () => {
  it('Save sends one setWrapperActive per picked row, refetches, then clears the draft', async () => {
    const { result, rerender } = renderHook(() => useProviders(camera))
    pickBoth(result)
    expect(store.section?.pendingCount).toBe(2)
    let reason: string | null = 'unset'
    await act(async () => {
      reason = (await store.section?.save()) ?? null
    })
    expect(reason).toBeNull()
    expect(store.calls).toEqual([
      {
        deviceId: 7,
        capName: 'snapshot',
        wrapperAddonId: 'stream-broker',
        active: true,
      },
      {
        deviceId: 7,
        capName: 'stream',
        wrapperAddonId: 'stream-broker',
        active: true,
      },
    ])
    expect(store.refetches).toBe(1)
    rerender() // the refetch answered: the rows show the wrapper
    expect(result.current.rows.map((r) => r.activeId)).toEqual(['stream-broker', 'stream-broker'])
    expect(result.current.draft).toEqual({})
    expect(store.section?.pendingCount).toBe(0)
  })

  it('a Save whose read-back failed says the providers were switched but the list is stale', async () => {
    store.refetchError = new Error('hub unreachable')
    const { result } = renderHook(() => useProviders(camera))
    act(() => result.current.pick('snapshot', 'stream-broker'))
    let reason: string | null = null
    await act(async () => {
      reason = (await store.section?.save()) ?? null
    })
    expect(store.calls).toHaveLength(1)
    expect(reason).toContain('switched')
    expect(reason).toContain('hub unreachable')
    expect(result.current.draft).toEqual({})
  })

  it('a rejected row keeps its pick and is named; the others landed and settle', async () => {
    store.reject = new Set(['stream'])
    const { result, rerender } = renderHook(() => useProviders(camera))
    pickBoth(result)
    let reason: string | null = null
    await act(async () => {
      reason = (await store.section?.save()) ?? null
    })
    rerender() // the refetch answered: the bindings now show what landed
    expect(store.calls.map((c) => c.capName)).toEqual(['snapshot', 'stream'])
    expect(reason).toContain('stream: refused stream')
    expect(reason).not.toContain('snapshot')
    expect(store.refetches).toBe(1)
    expect(result.current.draft).toEqual({ stream: 'stream-broker' })
    expect(store.section?.pendingCount).toBe(1)
    expect(result.current.rows.find((r) => r.capName === 'snapshot')?.activeId).toBe(
      'stream-broker',
    )
  })

  it('drops a pick when the binding changed underneath it', () => {
    const { result, rerender } = renderHook(() => useProviders(camera))
    act(() => result.current.pick('snapshot', 'stream-broker'))
    expect(result.current.draft).toEqual({ snapshot: 'stream-broker' })
    // Another operator switched the same cap to the wrapper, then back to native elsewhere.
    store.entries = [{ ...native('snapshot'), providerAddonId: 'stream-broker' }, native('stream')]
    rerender()
    expect(result.current.draft).toEqual({})
    expect(store.section?.pendingCount).toBe(0)
    // It does not come back when the binding returns to the state the pick was made against.
    store.entries = [native('snapshot'), native('stream')]
    rerender()
    expect(result.current.draft).toEqual({})
  })

  it('keeps a pick whose binding did not move', () => {
    const { result, rerender } = renderHook(() => useProviders(camera))
    act(() => result.current.pick('snapshot', 'stream-broker'))
    store.entries = [native('snapshot'), { ...native('stream'), providerAddonId: 'stream-broker' }]
    rerender()
    expect(result.current.draft).toEqual({ snapshot: 'stream-broker' })
  })

  it('a non-camera device with no wrapper to choose lists nothing (the old camera-only tab had no section for it either)', () => {
    store.entries = [native('motion-sensor'), native('battery')]
    store.bindable = [
      { capName: 'motion-sensor', wrappers: [] },
      { capName: 'battery', wrappers: [] },
    ]
    const { result } = renderHook(() => useProviders(sensor))
    expect(result.current.ready).toBe(true)
    expect(result.current.rows).toEqual([])
  })

  it('a non-camera device does list a cap a wrapper can serve (the choice is per capability, not per device kind)', () => {
    store.entries = [native('numeric-sensor')]
    store.bindable = [{ capName: 'numeric-sensor', wrappers: ['derived-values'] }]
    const { result } = renderHook(() => useProviders(sensor))
    expect(result.current.rows.map((r) => r.capName)).toEqual(['numeric-sensor'])
  })
})
