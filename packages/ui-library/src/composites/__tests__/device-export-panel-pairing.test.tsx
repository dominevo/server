/**
 * The export table's "Pairing" column (planning#878): present only when an exposed device carries
 * its OWN `setup` (a HomeKit camera published as its own accessory), absent otherwise.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let exposedDevices: readonly unknown[] = []

const DEVICES = [
  {
    id: 1,
    stableId: 'reolink:aaa',
    addonId: 'provider-reolink',
    type: 'camera',
    name: 'Garden cam',
    online: true,
    disabled: false,
    parentDeviceId: null,
  },
]

vi.mock('../../generated/system-hooks', () => ({
  useDeviceExportGetStatus: () => ({
    data: { linkState: 'linked', exposedDeviceCount: 1 },
    isLoading: false,
  }),
  useDeviceExportListExposedDevices: () => ({
    data: exposedDevices,
    isLoading: false,
  }),
  useDeviceExportListInstances: () => ({
    data: [{ instanceId: 'export-x', name: 'X', enabled: true }],
    isLoading: false,
  }),
  useDeviceExportListSupportedDeviceKinds: () => ({
    data: ['camera'],
    isLoading: false,
  }),
  useDeviceExportListSupportedEntityKinds: () => ({
    data: ['device'],
    isLoading: false,
  }),
  useDeviceExportListExposedEntities: () => ({ data: [], isLoading: false }),
  useDeviceManagerListAll: () => ({ data: DEVICES, isLoading: false }),
  useIntegrationsList: () => ({ data: undefined, isLoading: false }),
  useActionsList: () => ({ data: undefined, isLoading: false }),
  useDeviceExportExposeDevice: () => ({
    mutateAsync: () => Promise.resolve(null),
    isPending: false,
  }),
  useDeviceExportUnexposeDevice: () => ({
    mutateAsync: () => Promise.resolve(null),
    isPending: false,
  }),
  useDeviceExportExposeEntity: () => ({
    mutateAsync: () => Promise.resolve(null),
    isPending: false,
  }),
  useDeviceExportUnexposeEntity: () => ({
    mutateAsync: () => Promise.resolve(null),
    isPending: false,
  }),
}))

vi.mock('../../hooks/use-instances-of-cap', () => ({
  useInstancesOfCap: () => ({ data: undefined, isLoading: false }),
}))

const { DeviceExportPanel } = await import('../device-export-panel')

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <DeviceExportPanel addonId="export-hap" />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  exposedDevices = []
})

describe('the Pairing column', () => {
  it('is absent when no exposed device has its own setup', () => {
    exposedDevices = [{ deviceId: '1' }]
    renderPanel()
    expect(screen.getByText('Garden cam')).toBeTruthy()
    expect(screen.queryByText('Pairing')).toBeNull()
  })

  it('appears with a QR button that opens the code and the copyable setup code', async () => {
    exposedDevices = [
      {
        deviceId: '1',
        setup: {
          qr: 'X-HM://CAM',
          fields: [{ label: 'Setup code', value: '031-45-154' }],
        },
      },
    ]
    renderPanel()
    expect(screen.getAllByText('Pairing').length).toBeGreaterThan(0)
    const button = screen.getByLabelText('Pairing for Garden cam')
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByText('031-45-154')).toBeTruthy())
  })
})
