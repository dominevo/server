/** The large card of a device: for admins, and only where there is one. */
import type { ConnectedCardResolution } from '@dominevo/ui-library'
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { lampOn } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext, type TileRead } from '../../data/page-tiles'
import { DeviceCardWidget } from '../DeviceCardWidget'

const hub = vi.hoisted(() => ({ isAdmin: true, kind: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useConnectedCardKind: (): ConnectedCardResolution => hub.kind(),
  ConnectedDeviceCard: ({ kind, deviceId }: { kind: string; deviceId: number }) => (
    <p>{`card ${kind} ${deviceId}`}</p>
  ),
  ConnectedSensorCard: ({ fallback }: { fallback: ReactNode }) => fallback,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'one', isAdmin: hub.isAdmin } }),
}))

function draw(read: TileRead, isAdmin = true, over: object = {}) {
  hub.isAdmin = isAdmin
  const tiles: PageTiles = {
    tileOf: () => read,
    stale: false,
    connected: true,
    reload: vi.fn(),
    replace: vi.fn(),
    settle: vi.fn(),
  }
  return render(
    <PageTilesContext.Provider value={tiles}>
      <DeviceCardWidget widget={{ ...widget('card0001', 'device-card', [111]), ...over }} />
    </PageTilesContext.Provider>,
  )
}
const LAMP: TileRead = { status: 'ok', tile: { ...lampOn(111), name: 'Lamp' } }

afterEach(() => {
  cleanup()
  hub.kind.mockReset()
})

it('draws the card of the device under its name, or under the one it was given', () => {
  hub.kind.mockReturnValue('light')
  draw(LAMP)
  expect(screen.getByText('card light 111')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Lamp' })).toBeTruthy()
  cleanup()
  draw(LAMP, true, { config: { title: 'Moss' }, look: { title: 'hidden' } })
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.getByRole('region', { name: 'Moss' })).toBeTruthy()
})

it('is not available to others, and reads nothing for them', () => {
  draw(LAMP, false)
  expect(screen.getByText('Not available')).toBeTruthy()
  expect(hub.kind).not.toHaveBeenCalled()
})

it('is not available for a device that is gone', () => {
  draw({ status: 'gone' })
  expect(screen.getByText('Not available')).toBeTruthy()
})

it('says that a device has no large card, but not while it is still asking', () => {
  hub.kind.mockReturnValue('pending')
  draw(LAMP)
  expect(screen.queryByText('This device has no large card')).toBeNull()
  cleanup()
  hub.kind.mockReturnValue(null)
  draw(LAMP)
  expect(screen.getByText('This device has no large card')).toBeTruthy()
})
