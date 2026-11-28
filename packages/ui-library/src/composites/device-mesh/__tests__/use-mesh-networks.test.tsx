// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { classifyDeviceNativePresence } from '../../../hooks/use-capability-presence'

/** The registry row of a device-native cap: declared, never any addon provider. */
const registryRow = { name: 'device-mesh', mode: 'collection', providers: [], activeProvider: null }
const searchState = {
  status: 'success' as 'pending' | 'error' | 'success',
  data: { items: [{ id: 6031, compatible: true }], nextCursor: null } as
    | { items: { id: number; compatible: boolean }[]; nextCursor: null }
    | undefined,
}

vi.mock('../../../trpc-react', () => ({
  trpc: {
    useUtils: () => ({ deviceMesh: { getTopology: { fetch: async () => null } } }),
    capabilities: {
      getCapability: { useQuery: () => ({ status: 'success', data: registryRow }) },
    },
    deviceManager: {
      search: {
        useQuery: () => ({
          ...searchState,
          isError: searchState.status === 'error',
          isFetching: false,
          refetch: () => undefined,
        }),
      },
    },
  },
}))

import { useMeshNetworks } from '../use-mesh-networks'

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)

describe('useMeshNetworks presence (device-native cap)', () => {
  it('is present when the search finds a mesh device although the registry lists no provider', () => {
    searchState.status = 'success'
    searchState.data = { items: [{ id: 6031, compatible: true }], nextCursor: null }
    const { result } = renderHook(() => useMeshNetworks(), { wrapper })
    expect(result.current.presence).toBe('present')
  })

  it('is absent only when the search answered with no compatible device', () => {
    searchState.status = 'success'
    searchState.data = { items: [], nextCursor: null }
    const { result } = renderHook(() => useMeshNetworks(), { wrapper })
    expect(result.current.presence).toBe('absent')
  })

  it('is pending while unanswered and unknown on failure', () => {
    searchState.status = 'pending'
    searchState.data = undefined
    expect(renderHook(() => useMeshNetworks(), { wrapper }).result.current.presence).toBe('pending')
    searchState.status = 'error'
    expect(renderHook(() => useMeshNetworks(), { wrapper }).result.current.presence).toBe('unknown')
  })
})

describe('classifyDeviceNativePresence', () => {
  it('ignores incompatible devices', () => {
    expect(
      classifyDeviceNativePresence({ status: 'success', data: { items: [{ compatible: false }] } }),
    ).toBe('absent')
  })
})
