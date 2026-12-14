// @vitest-environment jsdom
/**
 * Add device from the Devices page never leaves it: the picker, the instance's Add device modal, a
 * children-only integration's "Add a standalone camera" and the set-up wizard are modals over
 * `/devices`, and the address stays `/devices?dlg=add-device` through the whole flow.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const types = [
  {
    addonId: 'provider-onvif',
    name: 'ONVIF',
    description: 'ONVIF',
    iconUrl: null,
    instanceMode: 'single',
    canAdd: false,
  },
  {
    addonId: 'provider-hue',
    name: 'Hue',
    description: 'Hue',
    iconUrl: null,
    instanceMode: 'single',
    canAdd: true,
  },
]
const integrations = [
  {
    id: 'int_onvif',
    addonId: 'provider-onvif',
    name: 'ONVIF',
    enabled: true,
    info: {},
  },
]

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useIntegrationsGetAvailableTypes: () => ({
    data: types,
    isError: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useIntegrationsList: () => ({
    data: integrations,
    isError: false,
    refetch: vi.fn(),
  }),
  useDeviceManagerListAll: () => ({ data: [] }),
  useAddonsList: () => ({ data: [] }),
  useAddonsListCapabilityProviders: () => ({ data: [] }),
  useIntegrationInstancesGetInstance: () => ({ data: undefined }),
  useIntegrationInstancesDescribe: () => ({ data: undefined }),
}))

// The two modals the flow hands over to are tested on their own; here they only say they opened.
vi.mock('../../integrations/AddDeviceFlowModal', () => ({
  AddDeviceFlowModal: (props: {
    addonId: string
    integrationId: string
    onSetUpIntegration?: (addonId: string) => void
  }) => (
    <div data-testid="add-device-modal">
      {props.addonId}/{props.integrationId}
      <button type="button" onClick={() => props.onSetUpIntegration?.(props.addonId)}>
        standalone
      </button>
    </div>
  ),
}))
vi.mock('../../integrations/IntegrationWizard', () => ({
  IntegrationWizard: (props: {
    seed: { addonId: string } | null
    onLanding?: (landing: { kind: 'add-device'; addonId: string; integrationId: string }) => void
  }) => (
    <div data-testid="wizard">
      {props.seed?.addonId}
      <button
        type="button"
        onClick={() =>
          props.onLanding?.({
            kind: 'add-device',
            addonId: 'provider-hue',
            integrationId: 'int_hue',
          })
        }
      >
        created
      </button>
    </div>
  ),
}))

import { AddDeviceFlow, useAddDeviceFlow } from '../AddDeviceFlow'

const where = {
  get current(): string {
    return `${window.location.pathname}${window.location.search}`
  },
}

function Harness() {
  const flow = useAddDeviceFlow()
  return (
    <>
      <button type="button" onClick={flow.openPicker}>
        open
      </button>
      <AddDeviceFlow flow={flow} />
    </>
  )
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
}

describe('Add device from the Devices page', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/devices')
    render(
      <BrowserRouter>
        <Harness />
      </BrowserRouter>,
    )
    fireEvent.click(screen.getByText('open'))
  })

  it('picker → Add device modal → standalone set-up → new instance Add device: always on /devices', async () => {
    await waitFor(() => expect(where.current).toBe('/devices?dlg=add-device'))
    fireEvent.click(await screen.findByTestId('provider-pick-provider-onvif'))
    expect((await screen.findByTestId('add-device-modal')).textContent).toContain(
      'provider-onvif/int_onvif',
    )
    // The picker is gone, not merely closed: a closing picker would report onClose and end the flow.
    expect(screen.queryByTestId('provider-pick-provider-onvif')).toBeNull()
    expect(where.current).toBe('/devices?dlg=add-device')

    fireEvent.click(screen.getByText('standalone'))
    expect((await screen.findByTestId('wizard')).textContent).toContain('provider-onvif')
    expect(screen.queryByTestId('add-device-modal')).toBeNull()
    expect(where.current).toBe('/devices?dlg=add-device')

    fireEvent.click(screen.getByText('created'))
    expect((await screen.findByTestId('add-device-modal')).textContent).toContain(
      'provider-hue/int_hue',
    )
    await settle()
    expect(where.current).toBe('/devices?dlg=add-device')
  })

  it('a provider with no instance opens its set-up wizard over the page', async () => {
    fireEvent.click(await screen.findByTestId('provider-pick-provider-hue'))
    expect((await screen.findByTestId('wizard')).textContent).toContain('provider-hue')
    await settle()
    expect(where.current).toBe('/devices?dlg=add-device')
  })
})
