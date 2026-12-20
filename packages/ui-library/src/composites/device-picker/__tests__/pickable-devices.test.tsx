// @vitest-environment jsdom
//
// The device-picker reads (provider label, area) come from the pickable-entities
// source, devices only — never `deviceManager.listAll` — and an unreadable device
// list is a failed read, never an empty fleet (planning#1348, D315).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useDeviceProviderLabelsWith } from '../device-provider-label.js'
import { usePickerDeviceAreas } from '../device-picker-grouping.js'
import { PickableDevicesUnreadableError, readPickableDevices } from '../pickable-devices.js'

const DEVICE_A = {
  kind: 'device',
  deviceId: 7,
  name: 'Phone',
  type: 'sensor',
  addonId: 'prov-a',
  areaId: 'area-hall',
} as const
const DEVICE_B = {
  kind: 'device',
  deviceId: 8,
  name: 'Lamp',
  type: 'light',
  addonId: 'prov-b',
} as const
const ACTION = {
  kind: 'action',
  actionId: 'x',
  name: 'X',
  source: 'internal',
  stepCount: 0,
} as const

interface Answer {
  readonly entries: readonly unknown[]
  readonly unreadable: readonly string[]
}

// The fake carries only what these hooks call; the mocked useSystem hands it
// over untyped, as the other ui-library specs do, so no cast is needed.
type FakeClient = {
  pickableEntities: { list: { query: ReturnType<typeof vi.fn> } }
  deviceManager: { listAll: { query: ReturnType<typeof vi.fn> } }
  addons: { list: { query: () => Promise<{ manifest: { id: string; name: string } }[]> } }
}

function fakeClient(answer: Answer): {
  client: FakeClient
  list: ReturnType<typeof vi.fn>
  listAll: ReturnType<typeof vi.fn>
} {
  const list = vi.fn(async () => answer)
  const listAll = vi.fn(async () => [])
  const client: FakeClient = {
    pickableEntities: { list: { query: list } },
    deviceManager: { listAll: { query: listAll } },
    addons: {
      list: {
        query: async () => [
          { manifest: { id: 'prov-a', name: 'Alpha' } },
          { manifest: { id: 'prov-b', name: 'Beta' } },
        ],
      },
    },
  }
  return { client, list, listAll }
}

let current: FakeClient
vi.mock('../../../contexts/system-context.js', () => ({
  useSystem: () => ({ trpcClient: current }),
}))

function wrapper({ children }: { children: ReactNode }): ReactNode {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

describe('readPickableDevices', () => {
  it('asks for devices only and returns the device entries', async () => {
    const { client, list } = fakeClient({ entries: [DEVICE_A, ACTION], unreadable: [] })
    const devices = await readPickableDevices(client)
    expect(list).toHaveBeenCalledWith({ kinds: ['device'] })
    expect(devices.map((d) => d.deviceId)).toEqual([7])
  })

  it('throws when the device source was unreadable, not an empty list', async () => {
    const { client } = fakeClient({ entries: [], unreadable: ['device'] })
    await expect(readPickableDevices(client)).rejects.toBeInstanceOf(PickableDevicesUnreadableError)
  })

  it('does not treat another unreadable source as an unreadable device list', async () => {
    const { client } = fakeClient({ entries: [DEVICE_B], unreadable: ['action'] })
    await expect(readPickableDevices(client)).resolves.toHaveLength(1)
  })
})

describe('useDeviceProviderLabelsWith', () => {
  it('names each device by its provider addon, read from the picker source', async () => {
    const { client, listAll } = fakeClient({ entries: [DEVICE_A, DEVICE_B], unreadable: [] })
    const { result } = renderHook(() => useDeviceProviderLabelsWith(client, true), { wrapper })
    await waitFor(() => expect(result.current.size).toBe(2))
    expect(result.current.get(7)).toBe('Alpha')
    expect(result.current.get(8)).toBe('Beta')
    expect(listAll).not.toHaveBeenCalled()
  })

  it('draws no label from an unreadable device list', async () => {
    const { client, list } = fakeClient({ entries: [DEVICE_A], unreadable: ['device'] })
    const { result } = renderHook(() => useDeviceProviderLabelsWith(client, true), { wrapper })
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(result.current.size).toBe(0)
  })
})

describe('usePickerDeviceAreas', () => {
  it('answers each device area from the picker source; no area is null', async () => {
    const { client, listAll } = fakeClient({ entries: [DEVICE_A, DEVICE_B], unreadable: [] })
    current = client
    const { result } = renderHook(() => usePickerDeviceAreas(true), { wrapper })
    await waitFor(() => expect(result.current.state).toBe('answered'))
    const read = result.current
    if (read.state !== 'answered') throw new Error('not answered')
    expect(read.byDevice.get(7)).toBe('area-hall')
    expect(read.byDevice.get(8)).toBeNull()
    expect(listAll).not.toHaveBeenCalled()
  })

  it('is failed, not answered-with-no-areas, when the device source is unreadable', async () => {
    current = fakeClient({ entries: [], unreadable: ['device'] }).client
    const { result } = renderHook(() => usePickerDeviceAreas(true), { wrapper })
    await waitFor(() => expect(result.current.state).toBe('failed'))
  })
})
