// @vitest-environment jsdom
/**
 * The By integration groups: nothing is claimed before the queries answered, a provider with no
 * instance is a collapsed "Set up" group, and an instance group carries the brand and the count.
 */
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useAddonsListCapabilityProviders: () => ({ data: [] }),
  useIntegrationInstancesGetInstance: () => ({ data: undefined }),
  useIntegrationInstancesDescribe: () => ({ data: undefined }),
}))

import { IntegrationGroups } from '../IntegrationGroups'

const common = {
  devices: [],
  integrationIdOf: () => null,
  trpc: {} as never,
  integrationOf: () => ({ kind: 'unknown' }) as never,
  resolveIntegrationIcon: () => null,
  resolveParent: () => null,
  onNavigate: vi.fn(),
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
        { id: 'i1', addonId: 'provider-reolink', name: 'Garage Home Hub', enabled: true },
      ],
    })
    expect(screen.getByText('Reolink · Garage Home Hub')).toBeTruthy()
    const setup = screen.getByTestId('devices-group-setup-provider-hue')
    expect(within(setup).getByText('Not set up yet')).toBeTruthy()
    expect(screen.getByTestId('devices-group-setup-provider-hue-button')).toBeTruthy()
  })
})
