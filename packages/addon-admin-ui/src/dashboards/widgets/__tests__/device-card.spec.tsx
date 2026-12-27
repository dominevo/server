/** The large card of a device: the card for administrators, the detail for everyone else. */
import type { ConnectedCardRead } from '@dominevo/ui-library'
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { lampOn } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext, type TileRead } from '../../data/page-tiles'
import type { DeviceDetailViewProps } from '../../detail/DeviceDetailView'
import { DeviceCardWidget } from '../DeviceCardWidget'

interface SensorCardProps {
  readonly fallback: ReactNode
  readonly failed: (retry: () => void) => ReactNode
}

const hub = vi.hoisted(() => ({
  isAdmin: true,
  card: vi.fn(),
  sensorRead: true,
  retry: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useConnectedCard: (): ConnectedCardRead => hub.card(),
  ConnectedDeviceCard: ({ kind, deviceId }: { kind: string; deviceId: number }) => (
    <p>{`card ${kind} ${deviceId}`}</p>
  ),
  ConnectedSensorCard: ({ fallback, failed }: SensorCardProps) =>
    hub.sensorRead ? fallback : failed(hub.retry),
}))
vi.mock('../../detail/DeviceDetailView', () => ({
  DeviceDetailView: ({ callerId, deviceId, title }: DeviceDetailViewProps) => (
    <p>{`detail ${deviceId} for ${callerId}, ${title ?? 'its own name'}`}</p>
  ),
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
  hub.card.mockReset()
  hub.retry.mockReset()
  hub.sensorRead = true
})

it('draws the card of the device under its name, or under the one it was given', () => {
  hub.card.mockReturnValue({ status: 'ok', kind: 'light' })
  draw(LAMP)
  expect(screen.getByText('card light 111')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Lamp' })).toBeTruthy()
  cleanup()
  draw(LAMP, true, { config: { title: 'Moss' }, look: { title: 'hidden' } })
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.getByRole('region', { name: 'Moss' })).toBeTruthy()
})

it('shows the detail to others, and reads nothing of the card for them', () => {
  draw(LAMP, false)
  expect(screen.getByText('detail 111 for one, its own name')).toBeTruthy()
  cleanup()
  draw(LAMP, false, { config: { title: 'Moss' } })
  expect(screen.getByText('detail 111 for one, Moss')).toBeTruthy()
  expect(hub.card).not.toHaveBeenCalled()
})

it.each([
  true,
  false,
])('is not available for a device that is gone (administrator: %s)', (isAdmin) => {
  draw({ status: 'gone' }, isAdmin)
  expect(screen.getByText('Not available')).toBeTruthy()
})

const NONE = 'This device has no large card'
const AGAIN = { name: 'Not read, try again' }

it('says that a device has no large card only when the hub said so', () => {
  hub.card.mockReturnValue({ status: 'pending' })
  draw(LAMP)
  expect(screen.queryByText(NONE)).toBeNull()
  expect(screen.queryByRole('button', AGAIN)).toBeNull()
  cleanup()
  hub.card.mockReturnValue({ status: 'ok', kind: null })
  draw(LAMP)
  expect(screen.getByText(NONE)).toBeTruthy()
})

it('says that the card was not read, and reads it again', () => {
  hub.card.mockReturnValue({ status: 'failed', retry: hub.retry })
  draw(LAMP)
  expect(screen.queryByText(NONE)).toBeNull()
  screen.getByRole('button', AGAIN).click()
  expect(hub.retry).toHaveBeenCalledOnce()
  cleanup()
  hub.card.mockReturnValue({ status: 'ok', kind: null })
  hub.sensorRead = false
  draw(LAMP)
  expect(screen.queryByText(NONE)).toBeNull()
  screen.getByRole('button', AGAIN).click()
  expect(hub.retry).toHaveBeenCalledTimes(2)
})
