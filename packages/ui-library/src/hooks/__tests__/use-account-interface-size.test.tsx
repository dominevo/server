// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The `admin.interface` row: read, compare-and-set write, applied to the root. */

interface Row {
  readonly namespace: string
  readonly value: unknown
  readonly revision: number
}

let rows: readonly Row[]
const get = vi.fn()
const put = vi.fn()

vi.mock('../../contexts/system-context', () => ({
  useSystem: () => ({
    trpcClient: { preferences: { get: { query: get }, put: { mutate: put } } },
  }),
}))

import { InterfaceSizeFromServer } from '../../contexts/interface-size-from-server'
import { useAccountInterfaceSize } from '../use-account-interface-size'

function wrapper({ children }: { readonly children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  rows = []
  get.mockReset()
  put.mockReset()
  get.mockImplementation(async () => ({ rows }))
  document.documentElement.style.removeProperty('--interface-scale')
  window.localStorage.clear()
})

describe('useAccountInterfaceSize', () => {
  it('is the default until the row answers, then reads the stored size', async () => {
    rows = [{ namespace: 'admin.interface', value: { size: 'large' }, revision: 2 }]
    const { result } = renderHook(() => useAccountInterfaceSize(), { wrapper })
    expect(result.current.status).toBe('pending')
    expect(result.current.value).toBe('default')
    await waitFor(() => expect(result.current.status).toBe('ok'))
    expect(result.current.value).toBe('large')
    expect(result.current.writable).toBe(true)
  })

  it('writes against the revision it read', async () => {
    rows = [{ namespace: 'admin.interface', value: { size: 'compact' }, revision: 4 }]
    put.mockResolvedValue({
      status: 'saved',
      row: { namespace: 'admin.interface', value: { size: 'large' }, revision: 5 },
    })
    const { result } = renderHook(() => useAccountInterfaceSize(), { wrapper })
    await waitFor(() => expect(result.current.status).toBe('ok'))
    await act(async () => {
      await result.current.update('large')
    })
    expect(put).toHaveBeenCalledWith({
      namespace: 'admin.interface',
      value: { size: 'large' },
      baseRevision: 4,
    })
    await waitFor(() => expect(result.current.value).toBe('large'))
  })

  it('never overwrites a row it cannot read', async () => {
    rows = [{ namespace: 'admin.interface', value: { size: 'huge' }, revision: 1 }]
    const { result } = renderHook(() => useAccountInterfaceSize(), { wrapper })
    await waitFor(() => expect(result.current.status).toBe('ok'))
    expect(result.current.writable).toBe(false)
    await expect(result.current.update('large')).rejects.toThrow(/not readable/)
    expect(put).not.toHaveBeenCalled()
  })
})

describe('InterfaceSizeFromServer', () => {
  it('sets --interface-scale on the root from the stored size', async () => {
    rows = [{ namespace: 'admin.interface', value: { size: 'large' }, revision: 1 }]
    render(
      <InterfaceSizeFromServer>
        <span />
      </InterfaceSizeFromServer>,
      { wrapper },
    )
    await waitFor(() =>
      expect(document.documentElement.style.getPropertyValue('--interface-scale')).toBe('1.125'),
    )
  })

  it('holds the per-viewer mirror while the server has not answered (no reflow on load)', async () => {
    window.localStorage.setItem('dominevo-interface-size', 'compact')
    get.mockImplementation(() => new Promise(() => undefined))
    render(
      <InterfaceSizeFromServer>
        <span />
      </InterfaceSizeFromServer>,
      { wrapper },
    )
    await waitFor(() =>
      expect(document.documentElement.style.getPropertyValue('--interface-scale')).toBe('0.9375'),
    )
  })

  it('lets the server win over the mirror, and refreshes the mirror', async () => {
    window.localStorage.setItem('dominevo-interface-size', 'compact')
    rows = [{ namespace: 'admin.interface', value: { size: 'large' }, revision: 1 }]
    render(
      <InterfaceSizeFromServer>
        <span />
      </InterfaceSizeFromServer>,
      { wrapper },
    )
    await waitFor(() =>
      expect(document.documentElement.style.getPropertyValue('--interface-scale')).toBe('1.125'),
    )
    expect(window.localStorage.getItem('dominevo-interface-size')).toBe('large')
  })

  it('ignores an unreadable mirror and survives blocked storage', async () => {
    window.localStorage.setItem('dominevo-interface-size', 'huge')
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    rows = []
    render(
      <InterfaceSizeFromServer>
        <span />
      </InterfaceSizeFromServer>,
      { wrapper },
    )
    await waitFor(() =>
      expect(document.documentElement.style.getPropertyValue('--interface-scale')).toBe('1'),
    )
    blocked.mockRestore()
  })
})
