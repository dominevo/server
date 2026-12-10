import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GeoAddress } from '../GeoAddress'
import {
  resetReverseGeocodeCache,
  reverseGeocodeHost,
  reverseGeocodeUrl,
  REVERSE_MIN_SPACING_MS,
} from '../reverse-geocode'

const GEOCODER = 'https://geo.test/search'
const POINT = { latitude: 45.4642, longitude: 9.19 }

function answer(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), { status: ok ? 200 : 503 })
}

/** Let the pending timer fire and the fetch chain settle. */
async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_700_000_000_000)
  resetReverseGeocodeCache()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('reverseGeocodeUrl', () => {
  it('asks the search endpoint’s reverse sibling for the point, as JSON', () => {
    const url = new URL(reverseGeocodeUrl(GEOCODER, POINT) ?? '')
    expect(`${url.origin}${url.pathname}`).toBe('https://geo.test/reverse')
    expect(url.searchParams.get('lat')).toBe('45.46420')
    expect(url.searchParams.get('lon')).toBe('9.19000')
    expect(url.searchParams.get('format')).toBe('json')
  })

  it('keeps a path prefix and the query the operator configured', () => {
    const url = new URL(reverseGeocodeUrl('https://geo.test/v1/search/?key=abc', POINT) ?? '')
    expect(url.pathname).toBe('/v1/reverse')
    expect(url.searchParams.get('key')).toBe('abc')
  })

  it.each([
    null,
    undefined,
    '',
    'not a url',
    'https://geo.test/geocode',
  ])('offers no lookup for the geocoder %j', (geocoder) => {
    expect(reverseGeocodeUrl(geocoder, POINT)).toBeNull()
    expect(reverseGeocodeHost(geocoder)).toBeNull()
  })

  it('offers no lookup without a point', () => {
    expect(reverseGeocodeUrl(GEOCODER, null)).toBeNull()
  })
})

describe('GeoAddress', () => {
  it('shows the resolved address of the point', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(answer({ display_name: 'Via Roma 1, Milano' })))
    vi.stubGlobal('fetch', fetchMock)
    render(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    expect(screen.getByTestId('geo-address').getAttribute('data-state')).toBe('pending')
    await settle()
    expect(screen.getByTestId('geo-address').getAttribute('data-state')).toBe('found')
    expect(screen.getByText('Via Roma 1, Milano')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('names the host the position is sent to', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(answer({ display_name: 'x' }))),
    )
    render(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    await settle()
    expect(screen.getByText(/geo\.test/)).toBeTruthy()
  })

  it('says the geocoder knows no address here, apart from a failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(answer({ error: 'Unable to geocode' }))),
    )
    render(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    await settle()
    expect(screen.getByTestId('geo-address').getAttribute('data-state')).toBe('none')
    expect(screen.getByText('No address is known for this position.')).toBeTruthy()
  })

  it.each([
    ['a refused request', () => Promise.resolve(answer({}, false))],
    ['a network error', () => Promise.reject(new Error('offline'))],
    ['an answer with neither an address nor a reason', () => Promise.resolve(answer({}))],
  ])('says the lookup failed on %s, never "no address"', async (_name, respond) => {
    vi.stubGlobal('fetch', vi.fn(respond))
    render(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    await settle()
    expect(screen.getByTestId('geo-address').getAttribute('data-state')).toBe('failed')
    expect(screen.getByText('The address could not be looked up.')).toBeTruthy()
    expect(screen.queryByText('No address is known for this position.')).toBeNull()
  })

  it.each([
    ['no geocoder', null, POINT.latitude],
    ['a geocoder with no reverse endpoint', 'https://geo.test/geocode', POINT.latitude],
    ['no position', GEOCODER, null],
  ])('draws nothing and asks nothing with %s', async (_name, geocoder, latitude) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<GeoAddress geocoderUrl={geocoder} latitude={latitude} longitude={POINT.longitude} />)
    await settle(REVERSE_MIN_SPACING_MS)
    expect(screen.queryByTestId('geo-address')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks once per point and spaces a second point a second apart', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(answer({ display_name: url.includes('46.00000') ? 'Second' : 'First' })),
    )
    vi.stubGlobal('fetch', fetchMock)
    const view = render(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    await settle()
    view.rerender(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    view.rerender(<GeoAddress geocoderUrl={GEOCODER} latitude={46} longitude={9.19} />)
    await settle(REVERSE_MIN_SPACING_MS - 200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('geo-address').getAttribute('data-state')).toBe('pending')
    await settle(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Second')).toBeTruthy()

    // Back on the first point: answered from memory, no third request.
    view.rerender(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    await settle(REVERSE_MIN_SPACING_MS)
    expect(screen.getByText('First')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('never asks for a point that moved on before its turn', async () => {
    const fetchMock = vi.fn((_url: string) => Promise.resolve(answer({ display_name: 'A' })))
    vi.stubGlobal('fetch', fetchMock)
    const view = render(<GeoAddress geocoderUrl={GEOCODER} {...POINT} />)
    await settle()
    view.rerender(<GeoAddress geocoderUrl={GEOCODER} latitude={46} longitude={9} />)
    view.rerender(<GeoAddress geocoderUrl={GEOCODER} latitude={47} longitude={9} />)
    await settle(REVERSE_MIN_SPACING_MS)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toContain('lat=47.00000')
  })
})
