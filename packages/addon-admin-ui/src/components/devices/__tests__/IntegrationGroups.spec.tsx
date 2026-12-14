// @vitest-environment jsdom
/**
 * The By integration groups: nothing is claimed before the queries answered, a provider with no
 * instance is a collapsed "Set up" group, and an instance group carries the brand and the count.
 */
import { deviceIntegrationResolver, type UseDeviceProxyTrpc } from '@dominevo/ui-library'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useAddonsListCapabilityProviders: () => ({ data: [] }),
  useIntegrationInstancesGetInstance: () => ({ data: undefined }),
  useIntegrationInstancesDescribe: () => ({ data: undefined }),
}))

import { IntegrationGroups } from '../IntegrationGroups'

const trpc: UseDeviceProxyTrpc = {
  deviceManager: {
    getBindings: {
      query: () => Promise.reject(new Error('unused: these groups hold no device')),
    },
  },
}

const common = {
  devices: [],
  integrationIdOf: () => null,
  trpc,
  integrationOf: deviceIntegrationResolver(undefined),
  resolveIntegrationIcon: () => null,
  resolveParent: () => null,
  onNavigate: vi.fn(),
  onAddDevice: vi.fn(),
  onSetUp: vi.fn(),
}

const types = [
  { addonId: 'provider-reolink', name: 'Reolink' },
  { addonId: 'provider-hue', name: 'Hue' },
]

function view(props: Partial<Parameters<typeof IntegrationGroups>[0]>) {
  return render(
    <MemoryRouter>
      <IntegrationGroups providerTypes={types} instances={[]} {...common} {...props} />
    </MemoryRouter>,
  )
}

describe('IntegrationGroups', () => {
  it('claims nothing while either query is unanswered', () => {
    view({ instances: null })
    expect(screen.getByTestId('devices-groups-pending')).toBeTruthy()
    expect(screen.queryByTestId('devices-groups')).toBeNull()
  })

  it('names the brand beside the instance and lists a provider with no instance as Set up', () => {
    view({
      instances: [
        {
          id: 'i1',
          addonId: 'provider-reolink',
          name: 'Garage Home Hub',
          enabled: true,
        },
      ],
    })
    expect(screen.getByText('Reolink · Garage Home Hub')).toBeTruthy()
    const setup = screen.getByTestId('devices-group-setup-provider-hue')
    expect(within(setup).getByText('Not set up yet')).toBeTruthy()
    expect(screen.getByTestId('devices-group-setup-provider-hue-button')).toBeTruthy()
  })

  it('still shows a provider whose only instance is disabled and owns no device', () => {
    view({
      instances: [
        {
          id: 'i1',
          addonId: 'provider-reolink',
          name: 'Parked hub',
          enabled: false,
        },
      ],
    })
    const group = screen.getByTestId('devices-group-i1')
    expect(within(group).getByText('Disabled')).toBeTruthy()
    expect(screen.queryByTestId('devices-group-add-i1')).toBeNull()
    // It is an instance, not a missing one: no Set up offered for its provider.
    expect(screen.queryByTestId('devices-group-setup-provider-reolink')).toBeNull()
  })

  it('Add and Set up hand the choice to the flow instead of navigating', () => {
    const onAddDevice = vi.fn()
    const onSetUp = vi.fn()
    view({
      onAddDevice,
      onSetUp,
      instances: [
        {
          id: 'i1',
          addonId: 'provider-reolink',
          name: 'Garage Home Hub',
          enabled: true,
        },
      ],
    })
    fireEvent.click(screen.getByTestId('devices-group-add-i1'))
    expect(onAddDevice).toHaveBeenCalledWith('provider-reolink', 'i1')
    fireEvent.click(screen.getByTestId('devices-group-setup-provider-hue-button'))
    expect(onSetUp).toHaveBeenCalledWith('provider-hue')
  })
})
