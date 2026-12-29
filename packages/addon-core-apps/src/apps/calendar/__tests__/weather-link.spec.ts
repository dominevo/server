// @vitest-environment jsdom
/** A `weather:<placeId>` link (planning#1733): it opens the Weather page on that place, once, and only where there is weather. */
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCalendarSections } from '../calendar-sections-context.js'
import { HOUSE_PLACE } from './weather-fixtures.js'
import { host, resetHost, setHost } from './host-stubs/fake-host.js'
import { forecast, hubHasWeather, inputsOf, mountApp, type View } from './host-stubs/weather-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@react-navigation/native', async () => (await import('./host-stubs/fake-host.js')).navigation)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const active = (view: View): string | null => view.getByTestId('app-sections').getAttribute('data-active')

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
})
