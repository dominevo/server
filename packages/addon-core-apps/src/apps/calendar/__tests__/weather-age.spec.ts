// @vitest-environment jsdom
/**
 * The weather as time passes (planning#1660): a screen left open says how old its forecast is, never shows an hour that
 * passed as the present, and asks again only while it is the one in view.
 */
import { act, cleanup, fireEvent, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CALENDAR_PREFS_DEFAULTS, withMonthMode } from '../calendar-prefs.js'
import { resetCalendarSections } from '../calendar-sections-context.js'
import type { WeatherReady } from '../weather-types.js'
import { ENGLISH, host, resetHost, setHost } from './host-stubs/fake-host.js'
import {
  dateAt,
  dayStart,
  forecast,
  hubHasWeather,
  inputsOf,
  mountApp,
  type View,
} from './host-stubs/weather-host.js'
import { HOME, HOUR_MS } from './weather-fixtures.js'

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

const MINUTE_MS = 60_000
/** Ten in the morning, so that the hours that pass here stay in the same day. */
const MORNING = new Date(2026, 11, 14, 10, 20)

const pass = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const asked = (): number => inputsOf('weatherForecast.getForecast').length
const credits = (view: View): string =>
  view.getByTestId('weather-credit').parentElement?.textContent ?? ''

beforeEach(() => {
  vi.useFakeTimers({ now: MORNING })
  resetHost()
  resetCalendarSections()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function open(answer: unknown, tab?: 'agenda' | 'weather'): Promise<View> {
  hubHasWeather({ 'weatherForecast.getForecast': answer })
  const view = mountApp()
  await pass(50)
  if (tab !== undefined) {
    fireEvent.click(view.getByTestId(`section-tab-${tab}`))
    await pass(50)
  }
  return view
}
const expired = (): WeatherReady => forecast(HOME, { ageMs: 10 * HOUR_MS, expired: true })

describe('the calendar over an old forecast', () => {
  it('says its age beside the credit, in the month and in the Agenda; a fresh one says nothing', async () => {
    const fresh = await open(forecast())
    expect(credits(fresh)).toBe('Weather data by Example.org')
    cleanup()
    resetCalendarSections()
    const month = await open(expired())
    expect(credits(month)).toMatch(/Example\.org.*forecast of .*12:20.*, 10 hours ago$/)
    expect(month.queryByTestId('weather-stale')).toBeNull()
    fireEvent.click(month.getByTestId('section-tab-agenda'))
    await pass(50)
    expect(credits(month)).toMatch(/10 hours ago$/)
  })

  it('says it on a wide window, in the expanded month and in the sheet of a day', async () => {
    setHost({ wide: true })
    expect(credits(await open(expired()))).toMatch(/10 hours ago$/)
    cleanup()
    setHost({ wide: false })
    host.stored.set('prefs', JSON.stringify(withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded')))
    const view = await open(expired())
    expect(credits(view)).toMatch(/10 hours ago$/)
    fireEvent.click(view.getByTestId(`calendar-day-${dayStart(0)}`))
    await pass(50)
    expect(view.getByRole('dialog').textContent).toMatch(/10 hours ago/)
    expect(within(view.getByRole('dialog')).getByTestId('weather-credit')).toBeTruthy()
  })

  it('a failed refresh is said with its age even before the forecast expires', async () => {
    const view = await open(
      forecast(HOME, { ageMs: 3 * HOUR_MS, refreshFailure: { reason: 'timeout', atMs: 0 } }),
    )
    expect(credits(view)).toMatch(/3 hours ago$/)
  })

  it('left open without the hub, it grows old by itself', async () => {
    const first = forecast()
    let answers = true
    const view = await open(() => (answers ? first : Promise.reject(new Error('offline'))))
    answers = false
    expect(credits(view)).toBe('Weather data by Example.org')
    await pass(7 * HOUR_MS)
    expect(asked()).toBeGreaterThan(1)
    expect(credits(view)).toMatch(/7 hours ago$/)
  })
})

describe('a calendar left open', () => {
  it('gets new icons', async () => {
    let answer = forecast()
    const view = await open(() => answer)
    const icon = (): string | null | undefined =>
      view
        .getByTestId(`calendar-weather-${dateAt(0)}`)
        .querySelector('[data-icon]')
        ?.getAttribute('data-icon')
    expect(icon()).toBe('sun')
    const snow = forecast()
    answer = {
      ...snow,
      forecast: {
        ...snow.forecast,
        daily: (snow.forecast.daily ?? []).map((entry) => ({ ...entry, condition: 'snow' })),
      },
    }
    await pass(31 * MINUTE_MS)
    expect(icon()).toBe('snowflake')
  })

  it('asks at the pace the hub reads the home, and not while another page covers it', async () => {
    await open(() => forecast())
    expect(asked()).toBe(1)
    await pass(29 * MINUTE_MS)
    expect(asked()).toBe(1)
    await pass(2 * HOUR_MS)
    expect(asked()).toBe(5)
    act(() => setHost({ focused: false }))
    await pass(3 * HOUR_MS)
    expect(asked()).toBe(5)
    act(() => setHost({ focused: true }))
    await pass(31 * MINUTE_MS)
    expect(asked()).toBe(6)
  })

  it('a week draws no weather and asks for none', async () => {
    const view = await open(() => forecast())
    fireEvent.click(view.getByText(ENGLISH['v2.calendarApp.view.week'] ?? ''))
    const before = asked()
    await pass(2 * HOUR_MS)
    expect(asked()).toBe(before)
  })
})

describe('the Weather page left open without the hub', () => {
  it('moves on with the hours: now, the strip and the rain never tell the past', async () => {
    const start = Math.floor(MORNING.getTime() / HOUR_MS) * HOUR_MS
    const base = forecast()
    const first: WeatherReady = {
      ...base,
      nextPrecipitation: {
        state: 'expected',
        kind: 'rain',
        startMs: start,
        endMs: start + HOUR_MS,
        probability: 90,
        amount: 2,
      },
      forecast: {
        ...base.forecast,
        hourly: (base.forecast.hourly ?? []).map((entry, index) => ({
          ...entry,
          temperature: 20 + index,
        })),
      },
    }
    let answers = true
    const view = await open(
      () => (answers ? first : Promise.reject(new Error('offline'))),
      'weather',
    )
    answers = false
    expect(view.getByTestId('weather-now').textContent).toMatch(/rain until 11/)
    expect(view.getByTestId('weather-strip').textContent).toContain('20°')
    await pass(HOUR_MS)
    expect(view.getByTestId('weather-now').textContent).not.toMatch(/rain/)
    expect(view.getByTestId('weather-strip').textContent).not.toContain('20°')
    await pass(2 * HOUR_MS)
    expect(view.getByTestId('weather-now').textContent).toContain('23°')
    await pass(4 * HOUR_MS)
    expect(view.getByTestId('weather-stale').textContent).toContain('7 hours')
  })

  it('a phone whose clock is wrong tells the age the hub told', async () => {
    const ahead = forecast(HOME, { ageMs: 20 * MINUTE_MS })
    vi.setSystemTime(MORNING.getTime() + 9 * HOUR_MS)
    const view = await open(ahead, 'weather')
    expect(view.queryByTestId('weather-stale')).toBeNull()
    expect(view.getByTestId('weather-strip').textContent).toMatch(/^10/)
  })
})
