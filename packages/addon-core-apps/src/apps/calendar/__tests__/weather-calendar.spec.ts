// @vitest-environment jsdom
/**
 * The weather over the calendar (planning#1660): who has it, that a session or a hub without it asks nothing that fails,
 * and what the month, the day and the Agenda draw. A day without a forecast draws nothing.
 */
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCalendarSections } from '../calendar-sections-context.js'
import { CALENDAR_PREFS_DEFAULTS, withMonthMode } from '../calendar-prefs.js'
import { HOME, day, ready } from './weather-fixtures.js'
import { ENGLISH, HubError, host, resetHost, setHost } from './host-stubs/fake-host.js'
import {
  dateAt,
  dayStart,
  forecast,
  hubHasWeather,
  inputsOf,
  mountApp,
  weatherCalls,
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

const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const icons = (element: Element): readonly (string | null)[] =>
  [...element.querySelectorAll('[data-icon]')].map((icon) => icon.getAttribute('data-icon'))
const todayCell = (view: View): HTMLElement => view.getByTestId(`calendar-day-${dayStart(0)}`)

beforeEach(() => {
  resetHost()
  resetCalendarSections()
  hubHasWeather()
})
afterEach(cleanup)

describe('who has the weather', () => {
  it('a person who may read it has the entry, and the calendar draws it', async () => {
    const view = mountApp()
    await view.findByTestId('section-tab-weather')
    await view.findByTestId(`calendar-weather-${dateAt(0)}`)
    expect(icons(todayCell(view))).toEqual(['sun'])
    expect(view.getByTestId('weather-credit').textContent).toBe('Weather data by Example.org')
  })

  it('without the permission: no entry, no icon, not one call', async () => {
    setHost({ features: { 'weather.view': 'denied' } })
    const view = mountApp()
    await waitFor(() => expect(todayCell(view)).toBeTruthy())
    await later(30)
    expect(view.queryByTestId('section-tab-weather')).toBeNull()
    expect(view.queryByTestId('weather-credit')).toBeNull()
    expect(weatherCalls()).toEqual([])
  })

  it('an older hub is asked once for the places and never for a forecast', async () => {
    for (const listPlaces of [null, () => Promise.reject(new HubError('NOT_FOUND', 'any words'))]) {
      resetHost()
      resetCalendarSections()
      hubHasWeather({ 'weatherForecast.listPlaces': listPlaces })
      const view = mountApp()
      await waitFor(() => expect(weatherCalls()).toEqual(['weatherForecast.listPlaces']))
      await later(30)
      expect(view.queryByTestId('section-tab-weather')).toBeNull()
      expect(weatherCalls()).toEqual(['weatherForecast.listPlaces'])
      cleanup()
    }
  })

  it('a question that got no answer is not a yes: no entry, nothing remembered, no loop', async () => {
    let answers = false
    hubHasWeather({
      'weatherForecast.listPlaces': () =>
        answers ? [HOME] : Promise.reject(new HubError('TIMEOUT', 'too late')),
    })
    const view = mountApp()
    await waitFor(() => expect(weatherCalls()).toEqual(['weatherForecast.listPlaces']))
    await later(50)
    expect(view.queryByTestId('section-tab-weather')).toBeNull()
    expect(host.personStored.get('hub-a/alice/weather')).toBeUndefined()
    expect(weatherCalls()).toEqual(['weatherForecast.listPlaces'])
    // The next time the person moves in the app it is asked again, once.
    fireEvent.click(view.getByTestId('section-tab-agenda'))
    await later(50)
    expect(weatherCalls()).toEqual(['weatherForecast.listPlaces', 'weatherForecast.listPlaces'])
    answers = true
    fireEvent.click(view.getByTestId('section-tab-calendar'))
    await view.findByTestId('section-tab-weather')
    // Once answered, moving asks nothing more.
    const asked = inputsOf('weatherForecast.listPlaces').length
    fireEvent.click(view.getByTestId('section-tab-agenda'))
    await later(50)
    expect(inputsOf('weatherForecast.listPlaces')).toHaveLength(asked)
  })

  it('who had the weather keeps the entry and the forecast when that question fails', async () => {
    const kept = JSON.stringify({ placeId: 'home', offered: true })
    host.personStored.set('hub-a/alice/weather', kept)
    hubHasWeather({ 'weatherForecast.listPlaces': () => Promise.reject(new Error('deadline')) })
    const view = mountApp()
    await view.findByTestId(`calendar-weather-${dateAt(0)}`)
    expect(view.getByTestId('section-tab-weather')).toBeTruthy()
    expect(host.personStored.get('hub-a/alice/weather')).toBe(kept)
  })

  it('the entry is there at once the next time, and goes when the permission does', async () => {
    host.personStored.set('hub-a/alice/weather', JSON.stringify({ placeId: 'home', offered: true }))
    setHost({ features: { 'weather.view': 'pending' } })
    const view = mountApp()
    await view.findByTestId('section-tab-weather')
    expect(weatherCalls()).toEqual([])
    setHost({ features: { 'weather.view': 'denied' } })
    await waitFor(() => expect(view.queryByTestId('section-tab-weather')).toBeNull())
    await waitFor(() =>
      expect(host.personStored.get('hub-a/alice/weather')).toBe(
        JSON.stringify({ placeId: 'home', offered: false }),
      ),
    )
  })
})

describe('the month', () => {
  it('is drawn before the weather answers, and stays the same when it fails', async () => {
    hubHasWeather({ 'weatherForecast.getForecast': () => new Promise(() => undefined) })
    const view = mountApp()
    await view.findByText('Meeting')
    expect(icons(todayCell(view))).toEqual([])
    cleanup()
    hubHasWeather({ 'weatherForecast.getForecast': () => Promise.reject(new Error('offline')) })
    const failed = mountApp()
    await failed.findByText('Meeting')
    await later(30)
    expect(icons(todayCell(failed))).toEqual([])
    expect(failed.queryByTestId('weather-credit')).toBeNull()
  })

  it('asks its days once, with their first and last date and no hours', async () => {
    const view = mountApp()
    await view.findByTestId(`calendar-weather-${dateAt(0)}`)
    const asked = inputsOf('weatherForecast.getForecast')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      placeId: 'home',
      hours: 0,
      from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    })
  })

  it('a day the source does not know shows no weather, not a zero', async () => {
    hubHasWeather({ 'weatherForecast.getForecast': ready({ forecast: { daily: [] } }) })
    const view = mountApp()
    await view.findByTestId('section-tab-weather')
    await later(30)
    expect(icons(todayCell(view))).toEqual([])
    expect(view.queryByTestId(`calendar-weather-${dateAt(0)}`)).toBeNull()
    expect(view.queryByTestId('weather-credit')).toBeNull()
  })

  it('the weather beside the title of the day opens the hours of that day', async () => {
    const view = mountApp()
    fireEvent.click(await view.findByTestId(`calendar-weather-${dateAt(0)}`))
    const dialog = await view.findByRole('dialog')
    await view.findByTestId('weather-hours')
    expect(inputsOf('weatherForecast.getForecast').at(-1)).toMatchObject({
      placeId: 'home',
      from: dateAt(0),
      to: dateAt(0),
      days: 1,
    })
    expect(dialog.textContent).toContain('Home')
    expect(dialog.textContent).toContain('Weather data by Example.org')
  })

  it('the expanded month opens the day with its weather', async () => {
    host.stored.set('prefs', JSON.stringify(withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded')))
    const view = mountApp()
    await waitFor(() => expect(icons(todayCell(view))).toEqual(['sun']))
    fireEvent.click(todayCell(view))
    const button = await view.findByTestId(`calendar-weather-${dateAt(0)}`)
    const sheet = view.getByRole('dialog')
    fireEvent.click(within(sheet).getByTestId('weather-credit'))
    expect(host.opened).toEqual(['https://example.org/'])
    fireEvent.click(button)
    await view.findByTestId('weather-hours')
  })

  it('a day without a forecast credits nobody in its sheet', async () => {
    host.stored.set('prefs', JSON.stringify(withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded')))
    hubHasWeather({
      'weatherForecast.getForecast': ready({ forecast: { daily: [day(dateAt(1))] } }),
    })
    const view = mountApp()
    await view.findByTestId('weather-credit')
    fireEvent.click(todayCell(view))
    expect(within(await view.findByRole('dialog')).queryByTestId('weather-credit')).toBeNull()
  })

  it('on a wide window the icon of a day opens its hours', async () => {
    setHost({ wide: true })
    const view = mountApp()
    fireEvent.click(await view.findByTestId(`calendar-weather-${dateAt(1)}`))
    await view.findByTestId('weather-hours')
    expect(inputsOf('weatherForecast.getForecast').at(-1)).toMatchObject({ from: dateAt(1) })
  })
})

describe('the Agenda', () => {
  it('has the lowest and the highest beside the day', async () => {
    const view = mountApp()
    fireEvent.click(await view.findByTestId('section-tab-agenda'))
    const button = await view.findByTestId(`calendar-weather-${dateAt(0)}`)
    expect(button.textContent).toBe('5°15°')
    expect(view.getByTestId('weather-credit')).toBeTruthy()
  })
})

describe('the hours of a day', () => {
  const openDay = async (answerOfDay: () => unknown): Promise<View> => {
    hubHasWeather({
      'weatherForecast.getForecast': (input: unknown) =>
        typeof input === 'object' && input !== null && 'days' in input ? answerOfDay() : forecast(),
    })
    const view = mountApp()
    fireEvent.click(await view.findByTestId(`calendar-weather-${dateAt(0)}`))
    return view
  }
  it('says that the source has none for the day', async () => {
    const view = await openDay(() =>
      forecast(HOME, { forecast: { ...forecast().forecast, hourly: [] } }),
    )
    expect((await view.findByTestId('weather-hours-note')).textContent).toBe(
      ENGLISH['v2.calendarApp.weather.hours.none'],
    )
  })
  it('says when the day itself is unknown', async () => {
    const view = await openDay(() => ready())
    await view.findByTestId('weather-day-missing')
  })
  it('a failed read offers Retry in the sheet', async () => {
    const view = await openDay(() => Promise.reject(new Error('offline')))
    await view.findByText('Retry')
  })
})
