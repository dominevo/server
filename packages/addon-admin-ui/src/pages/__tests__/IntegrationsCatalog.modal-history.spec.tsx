/**
 * Integrations catalog: the wizard and the network scan are URL-owned modals (`?wizard=1`,
 * `?scan=1`) that push a history entry, so Back closes them and closing goes back over the entry.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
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

import { IntegrationsPage } from '../Integrations'

function renderPage(): ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <IntegrationsPage />
      </BrowserRouter>
    </QueryClientProvider>
  )
}

describe('Integrations catalog modals live in the URL history', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/integrations')
  })

  it('the wizard opens on a pushed entry and Back closes it, staying on the page', async () => {
    render(renderPage())
    const start = window.history.length
    fireEvent.click(screen.getByRole('button', { name: /new integration/i }))
    expect(screen.getByTestId('wizard-open')).toBeTruthy()
    expect(window.history.length).toBeLessThanOrEqual(start + 1)
    expect(window.location.search).toBe('?wizard=1')
    window.history.back()
    await waitFor(() => expect(screen.queryByTestId('wizard-open')).toBeNull())
    expect(window.location.pathname).toBe('/integrations')
    expect(window.location.search).toBe('')
  })

  it('closing the scan modal goes back over its entry: no stale entry', async () => {
    render(renderPage())
    const start = window.history.length
    fireEvent.click(screen.getByTitle('Scan the local network for devices'))
    expect(screen.getByTestId('scan-open')).toBeTruthy()
    fireEvent.click(screen.getByTestId('scan-open'))
    await waitFor(() => expect(screen.queryByTestId('scan-open')).toBeNull())
    expect(window.location.search).toBe('')
    expect(window.history.length).toBeLessThanOrEqual(start + 1)
  })

  it('a link with ?scan=1 shows the modal on load', () => {
    window.history.replaceState(null, '', '/integrations?scan=1')
    render(renderPage())
    expect(screen.getByTestId('scan-open')).toBeTruthy()
  })

  it('a Back-close of a seeded wizard clears the seed too', async () => {
    window.history.replaceState(null, '', '/integrations?setup=provider-x')
    render(renderPage())
    await waitFor(() => expect(screen.getByTestId('wizard-open')).toBeTruthy())
    expect(screen.getByTestId('wizard-seed').textContent).toBe('provider-x')
    window.history.back()
    await waitFor(() => expect(screen.queryByTestId('wizard-open')).toBeNull())
    await waitFor(() => expect(screen.getByTestId('wizard-seed').textContent).toBe('none'))
  })
})
