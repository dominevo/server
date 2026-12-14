/**
 * "Add devices" on an area: the ticked ids are assigned to THAT area, a device
 * already in it is shown locked and never re-assigned.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { installDialogPolyfill } from '../../components/device/customize/assignments/__tests__/dialog-polyfill'

const setArea = vi.fn()

const AREAS = [
  { id: 'kitchen', name: 'Kitchen', parentId: null },
  { id: 'hall', name: 'Hall', parentId: null },
]
const device = (id: number, name: string, areaId: string | null) => ({
  id,
  name,
  type: 'sensor',
  stableId: `s-${String(id)}`,
  role: null,
  online: true,
  parentDeviceId: null,
  areaId,
})
const DEVICES = [
  device(1, 'Counter sensor', 'kitchen'),
  device(2, 'Spare sensor', null),
  device(3, 'Hall lamp', 'hall'),
]

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  const mutation = { mutate: vi.fn(), isPending: false }
  return {
    ...actual,
    useDeviceManagerListAreas: () => ({ data: AREAS, isLoading: false }),
    useDeviceManagerListAll: () => ({ data: DEVICES, isLoading: false }),
    useDeviceManagerEnsureArea: () => mutation,
    useDeviceManagerUpdateArea: () => mutation,
    useDeviceManagerDeleteArea: () => mutation,
    useDeviceManagerSetDeviceArea: () => ({ mutate: setArea, isPending: false }),
  }
})

import { AreasPage } from '../Areas'

beforeAll(() => {
  installDialogPolyfill()
  class FakeResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    writable: true,
    value: FakeResizeObserver,
  })
})
afterEach(cleanup)

describe('Areas: Add devices', () => {
  it('assigns the ticked ids to the open area and leaves a device already in it locked', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/system/settings?tab=areas&area=kitchen']}>
          <AreasPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Add devices/ }))
    const dialog = within(screen.getByTestId('add-many'))
    const locked = dialog.getByRole('checkbox', { name: /Counter sensor/ }) as HTMLInputElement
    expect(locked.checked).toBe(true)
    expect(locked.disabled).toBe(true)
    fireEvent.click(dialog.getByRole('checkbox', { name: /Spare sensor/ }))
    fireEvent.click(screen.getAllByRole('button', { name: /^Add 1/ })[0] as HTMLElement)
    expect(setArea).toHaveBeenCalledTimes(1)
    expect(setArea).toHaveBeenCalledWith({ deviceId: 2, areaId: 'kitchen' })
  })
})
