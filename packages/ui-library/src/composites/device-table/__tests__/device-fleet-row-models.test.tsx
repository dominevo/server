// @vitest-environment jsdom
/**
 * The row models a fleet list reads are asked for in ONE batched query keyed on
 * the rows ON SCREEN, not on the head of the whole fleet: after a filter, a sort
 * or on a later page the visible rows still share one request.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeviceType } from '@dominevo/types'
import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import type { DeviceItemDevice } from '../../device-item/helpers'
import { DeviceFleetTable } from '../device-fleet-table'

const h = vi.hoisted(() => ({ inputs: [] as string[] }))

vi.mock('../../../generated/system-hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../generated/system-hooks')>()),
  // The Hardware column's full listing of the rows on screen: not under test here.
  useDeviceManagerListAll: () => ({ data: undefined }),
  useHeroLayoutGetRowModels: (input: { readonly deviceIds: readonly number[] }) => {
    h.inputs.push(JSON.stringify(input.deviceIds))
    return {
      status: 'pending',
      data: undefined,
      refetch: async () => undefined,
    }
  },
}))

vi.mock('../../hero-model/use-hero-live-refresh', () => ({
  useHeroLiveRefresh: () => undefined,
}))

beforeAll(() => {
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    writable: true,
    value: RO,
  })
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

beforeEach(() => {
  window.history.replaceState(null, '', '/devices')
  localStorage.clear()
  h.inputs.length = 0
})

const trpc = {
  deviceManager: {
    getBindings: { query: async () => ({ deviceId: 0, entries: [] }) },
  },
} as unknown as UseDeviceProxyTrpc

const sensor = (id: number): DeviceItemDevice => ({
  id,
  stableId: `s-${id}`,
  addonId: 'rtsp',
  type: DeviceType.Sensor,
  name: `Probe ${id}`,
  online: true,
  disabled: false,
  parentDeviceId: null,
  role: null,
})

describe('<DeviceFleetTable> row models', () => {
  it('after a filter, rows beyond the first 200 of the fleet share ONE batched query with the others', () => {
    const devices = Array.from({ length: 260 }, (_, i) => sensor(i + 1))
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={qc}>
        <ConfirmDialogProvider>
          <DeviceFleetTable trpc={trpc} devices={devices} />
        </ConfirmDialogProvider>
      </QueryClientProvider>,
    )
    h.inputs.length = 0
    // Probe 25 sits inside the head of the fleet, Probe 250..259 outside it.
    fireEvent.change(screen.getByLabelText('Search devices by name, stableId or tag'), {
      target: { value: 'Probe 25' },
    })
    expect(screen.getByText('Probe 259')).toBeTruthy()
    const settled = new Set(h.inputs.slice(-11))
    expect(settled.size).toBe(1)
    expect([...settled][0]).toBe(
      JSON.stringify([25, 250, 251, 252, 253, 254, 255, 256, 257, 258, 259]),
    )
  })
})
