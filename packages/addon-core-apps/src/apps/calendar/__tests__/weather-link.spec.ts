// @vitest-environment jsdom
/** A `weather:<placeId>` link (planning#1733): it opens the Weather page on that place, once, and only where there is weather. */
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCalendarSections } from '../calendar-sections-context.js'
import { HOUSE_PLACE } from './weather-fixtures.js'
import { host, resetHost, setHost } from './host-stubs/fake-host.js'
import {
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

const active = (view: View): string | null =>
  view.getByTestId('app-sections').getAttribute('data-active')

beforeEach(() => {
  resetHost()
  resetCalendarSections()
  hubHasWeather({ 'weatherForecast.getForecast': forecast(HOUSE_PLACE) })
})
afterEach(cleanup)

describe('a weather link', () => {
  it('opens the Weather page on the place it names', async () => {
    setHost({ launch: { target: 'weather:h1' } })
    const view = mountApp()
    await view.findByTestId('weather-now')
    expect(active(view)).toBe('weather')
    expect(inputsOf('weatherForecast.getForecast').at(-1)).toMatchObject({ placeId: 'h1' })
  })

  it('is applied once: the person can leave the page, and the same link again brings it back', async () => {
    setHost({ launch: { target: 'weather:h1' } })
    const view = mountApp()
    await view.findByTestId('weather-now')
    fireEvent.click(view.getByTestId('section-tab-agenda'))
    await waitFor(() => expect(active(view)).toBe('agenda'))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(active(view)).toBe('agenda')
    setHost({ launch: { target: 'weather:h1' } })
    await waitFor(() => expect(active(view)).toBe('weather'))
  })

  it('leaves the person on the Calendar, with no notice, where the hub has no weather for them', async () => {
    setHost({ features: { 'weather.view': 'denied' }, launch: { target: 'weather:h1' } })
    const view = mountApp()
    await view.findByTestId('calendar-title')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(active(view)).toBe('calendar')
    expect(host.notices).toEqual([])
  })

  /** The hub is slow to say whether there is weather: the link waits. */
  const withLateHub = async (): Promise<View> => {
    setHost({ features: { 'weather.view': 'pending' }, launch: { target: 'weather:h1' } })
    const view = mountApp()
    await view.findByTestId('calendar-title')
    return view
  }
  const settle = (): Promise<void> =>
    act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)))
  const unanswered = (): readonly string[] =>
    host.warnings.filter((line) => line.includes('weather link not opened'))

  it('waits for a slow hub, then opens', async () => {
    const view = await withLateHub()
    await settle()
    expect(active(view)).toBe('calendar')
    setHost({ features: {} })
    await waitFor(() => expect(active(view)).toBe('weather'))
    expect(unanswered()).toEqual([])
  })

  it('is dropped when the person goes to another section while it waits', async () => {
    const view = await withLateHub()
    fireEvent.click(view.getByTestId('section-tab-agenda'))
    await waitFor(() => expect(active(view)).toBe('agenda'))
    setHost({ features: {} })
    await view.findByTestId('section-tab-weather')
    await settle()
    expect(active(view)).toBe('agenda')
    expect(unanswered()).toHaveLength(1)
  })

  it('says once, in the log, that a link was never answered', async () => {
    setHost({ features: { 'weather.view': 'denied' }, launch: { target: 'weather:h1' } })
    const view = mountApp()
    await view.findByTestId('calendar-title')
    await settle()
    fireEvent.click(view.getByTestId('section-tab-agenda'))
    await settle()
    fireEvent.click(view.getByTestId('section-tab-calendar'))
    await settle()
    expect(unanswered()).toHaveLength(1)
  })
})
