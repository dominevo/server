// @vitest-environment jsdom
/**
 * The Devices "Add device" picker. Each branch is asserted by WHAT it hands the flow while the
 * address stays on the Devices page: nothing here navigates to the Integrations page, and no
 * history back is started on the way (a close-then-navigate used to land after the push).
 */
import { useModalUrlOpenState } from '@dominevo/ui-library'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const data = vi.hoisted(() => ({
  types: [] as readonly Record<string, unknown>[],
  integrations: [] as readonly Record<string, unknown>[],
}))

const type = (addonId: string, name: string, canAdd: boolean) => ({
  addonId,
  name,
  description: name,
  iconUrl: null,
  instanceMode: 'single',
  canAdd,
})
const row = (id: string, addonId: string, name: string) => ({
  id,
  addonId,
  name,
  enabled: true,
  info: {},
})

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useIntegrationsGetAvailableTypes: () => ({
    data: data.types,
    isError: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useIntegrationsList: () => ({
    data: data.integrations,
    isError: false,
    refetch: vi.fn(),
  }),
  useDeviceManagerListAll: () => ({ data: [] }),
  useAddonsList: () => ({ data: [] }),
  useAddonsListCapabilityProviders: () => ({ data: [] }),
  useIntegrationInstancesGetInstance: () => ({ data: undefined }),
  useIntegrationInstancesDescribe: () => ({ data: undefined }),
}))

import { AddDevicePicker } from '../AddDevicePicker'

const onChoose = vi.fn()

/** The real address: the modal writes the URL itself, not through the router. */
/**
 * Closing the modal is `history.go(-1)`. jsdom does not replay that traversal against a later push
 * the way a browser does, so the race itself cannot be seen in the final address: the spec pins
 * both the address and that no history back is started on the way out.
 */
const back = { spy: undefined as ReturnType<typeof vi.spyOn> | undefined }

const where = {
  get current(): string {
    return `${window.location.pathname}${window.location.search}`
  },
}

function Harness() {
  const [open, setOpen] = useModalUrlOpenState('dlg', 'add-device')
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      <AddDevicePicker open={open} onClose={() => setOpen(false)} onChoose={onChoose} />
    </>
  )
}

async function openPickerAndPick(addonId: string): Promise<void> {
  window.history.replaceState(null, '', '/devices')
  back.spy = vi.spyOn(window.history, 'go')
  render(
    <BrowserRouter>
      <Harness />
    </BrowserRouter>,
  )
  fireEvent.click(screen.getByText('open'))
  await waitFor(() => expect(where.current).toBe('/devices?dlg=add-device'))
  fireEvent.click(await screen.findByTestId(`provider-pick-${addonId}`))
  // Let any history back a close would have started land.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
}

describe('AddDevicePicker lands where the operator chose', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    onChoose.mockClear()
    data.types = [
      type('provider-reolink', 'Reolink', true),
      type('provider-onvif', 'ONVIF', false),
      type('provider-hue', 'Hue', true),
    ]
    data.integrations = []
  })

  it('a provider with no instance hands over its set-up, on the Devices page', async () => {
    await openPickerAndPick('provider-hue')
    expect(onChoose).toHaveBeenCalledWith({
      kind: 'setup',
      addonId: 'provider-hue',
    })
    expect(where.current).toBe('/devices?dlg=add-device')
    expect(back.spy).not.toHaveBeenCalled()
  })

  it('a provider with one instance opens that instance’s Add device flow, canAdd or not', async () => {
    // ONVIF is single-instance and already set up: `canAdd` is false and it must still be offered.
    data.integrations = [row('int_onvif', 'provider-onvif', 'ONVIF')]
    await openPickerAndPick('provider-onvif')
    expect(onChoose).toHaveBeenCalledWith({
      kind: 'add',
      addonId: 'provider-onvif',
      integrationId: 'int_onvif',
    })
    expect(where.current).toBe('/devices?dlg=add-device')
    expect(back.spy).not.toHaveBeenCalled()
  })

  it('a provider with several instances asks which one, then opens that instance', async () => {
    data.integrations = [
      row('int_hub', 'provider-reolink', 'Garage Home Hub'),
      row('int_cams', 'provider-reolink', 'Standalone cameras'),
    ]
    await openPickerAndPick('provider-reolink')
    expect(where.current).toBe('/devices?dlg=add-device&provider=provider-reolink')
    // The instance step is the same large tiles as the provider step, one per instance.
    fireEvent.click(await screen.findByTestId('instance-pick-int_cams'))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(onChoose).toHaveBeenCalledWith({
      kind: 'add',
      addonId: 'provider-reolink',
      integrationId: 'int_cams',
    })
    expect(where.current).toBe('/devices?dlg=add-device')
    expect(back.spy).not.toHaveBeenCalled()
  })
})
