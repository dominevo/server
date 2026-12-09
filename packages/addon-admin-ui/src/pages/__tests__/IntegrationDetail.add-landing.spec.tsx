/**
 * IntegrationDetail: the `?add=1` landing (set by the wizard for a standalone integration) opens
 * the Add device modal on its own history entry, consumes `add`, and Back closes the modal.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const scope = vi.hoisted(() => ({
  description: undefined as undefined | Record<string, unknown>,
  /** What the provider states for the selected instance (`IntegrationInstance.addDevice`). */
  addDevice: undefined as undefined | 'scan' | 'children' | 'none',
  getInstanceError: false,
  /** The addon holds `integration-instances` (false = a legacy discovery provider). */
  holder: true,
  describeError: false,
  seen: [] as { canScan: boolean | null; scanFailure: string | null }[],
}))
const fleetReads = vi.hoisted(() => ({ calls: [] as unknown[][] }))
const switches = vi.hoisted(() => ({
  instance: vi.fn(),
  fixed: vi.fn(),
  remove: vi.fn(),
  removeInstance: vi.fn(),
}))
const integrationSettingsRead = vi.hoisted(() =>
  vi.fn(() => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() })),
)

const BASE_INTEGRATION = {
  id: 'int_unifi',
  addonId: 'provider-unifi',
  name: 'UniFi',
  enabled: true,
  processState: 'running',
  kind: 'device-adoption',
}
const DEVICES: unknown[] = []

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  // Defined HERE, not at module top level. `vi.mock` is hoisted above every
  // top-level binding, so a factory that closes over one crashes with
  // "Cannot access X before initialization" the moment anything makes the
  // mocked module load earlier — which importing one of its exports does.
  const mutationStub = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
  const emptyQuery = () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() })
  return {
    ...actual,
    useSystem: () => ({ trpcClient: {} }),
    useDeviceManagerListAll: (...args: unknown[]) => {
      fleetReads.calls.push(args)
      return { data: DEVICES, isLoading: false, isError: false, refetch: vi.fn() }
    },
    useIntegrationsGet: () => ({
      data: BASE_INTEGRATION,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    }),
    // Membership is resolved against `integrations.list` (the one rule).
    useIntegrationsList: () => ({
      data: [BASE_INTEGRATION],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    }),
    useIntegrationsGetAvailableTypes: () => ({
      data: [
        { addonId: 'provider-unifi', name: 'UniFi', kind: 'device-adoption', brokerKind: null },
      ],
      isSuccess: true,
      isLoading: false,
      isError: false,
    }),
    useAddonSettingsGetIntegrationSettings: integrationSettingsRead,
    // The addon IS a discovery provider (it finds NEW consoles on the LAN).
    useDeviceManagerDiscoveryProviders: () => ({
      data: { providers: [{ addonId: 'provider-unifi', label: 'UniFi' }] },
      isPending: false,
    }),
    useAddonsListCapabilityProviders: () => ({
      data: scope.holder ? [{ addonId: 'provider-unifi' }] : [],
      isPending: false,
    }),
    useIntegrationInstancesDescribe: () =>
      scope.describeError
        ? { data: undefined, isPending: false, isError: true, error: new Error('describe refused') }
        : { data: scope.description, isPending: false, isError: false, error: null },
    useIntegrationInstancesGetInstance: () =>
      scope.getInstanceError
        ? { data: undefined, isPending: false, isError: true, error: new Error('instance refused') }
        : {
            data: { id: 'int_unifi', addDevice: scope.addDevice },
            isPending: false,
            isError: false,
            error: null,
          },
    useIntegrationInstancesSetInstanceEnabled: () => ({
      mutate: switches.instance,
      isPending: false,
    }),
    useIntegrationsUpdate: () => ({ mutate: switches.fixed, isPending: false }),
    useIntegrationsDelete: () => ({ mutateAsync: switches.remove, isPending: false }),
    useIntegrationInstancesDeleteInstance: () => ({
      mutateAsync: switches.removeInstance,
      isPending: false,
    }),
    useAddonsRestartAddon: mutationStub,
    useDeviceManagerRemove: mutationStub,
    useDeviceManagerDisable: mutationStub,
    useDeviceManagerEnable: mutationStub,
  }
})

vi.mock('../../components/integrations/AddDeviceDialog', () => ({
  AddDeviceDialog: () => null,
}))
vi.mock('../../components/integrations/AdoptDevicesModal', () => ({
  AdoptDevicesModal: () => null,
}))
vi.mock('../../components/integrations/IntegrationInstanceEditor', () => ({
  IntegrationInstanceEditor: () => null,
}))
vi.mock('../../components/integrations/ScanNetworkModal', () => ({
  ScanNetworkModal: () => null,
}))
vi.mock('../../components/settings/NodeAddonsSettingsPanel', () => ({
  NodeAddonsSettingsPanel: () => null,
}))

vi.mock('../../components/integrations/AddDeviceModal', () => ({
  AddDeviceModal: (props: { canScan: boolean | null; scanFailure?: string | null }) => {
    scope.seen.push({ canScan: props.canScan, scanFailure: props.scanFailure ?? null })
    return <div data-testid="add-device-modal" />
  },
}))

const { IntegrationDetailPage } = await import('../IntegrationDetail')

function renderLanding(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ConfirmDialogProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/integrations/:addonId" element={<IntegrationDetailPage />} />
          </Routes>
        </BrowserRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
}

describe('IntegrationDetail ?add=1 landing', () => {
  beforeEach(() => {
    scope.holder = true
    scope.description = { kinds: [] }
    scope.addDevice = 'scan'
    window.history.replaceState(null, '', '/integrations/provider-unifi?instance=int_unifi&add=1')
  })

  it('opens the modal, keeps it open, and leaves the URL as add-device only', async () => {
    renderLanding()
    await waitFor(() => expect(screen.getByTestId('add-device-modal')).toBeTruthy())
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.getByTestId('add-device-modal')).toBeTruthy()
    const params = new URLSearchParams(window.location.search)
    expect(params.get('add')).toBeNull()
    expect(params.get('add-device')).toBe('1')
    expect(params.get('instance')).toBe('int_unifi')
  })

  it('Back closes the modal and stays on the page (it does not reopen)', async () => {
    renderLanding()
    await waitFor(() => expect(screen.getByTestId('add-device-modal')).toBeTruthy())
    window.history.back()
    await waitFor(() => expect(screen.queryByTestId('add-device-modal')).toBeNull())
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('add-device-modal')).toBeNull()
    expect(window.location.pathname).toBe('/integrations/provider-unifi')
  })
})
