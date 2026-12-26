// @vitest-environment jsdom
/**
 * planning#1422: a garage, a gate or a door asks before its list row moves it. Drawn through
 * `DeviceItemActions`, the path a real row takes: a cover is drawn by its registry control, not by
 * the row model, on its own row and on the row of the container that stands for it.
 */
import { DeviceRole, DeviceType } from '@dominevo/types'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state: { confirm: undefined | ReturnType<typeof vi.fn> } = { confirm: undefined }
  return { state, open: vi.fn(), close: vi.fn(), stop: vi.fn() }
})

vi.mock('../../confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../confirm-dialog')>()),
  useConfirmIfAvailable: () => h.state.confirm,
}))
vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: () => ({
    cap: { open: h.open, close: h.close, stop: h.stop },
    slice: { state: 'stopped', position: 40, tiltPosition: null, lastChangedAt: 0 },
    available: true,
    online: true,
  }),
}))

import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { DeviceItemActions } from '../actions'
import { ContainerChildrenProvider } from '../container-children-context'
import type { DeviceItemDevice } from '../helpers'

const trpc: UseDeviceProxyTrpc = {
  deviceManager: { getBindings: { query: () => Promise.reject(new Error('not used')) } },
}
const flags = {
  showIntegrationIcon: false,
  showParentBadge: false,
  showSnapshot: false,
  showBattery: false,
  showStableId: false,
  showId: false,
  showSwitchToggle: false,
  showChildrenAccordion: false,
}
const device = (over: Partial<DeviceItemDevice>): DeviceItemDevice => ({
  id: 9,
  stableId: 'st-9',
  addonId: 'provider',
  type: DeviceType.Cover,
  name: 'Cover',
  online: true,
  disabled: false,
  parentDeviceId: null,
  features: [],
  ...over,
})

const ownRow = (role: DeviceRole | null): void => {
  render(
    <DeviceItemActions trpc={trpc} device={device({ role, name: 'Garage door' })} flags={flags} />,
  )
}
const containerRow = (role: DeviceRole | null): void => {
  const parent = device({ id: 100, stableId: 'st-100', type: DeviceType.Container })
  const child = device({ role, name: 'Garage door', parentDeviceId: 100 })
  render(
    <ContainerChildrenProvider value={new Map([[100, [child]]])}>
      <DeviceItemActions trpc={trpc} device={parent} flags={flags} />
    </ContainerChildrenProvider>,
  )
}
const press = (label: string): boolean => fireEvent.click(screen.getByLabelText(label))

beforeEach(() => {
  h.open.mockReset()
  h.close.mockReset()
  h.stop.mockReset()
  h.state.confirm = vi.fn(async () => true)
})

describe.each([
  ['its own row', ownRow],
  ['the row of its container', containerRow],
])('a cover on %s', (_where, show) => {
  it.each([
    DeviceRole.CoverGarage,
    DeviceRole.CoverGate,
    DeviceRole.CoverDoor,
  ])('%s asks, then opens or closes', async (role) => {
    show(role)
    press('Open')
    expect(h.open).not.toHaveBeenCalled()
    await waitFor(() => expect(h.open).toHaveBeenCalledOnce())
    press('Close')
    expect(h.close).not.toHaveBeenCalled()
    await waitFor(() => expect(h.close).toHaveBeenCalledOnce())
    expect(h.state.confirm).toHaveBeenCalledTimes(2)
  })

  it('the question names the cover and the direction, in its title and on its button', async () => {
    show(DeviceRole.CoverGarage)
    press('Open')
    await waitFor(() => expect(h.open).toHaveBeenCalledOnce())
    press('Close')
    await waitFor(() => expect(h.close).toHaveBeenCalledOnce())
    expect(h.state.confirm?.mock.calls.map(([asked]) => asked)).toMatchObject([
      { title: 'Open Garage door?', confirmLabel: 'Open' },
      { title: 'Close Garage door?', confirmLabel: 'Close' },
    ])
  })

  it('a no sends nothing, and Stop never asks', async () => {
    h.state.confirm = vi.fn(async () => false)
    show(DeviceRole.CoverGarage)
    press('Open')
    await waitFor(() => expect(h.state.confirm).toHaveBeenCalledOnce())
    await Promise.resolve()
    expect(h.open).not.toHaveBeenCalled()
    press('Stop')
    expect(h.stop).toHaveBeenCalledOnce()
    expect(h.state.confirm).toHaveBeenCalledOnce()
  })

  it('where nothing can ask, only Stop is offered', () => {
    h.state.confirm = undefined
    show(DeviceRole.CoverGate)
    expect(screen.getByLabelText('Open').hasAttribute('disabled')).toBe(true)
    expect(screen.getByLabelText('Close').hasAttribute('disabled')).toBe(true)
    press('Stop')
    expect(h.stop).toHaveBeenCalledOnce()
  })

  it.each([DeviceRole.CoverShutter, null])('%s moves at once', (role) => {
    show(role)
    press('Open')
    expect(h.open).toHaveBeenCalledOnce()
    expect(h.state.confirm).not.toHaveBeenCalled()
  })
})
