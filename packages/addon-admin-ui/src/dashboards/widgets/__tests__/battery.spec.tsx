/** The battery of a device, for a person who is not an administrator. */
import type { DeviceTile } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { BATTERY_STATUS } from '../../__fixtures__/controls'
import { widget } from '../../__fixtures__/documents'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import { offline, text, tile } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetTapsContext } from '../Tap'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ battery: vi.fn() }))
const person = personClient({ 'battery.getStatus': hub.battery })
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => person.client,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const openDevice = vi.fn()
const nothing = (): void => undefined
const DOOR = tile(101, { name: 'Door sensor', stateText: text('Closed') })

function draw(size = { w: 2, h: 2 }, shown: DeviceTile = DOOR) {
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile: shown }),
    stale: false,
    connected: true,
    reload: nothing,
    replace: nothing,
    settle: nothing,
  }
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <MemoryRouter>
        <PageTilesContext.Provider value={page}>
          <WidgetTapsContext.Provider
            value={{ pageTitle: () => undefined, openPage: nothing, openDevice }}
          >
            <WidgetCell widget={widget('battery1', 'battery', [101])} size={size} />
          </WidgetTapsContext.Provider>
        </PageTilesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
/** The bar is hidden from a screen reader: the value beside it says the same. */
const bar = () => screen.queryByRole('progressbar', { hidden: true })

beforeEach(() => {
  hub.battery.mockReset().mockResolvedValue(BATTERY_STATUS)
  openDevice.mockReset()
})
afterEach(() => {
  cleanup()
  expect(person.refused).toEqual([])
})

describe('the battery', () => {
  it('says the level with its bar, and opens the card of the device', async () => {
    draw()
    expect(await screen.findByText('12%')).toBeTruthy()
    expect(screen.getByText('Battery')).toBeTruthy()
    expect(bar()?.getAttribute('aria-valuenow')).toBe('12')
    fireEvent.click(screen.getByRole('button', { name: /Door sensor/ }))
    expect(openDevice).toHaveBeenCalledWith(101)
  })

  it('in one row says the level in its line', async () => {
    draw({ w: 2, h: 1 })
    expect(await screen.findByText('12% · Battery')).toBeTruthy()
  })

  it.each([
    [{ chargeState: 'charging' }, 'Charging'],
    // The supply says nothing of the cell: it may be full, or not fed at all.
    [{ charging: 'solar' }, 'Battery'],
    [{ charging: 'dc', chargeState: 'unknown' }, 'Battery'],
    [{ charging: 'dc', chargeState: 'full' }, 'Full'],
    [{ charging: 'dc', chargeState: 'idle' }, 'Battery'],
    [{ charging: 'unknown', chargeState: 'unknown' }, 'Battery'],
  ])('%o reads "%s"', async (over, word) => {
    hub.battery.mockResolvedValue({ ...BATTERY_STATUS, ...over })
    draw()
    // Until it is read the line says "Battery" as well.
    await screen.findByText('12%')
    expect(screen.getByText(word)).toBeTruthy()
  })

  it('says low or normal, and no number, of a source that has none', async () => {
    hub.battery.mockResolvedValue({ ...BATTERY_STATUS, level: 15, binary: true })
    draw()
    expect(await screen.findByText('Low')).toBeTruthy()
    expect(bar()).toBeNull()
    expect(screen.queryByText(/15/)).toBeNull()
  })

  it.each([
    ['no reading', { ...BATTERY_STATUS, level: null }],
    ['no status', null],
  ])('%s is unknown, never empty', async (_name, answer) => {
    hub.battery.mockResolvedValue(answer)
    draw()
    expect(await screen.findByText('State unknown')).toBeTruthy()
    expect(screen.getByText('—')).toBeTruthy()
    expect(bar()).toBeNull()
  })

  it('tells pending, refused, failed and out of reach apart', async () => {
    hub.battery.mockReturnValue(new Promise(() => undefined))
    draw()
    expect(screen.queryByText('—')).toBeNull()
    expect(screen.queryByText('State unknown')).toBeNull()
    cleanup()
    hub.battery.mockRejectedValue(forbidden())
    draw()
    expect(await screen.findByText('Not available')).toBeTruthy()
    cleanup()
    hub.battery.mockRejectedValue(new Error('no answer'))
    draw()
    const again = await screen.findByRole('button', { name: 'Not read, try again' })
    hub.battery.mockResolvedValue(BATTERY_STATUS)
    fireEvent.click(again)
    expect(await screen.findByText('12%')).toBeTruthy()
    cleanup()
    draw({ w: 2, h: 2 }, offline(101))
    expect(screen.queryByText('12%')).toBeNull()
  })
})
