/** The energy and the weather with a style, at every size, for a person who is not an administrator. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { widget } from '../../../__fixtures__/documents'
import { forbidden, personClient } from '../../../__fixtures__/person-client'
import { ENERGY_STATUS, forecastAt } from '../../../__fixtures__/readings'
import { tile } from '../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../data/page-tiles'
import { scaleOf } from '../../../model/style-sizes'
import { WidgetTapsContext } from '../../Tap'
import { WidgetCell } from '../../WidgetCell'

const HOUR_MS = 3_600_000
const NOW = Date.UTC(2026, 0, 10, 15, 20)
const hub = vi.hoisted(() => ({ energy: vi.fn(), links: vi.fn(), forecast: vi.fn() }))
const person = personClient({
  'energySystem.getStatus': hub.energy,
  'coreBlocks.getCapLinks': hub.links,
  'weatherForecast.getForecast': hub.forecast,
})
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => person.client,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const openDevice = vi.fn()
const nothing = (): void => undefined
const PAGE: PageTiles = {
  tileOf: () => ({
    status: 'ok',
    tile: tile(101, { name: 'Energy', icon: 'zap', kind: 'energy' }),
  }),
  stale: false,
  connected: true,
  reload: nothing,
  replace: nothing,
  settle: nothing,
}
const inPage = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <PageTilesContext.Provider value={PAGE}>
          <WidgetTapsContext.Provider
            value={{ pageTitle: () => undefined, openPage: nothing, openDevice }}
          >
            {ui}
          </WidgetTapsContext.Provider>
        </PageTilesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )

type Drawn = 'simple' | 'chart'
const cell = (id: 'energy' | 'weather', style: Drawn, w: number, h = 1) =>
  inPage(
    <WidgetCell
      widget={{ ...widget('styled01', id, id === 'energy' ? [101] : []), look: { style } }}
      size={{ w, h }}
    />,
  )
const parts = () => screen.getAllByRole('listitem').map(({ textContent }) => textContent)
const said = (): string => (document.body.textContent ?? '').replaceAll('\u00a0', ' ')

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  hub.energy.mockReset().mockResolvedValue(ENERGY_STATUS)
  hub.links.mockReset().mockResolvedValue({ status: 'ok', links: [] })
  hub.forecast.mockReset().mockResolvedValue(forecastAt(NOW))
  openDevice.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  expect(person.refused).toEqual([])
})

describe('the energy with a style', () => {
  it.each([
    [2, 2],
    [4, 1],
    [4, 2],
    [6, 2],
  ])('charts its four parts at %ix%i, each with its direction read out', async (w, h) => {
    cell('energy', 'chart', w, h)
    expect(await screen.findByText('4.2 kW')).toBeTruthy()
    expect(parts().filter((one) => one !== '')).toEqual([
      '4.2 kWSun',
      '0.9 kWGrid, Export',
      '1.1 kWHome',
      '78%Battery, Charging',
    ])
    // The header stands only where there is room for it.
    expect(screen.queryByText('18.4 kWh produced today') !== null).toBe(w >= 4 && h > 1)
    fireEvent.click(screen.getByRole('button', { name: /Energy/ }))
    expect(openDevice).toHaveBeenCalledWith(101)
  })

  it('says in words what the sun gives, and beside it what it gave today', async () => {
    cell('energy', 'simple', 2)
    expect(await screen.findByText('From the sun 4.2 kW')).toBeTruthy()
    cleanup()
    cell('energy', 'simple', 4)
    expect(await screen.findByText('18.4 kWh produced today')).toBeTruthy()
    expect(screen.getByText('4.2 kW')).toBeTruthy()
    cleanup()
    cell('energy', 'simple', 1)
    expect(await screen.findByText('4.2 kW')).toBeTruthy()
    // In one cell the number stands alone: what it is of is read out.
    expect(said()).toContain('Energy, From the sun 4.2 kW')
  })

  it('says the next thing it knows when the sun is not known, and never 0', async () => {
    const solar = { ...ENERGY_STATUS.solar, powerW: null, todayKwh: null }
    hub.energy.mockResolvedValue({ ...ENERGY_STATUS, solar })
    cell('energy', 'simple', 2)
    expect(await screen.findByText('The home uses 1.1 kW')).toBeTruthy()
    cleanup()
    cell('energy', 'chart', 2, 2)
    expect(await screen.findByText('—')).toBeTruthy()
    expect(screen.queryByText(/^0(%| |$)/)).toBeNull()
  })

  it('tells nothing reported, refused and failed apart, at one cell too', async () => {
    hub.energy.mockResolvedValue(null)
    cell('energy', 'simple', 1)
    expect(await screen.findByText('Unknown')).toBeTruthy()
    cleanup()
    hub.energy.mockRejectedValue(forbidden())
    cell('energy', 'chart', 4, 1)
    expect(await screen.findByText('Not available')).toBeTruthy()
    cleanup()
    hub.energy.mockRejectedValue(new Error('no'))
    cell('energy', 'simple', 1)
    const retry = await screen.findByRole('button', { name: /try again|not read/i })
    hub.energy.mockResolvedValue(ENERGY_STATUS)
    fireEvent.click(retry)
    expect(await screen.findByText('4.2 kW')).toBeTruthy()
  })
})

describe('the weather with a style', () => {
  const every = (['simple', 'chart'] as const).flatMap((style) =>
    (scaleOf('weather', style, null)?.sizes ?? []).map(({ w, h }) => [style, w, h] as const),
  )
  it.each(every)('%s names its source at %ix%i, also when it is old', async (style, w, h) => {
    cell('weather', style, w, h)
    const credit = await screen.findByRole('link', { name: 'Demo forecast' })
    expect(credit.getAttribute('href')).toBe('https://example.com/weather')
    cleanup()
    hub.forecast.mockResolvedValue({ ...forecastAt(NOW), ageMs: 7 * HOUR_MS, expired: true })
    cell('weather', style, w, h)
    expect(await screen.findByRole('link', { name: 'Demo forecast' })).toBeTruthy()
    expect(said()).toContain('Forecast from 7 hours ago')
  })

  it('says the sky with the degrees, and from four cells the next rain beside them', async () => {
    cell('weather', 'simple', 2)
    expect(await screen.findByText('Cloudy, 12°')).toBeTruthy()
    cleanup()
    cell('weather', 'simple', 4)
    expect(await screen.findByText('Cloudy, rain from 6:00 PM')).toBeTruthy()
    expect(screen.getByText('12°')).toBeTruthy()
    cleanup()
    cell('weather', 'simple', 1)
    expect(await screen.findByText('12°')).toBeTruthy()
  })

  it.each([
    [2, 3],
    [4, 5],
    [6, 8],
  ])('charts, %i cells wide, the next %i hours', async (w, hours) => {
    cell('weather', 'chart', w, 2)
    expect(await screen.findByRole('link', { name: 'Demo forecast' })).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(hours)
  })

  it('says why there is none: whole where it fits, and read out in one cell', async () => {
    hub.forecast.mockResolvedValue({ state: 'home-not-set' })
    cell('weather', 'chart', 4, 2)
    expect(await screen.findByText('The position of the home is not set.')).toBeTruthy()
    cleanup()
    cell('weather', 'simple', 1)
    expect(await screen.findByText('Not available')).toBeTruthy()
    expect(said()).toContain('The position of the home is not set.')
  })
})
