// @vitest-environment jsdom
/** The places of the weather (planning#1660): the two groups, who may change what, and every answer of the search and of a write. */
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { WEATHER_PLACE_NAME_MAX_LENGTH } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCalendarSections } from '../calendar-sections-context.js'
import { PLACE_REFUSAL_KEYS } from '../weather-messages.js'
import type { WeatherPlaceRefusal, WeatherPlaceSearchAnswer } from '../weather-types.js'
import { HOME, HOUSE_PLACE, OWN_PLACE } from './weather-fixtures.js'
import { ENGLISH, HubError, host, platform, resetHost, setHost } from './host-stubs/fake-host.js'
import {
  hubHasWeather,
  inputsOf,
  mountPlaces,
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

const words = (key: string): string =>
  ENGLISH[`v2.calendarApp.weather.${key}`] ?? `no words for ${key}`
const HIT = {
  name: 'Eastbrook',
  region: 'East',
  country: 'Exampleland',
  latitude: 1,
  longitude: 2,
  timeZone: 'Europe/Rome',
}
const FOUND: WeatherPlaceSearchAnswer = {
  state: 'ok',
  places: [HIT],
  credit: { text: 'Example places', shortText: 'Example places', url: 'https://places.example/' },
}
const ADDED = { ok: true, place: { ...OWN_PLACE, id: 'm2', name: 'Eastbrook' } }

beforeEach(() => {
  resetHost()
  resetCalendarSections()
  // A sheet that closes on a phone keeps the next one waiting; the web has no such wait.
  platform.OS = 'web'
  hubHasWeather({ 'weatherForecast.searchPlaces': FOUND })
})
afterEach(cleanup)

async function places(admin: boolean): Promise<View> {
  setHost({ admin })
  const view = mountPlaces()
  await view.findByTestId('weather-places-home')
  return view
}
async function search(view: View, text = 'East'): Promise<void> {
  if (view.queryByTestId('weather-search') === null)
    fireEvent.click(view.getByTestId('toolbar-add'))
  fireEvent.change(view.getByTestId('weather-search'), { target: { value: text } })
}
async function menu(view: View, id: string, action: string): Promise<void> {
  fireEvent.click(view.getByTestId(`weather-place-menu-${id}`))
  fireEvent.click(within(view.getByRole('menu')).getByText(action))
}

describe('the two groups', () => {
  it('an administrator may change the places of the house, but not the home', async () => {
    const view = await places(true)
    expect(view.queryByTestId('weather-place-menu-home')).toBeNull()
    expect(view.getByTestId('weather-place-menu-h1')).toBeTruthy()
    expect(view.getByTestId('weather-place-menu-m1')).toBeTruthy()
  })
  it('everybody else sees them without a menu, and changes their own', async () => {
    const view = await places(false)
    expect(view.getByTestId('weather-places-h1').textContent).toContain('Northport')
    expect(view.queryByTestId('weather-place-menu-h1')).toBeNull()
    expect(view.getByTestId('weather-place-menu-m1')).toBeTruthy()
  })
  it('a list that did not arrive is an error with Retry, not an empty one', async () => {
    hubHasWeather({ 'weatherForecast.listPlaces': () => Promise.reject(new Error('offline')) })
    const view = mountPlaces()
    await view.findByText(words('places.failed'))
    expect(view.queryByTestId('weather-places-empty')).toBeNull()
  })
})

describe('adding a city', () => {
  it('an administrator adds it for themself unless they say otherwise', async () => {
    host.hub['weatherForecast.addPlace'] = ADDED
    const view = await places(true)
    await search(view)
    fireEvent.click(await view.findByTestId('weather-hit-0'))
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull())
    expect(inputsOf('weatherForecast.addPlace')).toEqual([HIT])
    expect(weatherCalls()).not.toContain('weatherForecastAdmin.addHousePlace')
    expect(weatherCalls().filter((name) => name === 'weatherForecast.listPlaces')).toHaveLength(2)
  })
  it('for the house it goes to the list of the house', async () => {
    host.hub['weatherForecastAdmin.addHousePlace'] = { ok: true, place: HOUSE_PLACE }
    const view = await places(true)
    await search(view)
    fireEvent.click(view.getByText(words('add.forHouse')))
    fireEvent.click(await view.findByTestId('weather-hit-0'))
    await waitFor(() => expect(inputsOf('weatherForecastAdmin.addHousePlace')).toEqual([HIT]))
    expect(weatherCalls()).not.toContain('weatherForecast.addPlace')
  })
  it('nobody else is asked for whom', async () => {
    const view = await places(false)
    await search(view)
    expect(view.queryByText(words('add.forHouse'))).toBeNull()
  })
  it('waits for the typing to rest, and asks once', async () => {
    const view = await places(false)
    await search(view, 'E')
    expect(view.getByText(words('add.short'))).toBeTruthy()
    await search(view, 'Ea')
    await search(view, 'Eas')
    expect(view.getByTestId('weather-search-waiting')).toBeTruthy()
    await view.findByTestId('weather-hit-0')
    expect(inputsOf('weatherForecast.searchPlaces')).toEqual([
      { query: 'Eas', locale: 'en', limit: 8 },
    ])
    expect(view.getByTestId('weather-credit').textContent).toBe('Example places')
  })
  it('says busy, failed with the reason, and nothing found', async () => {
    const view = await places(false)
    host.hub['weatherForecast.searchPlaces'] = { state: 'busy' }
    await search(view, 'One')
    await view.findByTestId('weather-search-busy')
    host.hub['weatherForecast.searchPlaces'] = { state: 'failed', reason: 'timeout' }
    await search(view, 'Two')
    expect((await view.findByTestId('weather-search-failed')).textContent).toContain(
      words('reason.timeout'),
    )
    host.hub['weatherForecast.searchPlaces'] = { ...FOUND, places: [] }
    await search(view, 'Three')
    await view.findByTestId('weather-search-nothing')
    host.hub['weatherForecast.searchPlaces'] = () => Promise.reject(new Error('offline'))
    await search(view, 'Four')
    expect((await view.findByTestId('weather-search-failed')).textContent).toContain(
      words('state.failed'),
    )
  })
  it('says each refusal over the results, which stay', async () => {
    const refusals: readonly WeatherPlaceRefusal[] = [
      'not-found',
      'duplicate',
      'person-limit',
      'hub-limit',
      'house-limit',
      'invalid-time-zone',
    ]
    const view = await places(false)
    await search(view)
    await view.findByTestId('weather-hit-0')
    for (const reason of refusals) {
      host.hub['weatherForecast.addPlace'] = { ok: false, reason }
      fireEvent.click(view.getByTestId('weather-hit-0'))
      await waitFor(() =>
        expect(view.getByTestId('weather-add-refused').textContent).toBe(
          ENGLISH[PLACE_REFUSAL_KEYS[reason]],
        ),
      )
    }
    host.hub['weatherForecast.addPlace'] = () => Promise.reject(new Error('offline'))
    fireEvent.click(view.getByTestId('weather-hit-0'))
    await waitFor(() =>
      expect(view.getByTestId('weather-add-refused').textContent).toBe(words('refusal.failed')),
    )
    expect(view.getByTestId('weather-hit-0')).toBeTruthy()
  })
  it('a refusal is about the search it answered: another search clears it', async () => {
    host.hub['weatherForecast.addPlace'] = { ok: false, reason: 'duplicate' }
    const view = await places(false)
    await search(view)
    fireEvent.click(await view.findByTestId('weather-hit-0'))
    await view.findByTestId('weather-add-refused')
    await search(view, 'West')
    expect(view.queryByTestId('weather-add-refused')).toBeNull()
  })
  it('a hub that says no did answer: not allowed, or not accepted', async () => {
    const view = await places(false)
    await search(view)
    await view.findByTestId('weather-hit-0')
    for (const [code, key] of [
      ['FORBIDDEN', 'refusal.forbidden'],
      ['BAD_REQUEST', 'refusal.invalid'],
    ] as const) {
      host.hub['weatherForecast.addPlace'] = () => Promise.reject(new HubError(code, 'any words'))
      fireEvent.click(view.getByTestId('weather-hit-0'))
      await waitFor(() =>
        expect(view.getByTestId('weather-add-refused').textContent).toBe(words(key)),
      )
    }
  })
  it('a name longer than the hub keeps is cut, as a new name is', async () => {
    host.hub['weatherForecast.addPlace'] = ADDED
    host.hub['weatherForecast.searchPlaces'] = {
      ...FOUND,
      places: [{ ...HIT, name: ` ${'n'.repeat(WEATHER_PLACE_NAME_MAX_LENGTH + 20)}` }],
    }
    const view = await places(false)
    await search(view)
    fireEvent.click(await view.findByTestId('weather-hit-0'))
    await waitFor(() =>
      expect(inputsOf('weatherForecast.addPlace')).toEqual([
        { ...HIT, name: 'n'.repeat(WEATHER_PLACE_NAME_MAX_LENGTH) },
      ]),
    )
  })
  it('over a home without a position the new place is the one the page shows', async () => {
    hubHasWeather({
      'weatherForecast.searchPlaces': FOUND,
      'weatherForecast.listPlaces': [{ ...HOME, hasPosition: false }],
      'weatherForecast.addPlace': ADDED,
    })
    const view = await places(false)
    await search(view)
    fireEvent.click(await view.findByTestId('weather-hit-0'))
    await waitFor(() =>
      expect(host.personStored.get('hub-a/alice/weather')).toContain('"placeId":"m2"'),
    )
  })
})

describe('renaming and removing', () => {
  it('a new name is saved, and a refusal keeps the sheet with its reason', async () => {
    host.hub['weatherForecast.renamePlace'] = { ok: false, reason: 'not-found' }
    const view = await places(false)
    await menu(view, 'm1', words('rename.action'))
    fireEvent.change(await view.findByTestId('weather-rename-name'), {
      target: { value: ' Lake house ' },
    })
    fireEvent.click(view.getByTestId('weather-rename-save'))
    await view.findByText(ENGLISH[PLACE_REFUSAL_KEYS['not-found']] ?? '')
    host.hub['weatherForecast.renamePlace'] = { ok: true, place: OWN_PLACE }
    fireEvent.click(view.getByTestId('weather-rename-save'))
    await waitFor(() => expect(view.queryByTestId('weather-rename')).toBeNull())
    expect(inputsOf('weatherForecast.renamePlace').at(-1)).toEqual({
      placeId: 'm1',
      name: 'Lake house',
    })
  })
  it('removing asks first, and says who stops seeing the place', async () => {
    host.hub['weatherForecastAdmin.removeHousePlace'] = { ok: true }
    setHost({ confirmAnswer: false })
    const view = await places(true)
    await menu(view, 'h1', words('remove.action'))
    await waitFor(() => expect(host.askedMessages).toEqual([words('remove.house')]))
    expect(weatherCalls()).not.toContain('weatherForecastAdmin.removeHousePlace')
    setHost({ confirmAnswer: true })
    await menu(view, 'h1', words('remove.action'))
    await waitFor(() =>
      expect(inputsOf('weatherForecastAdmin.removeHousePlace')).toEqual([{ placeId: 'h1' }]),
    )
  })
  it('the page goes back to the home when its own place is removed', async () => {
    host.personStored.set('hub-a/alice/weather', JSON.stringify({ placeId: 'm1', offered: true }))
    host.hub['weatherForecast.removePlace'] = { ok: true }
    const view = await places(false)
    await menu(view, 'm1', words('remove.action'))
    await waitFor(() =>
      expect(host.personStored.get('hub-a/alice/weather')).toBe(
        JSON.stringify({ placeId: 'home', offered: true }),
      ),
    )
  })
  it('while a removal runs another one cannot start', async () => {
    let finish: (answer: unknown) => void = () => undefined
    host.hub['weatherForecast.removePlace'] = () =>
      new Promise((resolve) => {
        finish = resolve
      })
    const view = await places(false)
    await menu(view, 'm1', words('remove.action'))
    await waitFor(() => expect(inputsOf('weatherForecast.removePlace')).toHaveLength(1))
    await waitFor(() =>
      expect(view.getByTestId('weather-place-menu-m1').getAttribute('aria-disabled')).toBe('true'),
    )
    fireEvent.click(view.getByTestId('weather-place-menu-m1'))
    expect(view.queryByRole('menu')).toBeNull()
    finish({ ok: true })
    await waitFor(() =>
      expect(view.getByTestId('weather-place-menu-m1').getAttribute('aria-disabled')).toBeNull(),
    )
    expect(host.asked).toHaveLength(1)
  })
  it('a place already gone counts as removed: no complaint, and the page goes back to the home', async () => {
    host.personStored.set('hub-a/alice/weather', JSON.stringify({ placeId: 'm1', offered: true }))
    host.hub['weatherForecast.removePlace'] = { ok: false, reason: 'not-found' }
    const view = await places(false)
    await menu(view, 'm1', words('remove.action'))
    await waitFor(() =>
      expect(host.personStored.get('hub-a/alice/weather')).toContain('"placeId":"home"'),
    )
    expect(host.notices).toEqual([])
    expect(inputsOf('weatherForecast.listPlaces')).toHaveLength(2)
  })
  it('a removal that did not work says so', async () => {
    host.hub['weatherForecast.removePlace'] = () => Promise.reject(new Error('offline'))
    const view = await places(false)
    await menu(view, 'm1', words('remove.action'))
    await waitFor(() =>
      expect(host.notices).toEqual([
        { title: words('writeFailed'), message: words('refusal.failed') },
      ]),
    )
  })
})
