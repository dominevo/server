/** The weather of a place, for a person who is not an administrator. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '../../__fixtures__/in-host'
import '../../../i18n'
import { widget } from '../../__fixtures__/documents'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import { forecastAt, PLACE_MINE, PLACES } from '../../__fixtures__/readings'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetFields } from '../../edit/WidgetFields'
import { WidgetCell } from '../WidgetCell'

const HOUR_MS = 3_600_000
const hub = vi.hoisted(() => ({ forecast: vi.fn(), places: vi.fn() }))
const person = personClient({
  'weatherForecast.getForecast': hub.forecast,
  'weatherForecast.listPlaces': hub.places,
})
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => person.client,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const NOW = Date.UTC(2026, 0, 10, 15, 20)

const nothing = (): void => undefined
/** The weather is of no device: the page has no tile for it. */
const PAGE: PageTiles = {
  tileOf: () => ({ status: 'pending' }),
  stale: false,
  connected: true,
  reload: nothing,
  replace: nothing,
  settle: nothing,
}

const inPage = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PageTilesContext.Provider value={PAGE}>{ui}</PageTilesContext.Provider>
    </QueryClientProvider>,
  )
const draw = (config = {}) =>
  inPage(<WidgetCell widget={widget('weather1', 'weather', [], config)} size={{ w: 4, h: 2 }} />)

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  hub.forecast.mockReset().mockResolvedValue(forecastAt(NOW))
  hub.places.mockReset().mockResolvedValue(PLACES)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  expect(person.refused).toEqual([])
})

describe('the weather', () => {
  it('says the sky, the next rain, five hours of the place and who the forecast is by', async () => {
    draw()
    expect(await screen.findByText('Cloudy, rain from 6:00 PM')).toBeTruthy()
    expect(screen.getAllByText('12°')).toHaveLength(2)
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    expect(screen.getByText('3 PM')).toBeTruthy()
    const credit = screen.getByRole('link', { name: 'Demo forecast' })
    expect(credit.getAttribute('href')).toBe('https://example.com/weather')
    expect(hub.forecast.mock.calls[0]?.[0]).toMatchObject({ placeId: 'home' })
  })

  it('reads the hours on the clock of the place', async () => {
    const answer = forecastAt(NOW, { ...PLACE_MINE, timeZone: 'Asia/Tokyo' })
    hub.forecast.mockResolvedValue(answer)
    draw({ placeId: PLACE_MINE.id })
    expect(await screen.findByText('12 AM')).toBeTruthy()
    expect(screen.getByText('Sea')).toBeTruthy()
  })

  it('writes no number for what the source did not say', async () => {
    const answer = forecastAt(NOW)
    hub.forecast.mockResolvedValue({
      ...answer,
      forecast: { ...answer.forecast, current: null, hourly: null },
      nextPrecipitation: { state: 'unknown' },
    })
    draw()
    expect(await screen.findByText('—')).toBeTruthy()
    expect(screen.getByText('This source gives no hours.')).toBeTruthy()
  })

  it('says how old a forecast of six hours is, in place of what it says', async () => {
    hub.forecast.mockResolvedValue({ ...forecastAt(NOW), ageMs: 7 * HOUR_MS, expired: true })
    draw()
    expect(await screen.findByText('Forecast from 7 hours ago')).toBeTruthy()
    expect(screen.queryByText(/rain from/)).toBeNull()
  })

  it('says a forecast is old when its hours are over, not that there are none', async () => {
    const answer = forecastAt(NOW - 3 * HOUR_MS)
    const hourly = answer.forecast.hourly?.slice(0, 2) ?? []
    const over = { ...answer, forecast: { ...answer.forecast, hourly }, ageMs: 3 * HOUR_MS }
    hub.forecast.mockResolvedValue(over)
    draw()
    expect(await screen.findByText('Forecast from 3 hours ago')).toBeTruthy()
    expect(screen.getByText('The hours of this forecast are over.')).toBeTruthy()
    expect(screen.queryByText('This source gives no hours.')).toBeNull()
    cleanup()
    hub.forecast.mockResolvedValue({ ...over, ageMs: HOUR_MS })
    draw()
    expect(await screen.findByText('Forecast from 1 hour ago')).toBeTruthy()
  })

  it('names nothing of a place that belongs to somebody else', async () => {
    hub.forecast.mockResolvedValue({
      state: 'unavailable',
      reason: 'place-not-found',
      refreshFailure: null,
    })
    draw({ placeId: PLACE_MINE.id })
    expect(await screen.findByText('This place is not visible to you.')).toBeTruthy()
    expect(document.body.textContent).not.toContain(PLACE_MINE.id)
  })

  it.each([
    [{ state: 'home-not-set' }, 'The position of the home is not set.'],
    [
      { state: 'place-removed' },
      'This place was removed. Choose another one in the settings of the widget.',
    ],
    [
      { state: 'unavailable', reason: 'no-forecast-yet', refreshFailure: null },
      'There is no forecast for this place yet.',
    ],
    [
      { state: 'unavailable', reason: 'home-position-unread', refreshFailure: null },
      'The position of the home could not be read.',
    ],
  ])('%o is told apart', async (answer, line) => {
    hub.forecast.mockResolvedValue(answer)
    draw()
    expect(await screen.findByText(line)).toBeTruthy()
  })

  it('tells refused, an older hub and a failure apart', async () => {
    hub.forecast.mockRejectedValue(forbidden())
    draw()
    expect(await screen.findByText('Your role does not have the weather.')).toBeTruthy()
    cleanup()
    hub.forecast.mockRejectedValue(
      new Error('No procedure found on path "weatherForecast.getForecast"'),
    )
    draw()
    expect(await screen.findByText('The hub needs an update to show this')).toBeTruthy()
    cleanup()
    hub.forecast.mockRejectedValue(new Error('no answer'))
    draw()
    const again = await screen.findByRole('button', { name: 'Not read, try again' })
    hub.forecast.mockResolvedValue(forecastAt(NOW))
    fireEvent.click(again)
    expect(await screen.findByText(/Cloudy, rain/)).toBeTruthy()
  })
})

describe('its place', () => {
  const onChange = vi.fn()
  const fields = (config = {}) =>
    inPage(
      <WidgetFields
        widget={widget('weather1', 'weather', [], config)}
        size={{ w: 4, h: 2 }}
        callerId="bob"
        onChange={onChange}
      />,
    )

  it('is chosen by its id: the dashboard never holds the name', async () => {
    fields()
    const select = screen.getByRole('combobox', { name: 'Place' })
    await vi.waitFor(() => expect(hub.places).toHaveBeenCalled())
    fireEvent.click(select)
    fireEvent.click(await screen.findByText('Sea (only you see it)'))
    expect(onChange).toHaveBeenCalledWith('placeId', PLACE_MINE.id)
  })

  it('of somebody else stays chosen, without a name', async () => {
    fields({ placeId: 'p-other' })
    expect(await screen.findByText('A place you cannot see')).toBeTruthy()
    expect(document.body.textContent).not.toContain('p-other')
  })
})
