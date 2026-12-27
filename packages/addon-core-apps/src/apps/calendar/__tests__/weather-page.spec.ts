// @vitest-environment jsdom
/** The Weather page (planning#1660): the forecast of the chosen place, every state it can be in, and the place that is remembered. */
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCalendarSections } from '../calendar-sections-context.js'
import { HOME, HOUR_MS, HOUSE_PLACE, OWN_PLACE } from './weather-fixtures.js'
import { ENGLISH, host, resetHost, setHost } from './host-stubs/fake-host.js'
import {
  dateAt,
  forecast,
  hubHasWeather,
  inputsOf,
  mountApp,
  type View,
} from './host-stubs/weather-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock(
  'react-native-safe-area-context',
  async () => (await import('./host-stubs/fake-host.js')).safeArea,
)
vi.mock(
  '@react-navigation/native',
  async () => (await import('./host-stubs/fake-host.js')).navigation,
)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const words = (key: string): string =>
  ENGLISH[`v2.calendarApp.weather.${key}`] ?? `no words for ${key}`
async function openPage(
  answer: unknown = forecast(),
  extra: Record<string, unknown> = {},
): Promise<View> {
  hubHasWeather({ 'weatherForecast.getForecast': answer, ...extra })
  const view = mountApp()
  fireEvent.click(await view.findByTestId('section-tab-weather'))
  return view
}

beforeEach(() => {
  resetHost()
  resetCalendarSections()
})
afterEach(cleanup)

describe('a forecast', () => {
  it('shows now, the numbers of today, the next hours and the days after today, with the credit', async () => {
    const view = await openPage()
    expect((await view.findByTestId('weather-now')).textContent).toContain('11°')
    expect(view.getByTestId('weather-strip').textContent).toContain('10°')
    expect(view.queryByTestId(`weather-day-${dateAt(0)}`)).toBeNull()
    expect(view.getByTestId(`weather-day-${dateAt(1)}`).textContent).toContain('16°')
    expect(view.queryByTestId('weather-stale')).toBeNull()
    fireEvent.click(view.getByTestId('weather-credit'))
    expect(host.opened).toEqual(['https://example.org/'])
  })

  it('a day opens its hours, of the place on the page', async () => {
    host.personStored.set('hub-a/alice/weather', JSON.stringify({ placeId: 'h1', offered: true }))
    const view = await openPage(forecast(HOUSE_PLACE))
    fireEvent.click(await view.findByTestId(`weather-day-${dateAt(1)}`))
    await view.findByTestId('weather-hours')
    expect(inputsOf('weatherForecast.getForecast').at(-1)).toMatchObject({
      placeId: 'h1',
      from: dateAt(1),
      to: dateAt(1),
    })
  })

  it('an old one stays, with why and how old', async () => {
    const view = await openPage(
      forecast(HOME, { ageMs: 5 * HOUR_MS, refreshFailure: { reason: 'timeout', atMs: 0 } }),
    )
    const line = (await view.findByTestId('weather-stale')).textContent ?? ''
    expect(line).toContain(words('stale.notAnswering'))
    expect(line).toContain('5 hours')
    // The reading is hours old, so what is shown is the forecast of this hour, and it says so.
    expect(view.getByTestId('weather-now').textContent).toContain('10°')
  })

  it('one that waits for its turn says until when, and an expired one that it is old', async () => {
    const turn = await openPage(
      forecast(HOME, { ageMs: 3 * HOUR_MS, waitsForTurnUntilMs: Date.now() + HOUR_MS }),
    )
    expect((await turn.findByTestId('weather-stale')).textContent).toContain('3 hours')
    cleanup()
    const expired = await openPage(forecast(HOME, { ageMs: 7 * HOUR_MS, expired: true }))
    expect((await expired.findByTestId('weather-stale')).textContent).toContain(words('stale.old'))
  })
})

describe('no forecast', () => {
  it('while it loads there is a placeholder, not a claim', async () => {
    const view = await openPage(() => new Promise(() => undefined))
    await view.findByTestId('weather-loading')
  })

  it('the home without a position: an administrator gets the way to set it', async () => {
    setHost({ admin: true })
    const view = await openPage({ state: 'home-not-set' })
    fireEvent.click(await view.findByTestId('weather-set-home'))
    expect(host.opened).toEqual(['https://hub.example/system/settings'])
    expect(view.getByTestId('weather-add-city')).toBeTruthy()
  })

  it('anyone else gets a plain sentence and may add a city', async () => {
    const view = await openPage({ state: 'home-not-set' })
    await view.findByText(words('state.noHome.body'))
    expect(view.queryByTestId('weather-set-home')).toBeNull()
    fireEvent.click(view.getByTestId('weather-add-city'))
    expect(host.navigated).toEqual(['WeatherPlaces'])
  })

  it('a removed place offers the choice, whichever way the hub says it', async () => {
    for (const answer of [
      { state: 'place-removed' },
      { state: 'unavailable', reason: 'place-not-found', refreshFailure: null },
    ]) {
      const view = await openPage(answer)
      fireEvent.click(await view.findByTestId('weather-choose'))
      await view.findByTestId('weather-place-home')
      cleanup()
      resetCalendarSections()
    }
  })

  it('says the reason of the source, and Retry reads again', async () => {
    const view = await openPage({
      state: 'unavailable',
      reason: 'no-forecast-yet',
      refreshFailure: { reason: 'key-refused', atMs: 0 },
    })
    await view.findByText(words('reason.key-refused'))
    host.hub['weatherForecast.getForecast'] = forecast()
    fireEvent.click(view.getByText('Retry'))
    await view.findByTestId('weather-now')
  })

  it('a call that failed is an error with Retry', async () => {
    const view = await openPage(() => Promise.reject(new Error('offline')))
    await view.findByText(words('state.failed'))
  })
})

describe('the place', () => {
  it('is chosen from the list, remembered for this person, and read again', async () => {
    const view = await openPage()
    fireEvent.click(await view.findByText('Home'))
    fireEvent.click(await view.findByTestId(`weather-place-${OWN_PLACE.id}`))
    await waitFor(() =>
      expect(inputsOf('weatherForecast.getForecast').at(-1)).toMatchObject({ placeId: 'm1' }),
    )
    await waitFor(() =>
      expect(host.personStored.get('hub-a/alice/weather')).toBe(
        JSON.stringify({ placeId: 'm1', offered: true }),
      ),
    )
    cleanup()
    resetCalendarSections()
    const again = mountApp()
    fireEvent.click(await again.findByTestId('section-tab-weather'))
    await again.findByText('Westhaven')
  })

  it('the list leads to the page of the places', async () => {
    const view = await openPage()
    fireEvent.click(await view.findByText('Home'))
    fireEvent.click(await view.findByTestId('weather-manage-places'))
    expect(host.navigated).toEqual(['WeatherPlaces'])
  })

  it('a place that is no longer in the list is called removed on the chip', async () => {
    host.personStored.set('hub-a/alice/weather', JSON.stringify({ placeId: 'gone', offered: true }))
    const view = await openPage({ state: 'place-removed' })
    await view.findByText(words('placeRemoved'))
  })
})
