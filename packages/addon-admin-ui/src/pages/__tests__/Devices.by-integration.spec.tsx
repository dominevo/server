// @vitest-environment jsdom
/**
 * The Devices "By integration" view files every device the List shows: a disabled or
 * system-managed instance still gets a group (with a status instead of Add), and the bulk
 * actions the List offers are reachable from a group's table.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const device = (id: number, name: string, integrationId: string) => ({
  id,
  name,
  stableId: `s-${id}`,
  addonId: 'provider-reolink',
  integrationId,
  type: 'camera',
  online: true,
  disabled: false,
  parentDeviceId: null,
  capabilities: [],
})
const instance = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  addonId: 'provider-reolink',
  name,
  enabled: true,
  processState: 'running',
  info: {},
  ...extra,
})

const integrations = [
  instance('int_live', 'Live hub'),
  instance('int_off', 'Parked hub', { enabled: false }),
  instance('int_sys', 'System hub', { info: { fixed: true } }),
]
const devices = [
  device(1, 'Front Door', 'int_live'),
  device(2, 'Backyard', 'int_off'),
  device(3, 'Garage', 'int_sys'),
]

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const stub = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
  return {
    ...actual,
    useIntegrationsList: () => ({ data: integrations, isLoading: false, refetch: vi.fn() }),
    useIntegrationsGetAvailableTypes: () => ({
      data: [{ addonId: 'provider-reolink', name: 'Reolink', iconUrl: null }],
      isError: false,
      refetch: vi.fn(),
    }),
    useDeviceManagerListAll: () => ({ data: devices, isLoading: false, refetch: vi.fn() }),
    useDeviceManagerRemove: stub,
    useDeviceManagerDisable: stub,
    useDeviceManagerEnable: stub,
    useAddonsList: () => ({ data: [] }),
    useAddonsListCapabilityProviders: () => ({ data: [] }),
    useIntegrationInstancesGetInstance: () => ({ data: undefined }),
    useIntegrationInstancesDescribe: () => ({ data: undefined }),
    useSystem: () => ({ trpcClient: {} }),
  }
})
vi.mock('../../hooks/useEventInvalidation', () => ({ useEventInvalidation: () => undefined }))

import { DevicesPage } from '../Devices'

function renderPage(view: 'list' | 'integration') {
  window.history.replaceState(null, '', `/devices?view=${view}`)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[window.location.pathname + window.location.search]}>
        <ConfirmDialogProvider>
          <DevicesPage />
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const NAMES = ['Front Door', 'Backyard', 'Garage']

describe('Devices By integration view', () => {
  beforeEach(() => localStorage.clear())

  it('shows every device the List shows, disabled and system-managed instances included', () => {
    const list = renderPage('list')
    const inList = NAMES.filter((name) => screen.queryByText(name) !== null)
    list.unmount()
    renderPage('integration')
    const inGroups = NAMES.filter((name) => screen.queryByText(name) !== null)
    expect(inList).toEqual(NAMES)
    expect(inGroups).toEqual(inList)
  })

  it('gives a disabled or system-managed instance a status and no Add button', () => {
    renderPage('integration')
    expect(screen.getByTestId('devices-group-add-int_live')).toBeTruthy()
    expect(screen.queryByTestId('devices-group-add-int_off')).toBeNull()
    expect(screen.queryByTestId('devices-group-add-int_sys')).toBeNull()
    expect(within(screen.getByTestId('devices-group-int_off')).getByText('Disabled')).toBeTruthy()
    expect(
      within(screen.getByTestId('devices-group-int_sys')).getByText('Managed by the system'),
    ).toBeTruthy()
  })

  it('offers the bulk actions in a group, as the List does', () => {
    renderPage('integration')
    const group = screen.getByTestId('devices-group-int_live')
    fireEvent.click(within(group).getByRole('button', { name: /select/i }))
    fireEvent.click(within(group).getAllByRole('checkbox')[0] as HTMLElement)
    expect(within(group).getByRole('button', { name: /disable/i })).toBeTruthy()
  })
})
