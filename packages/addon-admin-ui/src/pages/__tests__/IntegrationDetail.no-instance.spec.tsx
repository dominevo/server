/**
 * IntegrationDetail for an addon that has no instance yet (planning#1206 #3): the page must open
 * the create-integration-instance flow, never end on "Integration not found". Any provider.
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
const NO_INSTANCES: unknown[] = []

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
      data: undefined,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    }),
    // Membership is resolved against `integrations.list` (the one rule).
    useIntegrationsList: () => ({
      data: NO_INSTANCES,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    }),
    useIntegrationsGetAvailableTypes: () => ({
      data: [
        { addonId: 'provider-reolink', name: 'Reolink', kind: 'device-provider', brokerKind: null },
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

describe('IntegrationDetail without an instance', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/integrations/provider-reolink')
  })

  it('opens the setup flow of the addon instead of saying the integration was not found', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ConfirmDialogProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/integrations/:addonId" element={<IntegrationDetailPage />} />
              <Route path="/integrations" element={<div data-testid="catalog" />} />
            </Routes>
          </BrowserRouter>
        </ConfirmDialogProvider>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('catalog')).toBeTruthy())
    expect(window.location.pathname + window.location.search).toBe(
      '/integrations?setup=provider-reolink',
    )
    expect(screen.queryByText(/integration not found/i)).toBeNull()
  })
})
