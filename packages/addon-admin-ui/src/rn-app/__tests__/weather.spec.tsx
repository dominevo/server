/** The weather of a place on a page of the phone. */
import type { WeatherForecastAnswer } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { CARD_ICONS, weatherSkyOf } from '@dominevo/ui-library'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { forecastAt, PLACE_MINE } from '../../dashboards/__fixtures__/readings'
import { cardWordOf } from '../../dashboards/model/weather'
import { skyIconOf } from '../map/weather'
import { open } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, servePage } from './page-hub'

const CARD: Cells = { w: 4, h: 2 }
const NOW = Date.UTC(2026, 0, 10, 15, 20)
const HOUR_MS = 3_600_000

beforeEach(() => {
  resetHost()
  host.dateLocale = 'en-US'
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    shouldAdvanceTime: true,
  })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function serve(
  answer: () => unknown = () => forecastAt(NOW),
  settings: Record<string, string> = {},
  cells: Cells = CARD,
  over: Partial<DashboardWidget> = {},
): void {
  servePage([], [{ ...widget('weather1', 'weather', [], settings), ...over }], cells)
  host.answers.set('weatherForecast.getForecast', answer)
  host.answers.set('preferences.get', () => ({ rows: [] }))
}
const said = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByText(words, undefined, { timeout: 3_000 })
const pass = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const refused = (): never => {
  throw Object.assign(new Error('refused'), { data: { code: 'FORBIDDEN' } })
}
const broken = (): never => {
  throw new Error('broken')
}
const not = (answer: WeatherForecastAnswer) => () => answer

describe('the weather on a page of the phone', () => {
  it('says the place, the next rain, the temperature and five hours, and no credit', async () => {
    serve()
    open()
    await said('rain from 6:00 PM')
    expect(screen.getAllByText('12°')).toHaveLength(2)
    expect(screen.getAllByTestId('hour')).toHaveLength(5)
    screen.getByText('3 PM')
    expect(screen.queryByText('Demo forecast')).toBeNull()
    screen.getByLabelText(/^Weather, 12°, Cloudy, rain from 6:00\s+PM/)
  })

  it('asks for the place it was set to, on the clock of that place', async () => {
    let asked: unknown
    serve(undefined, { placeId: PLACE_MINE.id })
    host.answers.set('weatherForecast.getForecast', (input) => {
      asked = input
      return forecastAt(NOW, { ...PLACE_MINE, timeZone: 'Asia/Tokyo' })
    })
    open()
    await said('12 AM')
    expect(asked).toMatchObject({ placeId: PLACE_MINE.id, hours: 24 })
  })

  it('writes degrees in the scale of the person', async () => {
    serve()
    host.answers.set('preferences.get', () => ({
      rows: [
        {
          namespace: 'admin.units',
          value: { temperature: 'fahrenheit' },
          revision: 1,
          updatedAt: 1,
          updatedByDevice: null,
        },
      ],
    }))
    open()
    expect((await screen.findAllByText('54°')).length).toBeGreaterThan(0)
  })

  it('writes a dash for what the source did not say, and why there are no hours', async () => {
    const answer = forecastAt(NOW)
    serve(() => ({
      ...answer,
      forecast: { ...answer.forecast, current: null, hourly: null },
      nextPrecipitation: { state: 'unknown' },
    }))
    open()
    await said('This source gives no hours.')
    screen.getByText('—')
  })

  it('says how old a forecast is that is not the weather of now', async () => {
    serve(() => ({ ...forecastAt(NOW), ageMs: 7 * HOUR_MS }))
    open()
    await said('Forecast from 7 hours ago')
  })

  it.each([
    [{ state: 'home-not-set' }, 'The position of the home is not set.'],
    [{ state: 'place-removed' }, 'This place was removed. Choose another one.'],
    [
      { state: 'unavailable', reason: 'place-not-found', refreshFailure: null },
      'This place is not visible to you.',
    ],
  ] as const)('says why there is no forecast: %o', async (answer, words) => {
    serve(not(answer))
    open()
    await said(words)
  })

  it('tells reading, refused, unread and an old hub apart', async () => {
    serve(() => new Promise(() => {}))
    open()
    await said('Reading')
    cleanup()
    serve(refused)
    open()
    await said('Your role does not have the weather.')
    cleanup()
    serve()
    host.answers.delete('weatherForecast.getForecast')
    open()
    await said('Needs a newer hub')
    cleanup()
    serve(broken)
    open()
    await said('Could not be read. Tap to retry')
    host.answers.set('weatherForecast.getForecast', () => forecastAt(NOW))
    fireEvent.click(screen.getByRole('button', { name: /Could not be read/ }))
    await said('rain from 6:00 PM')
  })

  it('marks as old what could not be read again', async () => {
    serve()
    open()
    await said('rain from 6:00 PM')
    host.answers.set('weatherForecast.getForecast', broken)
    await pass(11 * 60_000)
    screen.getByLabelText(/Old value/)
    screen.getByText('rain from 6:00 PM')
  })

  it('is one line in one row', async () => {
    serve(undefined, {}, { w: 2, h: 1 })
    open()
    await said('12°, Cloudy')
    expect(screen.queryAllByTestId('hour')).toHaveLength(0)
  })

  it('does not ask again while nobody looks', async () => {
    serve()
    open()
    await said('rain from 6:00 PM')
    act(() => change({ frameActive: false }))
    const asked = host.calls.length
    await pass(30 * 60_000)
    expect(host.calls).toHaveLength(asked)
  })
})

describe('the icon of a sky', () => {
  it('is the one of the web widget for every condition', () => {
    const conditions = [
      'clear',
      'mostly-clear',
      'partly-cloudy',
      'cloudy',
      'fog',
      'haze',
      'drizzle',
      'light-rain',
      'rain',
      'heavy-rain',
      'rain-showers',
      'freezing-rain',
      'sleet',
      'light-snow',
      'snow',
      'heavy-snow',
      'snow-showers',
      'hail',
      'thunderstorm',
      'windy',
    ] as const
    for (const condition of conditions) {
      for (const isDay of [true, false]) {
        const word = cardWordOf({ condition, isDay })
        const web = CARD_ICONS[weatherSkyOf(word)].displayName ?? ''
        const kebab = web.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
        expect(skyIconOf(word), `${condition} ${String(isDay)}`).toBe(kebab)
      }
    }
  })
})
