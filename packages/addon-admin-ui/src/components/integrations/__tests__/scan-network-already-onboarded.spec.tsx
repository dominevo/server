// @vitest-environment jsdom
/**
 * A candidate the provider already matched to a stored device (`alreadyOnboarded`)
 * is shown as "Already added" even when its stableId differs from the stored one
 * (scan key `host-<ip>` vs stored `mac-<mac>`), a gateway child included.
 */

import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const found = vi.hoisted(() => ({
  groups: [
    {
      addonId: 'reolink',
      label: 'Reolink',
      error: null,
      candidates: [
        {
          stableId: 'host-192.0.2.60',
          type: 'gateway',
          suggestedName: 'Home Hub',
          prefilledConfig: { host: '192.0.2.60' },
          alreadyOnboarded: true,
          onboardedDeviceId: 7,
          onboardedName: 'Hub in the hall',
        },
        {
          stableId: 'host-192.0.2.61',
          type: 'camera',
          suggestedName: 'Garden',
          prefilledConfig: {},
          parentStableId: 'host-192.0.2.60',
          alreadyOnboarded: true,
        },
        {
          stableId: 'host-192.0.2.63',
          type: 'camera',
          suggestedName: 'Porch',
          prefilledConfig: { host: '192.0.2.63' },
          alreadyOnboarded: true,
          onboardedDeviceId: 12,
          onboardedName: 'Hall camera',
          addedAs: { deviceId: 12, name: 'Hall camera', integration: 'Cameras' },
          target: { kind: 'none' },
        },
        {
          stableId: 'host-192.0.2.64',
          type: 'camera',
          suggestedName: 'Shed',
          prefilledConfig: { host: '192.0.2.64' },
          addedAs: null,
          target: { kind: 'integration', integrationId: 'i', name: 'Reolink', enabled: false },
        },
        {
          stableId: 'host-192.0.2.65',
          type: 'camera',
          suggestedName: 'Gate',
          prefilledConfig: { host: '192.0.2.65' },
          alreadyOnboarded: true,
          onboardedDeviceId: 15,
          onboardedName: 'Gate camera',
          addedAs: null,
          target: { kind: 'integration', integrationId: 'i', name: 'Reolink', enabled: false },
        },
        {
          stableId: 'host-192.0.2.62',
          type: 'camera',
          suggestedName: 'New one',
          prefilledConfig: { host: '192.0.2.62' },
        },
      ],
    },
  ],
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceManagerAdoptDevice: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerListAll: () => ({ data: [], isLoading: false }),
    useDeviceManagerDiscoverAllProviders: () => ({
      mutate: vi.fn(),
      isPending: false,
      isError: false,
      data: found,
    }),
    useDeviceManagerDiscoverProvider: () => ({
      mutate: vi.fn(),
      isPending: false,
      isError: false,
      data: undefined,
    }),
    useDeviceManagerProviderDiscoveryParamsSchema: () => ({ data: null, isLoading: false }),
    useLocalNetworkGetScanSubnets: () => ({ data: { subnets: [] }, refetch: vi.fn() }),
    useLocalNetworkSetScanSubnets: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

import { ScanNetworkModal } from '../ScanNetworkModal'

describe('Scan network modal — already onboarded candidates', () => {
  it('shows a provider-matched candidate and its child as already added, without an Add button', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ScanNetworkModal open onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const hub = screen.getByTestId('scan-row-host-192.0.2.60')
    expect(within(hub).getByText('Already added')).toBeTruthy()
    expect(within(hub).queryByRole('button')).toBeNull()
    expect(within(hub).getByText('Hub in the hall')).toBeTruthy()
    const child = screen.getByTestId('scan-row-host-192.0.2.61')
    expect(within(child).getByText('Already added')).toBeTruthy()
    expect(within(child).queryByRole('button')).toBeNull()
    const fresh = screen.getByTestId('scan-row-host-192.0.2.62')
    expect(within(fresh).queryByText('Already added')).toBeNull()
    expect(within(fresh).getByRole('button', { name: /add/i })).toBeTruthy()
  })

  function renderScan(pickMode: 'adopt' | 'fill'): void {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ScanNetworkModal open onClose={vi.fn()} pickMode={pickMode} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('names the device and the integration that already hold a camera found by another addon', () => {
    renderScan('adopt')
    const row = screen.getByTestId('scan-row-host-192.0.2.63')
    expect(
      within(row).getByRole('link', { name: 'Already added as Hall camera (Cameras)' }),
    ).toBeTruthy()
    expect(within(row).queryByRole('button')).toBeNull()
    expect(within(row).queryByRole('checkbox')).toBeNull()
  })

  it('offers nothing for a device whose integration is off, and says why', () => {
    renderScan('adopt')
    const row = screen.getByTestId('scan-row-host-192.0.2.64')
    expect(row.textContent).toContain('The integration Reolink is off')
    expect(within(row).queryByRole('button')).toBeNull()
    expect(within(row).queryByRole('checkbox')).toBeNull()
  })

  it('an own device is already added, also when its integration is off', () => {
    renderScan('adopt')
    const row = screen.getByTestId('scan-row-host-192.0.2.65')
    expect(within(row).getByText('Already added')).toBeTruthy()
    expect(within(row).getByText('Gate camera')).toBeTruthy()
    expect(row.textContent).not.toContain('is off')
  })

  it('a pick that fills a new integration form does not care that another one is off', () => {
    renderScan('fill')
    const row = screen.getByTestId('scan-row-host-192.0.2.64')
    expect(within(row).getByRole('button', { name: 'Use' })).toBeTruthy()
  })
})
