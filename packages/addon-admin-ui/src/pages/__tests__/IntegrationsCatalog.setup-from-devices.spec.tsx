/**
 * Integrations catalog: the wizard and the network scan are URL-owned modals (`?wizard=1`,
 * `?scan=1`) that push a history entry, so Back closes them and closing goes back over the entry.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom'
import type { ReactElement } from 'react'

const integrations = [
  {
    id: 'int_reolink',
    addonId: 'provider-reolink',
    name: 'Reolink',
    enabled: true,
    processState: 'running',
  },
  {
    id: 'int_onvif',
    addonId: 'provider-onvif',
    name: 'ONVIF',
    enabled: true,
    processState: 'running',
  },
  // D659: "Blocks" creates composed devices; `composer` serves them.
  {
    id: 'int_0024',
    addonId: 'core-blocks',
    name: 'Blocks',
    enabled: true,
    processState: 'running',
  },
]

const devices = [
  {
    id: 1,
    name: 'Front Door',
    stableId: 'reo-1',
    addonId: 'provider-reolink',
    type: 'camera',
    online: true,
    enabled: true,
    capabilities: [],
  },
  {
    id: 2,
    name: 'Backyard',
    stableId: 'reo-2',
    addonId: 'provider-reolink',
    type: 'camera',
    online: true,
    enabled: true,
    capabilities: [],
  },
  {
    id: 4603,
    name: 'Porch (composto)',
    stableId: 'composed-porch',
    addonId: 'composer',
    integrationId: 'int_0024',
    type: 'camera',
    online: true,
    enabled: true,
    capabilities: [],
  },
]

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useIntegrationsList: () => ({
      data: integrations,
      isLoading: false,
      refetch: vi.fn(),
    }),
    useDeviceManagerListAll: () => ({
      data: devices,
      isLoading: false,
      refetch: vi.fn(),
    }),
    useIntegrationsGetAvailableTypes: () => ({
      data: [],
      isLoading: false,
      isError: false,
    }),
    useAddonsList: () => ({ data: [] }),
    useSystem: () => ({ trpcClient: {} }),
  }
})

vi.mock('../../hooks/useEventInvalidation', () => ({
  useEventInvalidation: () => undefined,
}))

vi.mock('../../components/integrations/IntegrationWizard', () => ({
  IntegrationWizard: ({
    open,
    onClose,
    seed,
  }: {
    open: boolean
    onClose: () => void
    seed: { addonId: string } | null
  }) => (
    <>
      <span data-testid="wizard-seed">{seed?.addonId ?? 'none'}</span>
      {open ? (
        <button type="button" data-testid="wizard-open" onClick={onClose}>
          wizard
        </button>
      ) : null}
    </>
  ),
}))

vi.mock('../../components/integrations/DiscoveredProposalsSection', () => ({
  useDiscoveryProposals: () => ({ count: 0, refresh: vi.fn() }),
  DiscoveryProposalPill: () => null,
}))

vi.mock('../../components/integrations/ScanNetworkModal', () => ({
  ScanNetworkModal: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <button type="button" data-testid="scan-open" onClick={onClose}>
        scan
      </button>
    ) : null,
}))

import { useModalUrlOpenState } from '@dominevo/ui-library'
import { setupIntegrationUrl } from '../../lib/add-device-targets'
import { IntegrationsPage } from '../Integrations'

/** The Devices page as far as this flow goes: its Add device dialog is `?dlg=add-device`, and
 *  picking an unconfigured integration leaves for the setup wizard the way `AddDevicePicker` does. */
function DevicesStub(): ReactElement {
  const navigate = useNavigate()
  const [open, setOpen] = useModalUrlOpenState('dlg', 'add-device')
  return open ? (
    <button
      type="button"
      data-testid="pick"
      onClick={() => navigate(setupIntegrationUrl('provider-reolink'), { replace: true })}
    >
      pick
    </button>
  ) : (
    <button type="button" data-testid="add" onClick={() => setOpen(true)}>
      add
    </button>
  )
}

function renderApp(): ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Routes>
          <Route path="/devices" element={<DevicesStub />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

describe('Set up from Devices -> Add device opens the wizard', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/devices')
  })

  it('opens the wizard on the chosen provider, keeps it open, and consumes ?setup', async () => {
    render(renderApp())
    fireEvent.click(screen.getByTestId('add'))
    fireEvent.click(screen.getByTestId('pick'))
    await waitFor(() => expect(screen.getByTestId('wizard-open')).toBeTruthy())
    expect(screen.getByTestId('wizard-seed').textContent).toBe('provider-reolink')
    // Give a late close (a pending back, a stale effect) the time to land.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200))
    })
    expect(screen.getByTestId('wizard-open')).toBeTruthy()
    expect(window.location.pathname).toBe('/integrations')
    expect(new URLSearchParams(window.location.search).has('setup')).toBe(false)
    expect(new URLSearchParams(window.location.search).get('wizard')).toBe('1')
  })
})
