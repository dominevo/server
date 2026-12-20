/**
 * The address line asks the hub's geocoder capability, never a geocoder from the browser
 * (planning#1383). The hub's four answers (found, none, off, failed) stay apart (D393).
 *
 * Disarm: map a `failed` answer to the `none` line and the failed rows go red; call `fetch` for the
 * address and the "never asks the browser" row goes red.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GeoAddress } from '../GeoAddress'

const hub = vi.hoisted(() => ({
  status: { data: { enabled: true, host: 'geo.test' } } as {
    data: { enabled: boolean; host: string | null } | undefined
  },
  reverse: { data: undefined, isError: false } as { data: unknown; isError: boolean },
  asked: [] as { input: Record<string, unknown>; enabled: boolean }[],
}))
vi.mock('../../../generated/system-hooks', () => ({
  useGeocoderGetStatus: () => hub.status,
  useGeocoderReverse: (input: Record<string, unknown>, options: { enabled: boolean }) => {
    hub.asked.push({ input, enabled: options.enabled })
    return options.enabled ? hub.reverse : { data: undefined, isError: false }
  },
}))

const POINT = { latitude: 45.4642, longitude: 9.19 }

beforeEach(() => {
  hub.status = { data: { enabled: true, host: 'geo.test' } }
  hub.reverse = { data: undefined, isError: false }
  hub.asked.length = 0
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const state = (): string | null => screen.getByTestId('geo-address').getAttribute('data-state')

describe('GeoAddress', () => {
  it('shows the address the hub resolved, asking in the page language, never the browser', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    hub.reverse = {
      data: { state: 'found', address: { displayName: 'Via Roma 1, Milano' } },
      isError: false,
    }
    render(<GeoAddress deviceId={7} {...POINT} />)
    expect(state()).toBe('found')
    expect(screen.getByText('Via Roma 1, Milano')).toBeTruthy()
    expect(hub.asked.at(-1)?.input).toMatchObject({ ...POINT, deviceId: 7, locale: 'en' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says it is looking while the hub has not answered', () => {
    render(<GeoAddress {...POINT} />)
    expect(state()).toBe('pending')
    expect(screen.getByText('Looking up the address…')).toBeTruthy()
  })

  it('names the host the position is sent to', () => {
    hub.reverse = { data: { state: 'found', address: { displayName: 'x' } }, isError: false }
    render(<GeoAddress {...POINT} />)
    expect(screen.getByText(/geo\.test/)).toBeTruthy()
  })

  it('says the geocoder knows no address here, apart from a failure', () => {
    hub.reverse = { data: { state: 'none' }, isError: false }
    render(<GeoAddress {...POINT} />)
    expect(state()).toBe('none')
    expect(screen.getByText('No address is known for this position.')).toBeTruthy()
  })

  it.each([
    ['the hub answering failed', { data: { state: 'failed' }, isError: false }],
    ['the call itself failing', { data: undefined, isError: true }],
  ])('says the lookup failed on %s, never "no address"', (_name, reverse) => {
    hub.reverse = reverse
    render(<GeoAddress {...POINT} />)
    expect(state()).toBe('failed')
    expect(screen.getByText('The address could not be looked up.')).toBeTruthy()
    expect(screen.queryByText('No address is known for this position.')).toBeNull()
  })

  it.each([
    ['address lookup off on the hub', { enabled: false, host: null }, POINT.latitude],
    ['the hub status not known yet', undefined, POINT.latitude],
    ['no position', { enabled: true, host: 'geo.test' }, null],
  ])('draws nothing and asks nothing with %s', (_name, status, latitude) => {
    hub.status = { data: status }
    render(<GeoAddress latitude={latitude} longitude={POINT.longitude} />)
    expect(screen.queryByTestId('geo-address')).toBeNull()
    expect(hub.asked.every((a) => !a.enabled)).toBe(true)
  })

  it('draws nothing when the hub answers that lookup is off', () => {
    hub.reverse = { data: { state: 'off' }, isError: false }
    render(<GeoAddress {...POINT} />)
    expect(screen.queryByTestId('geo-address')).toBeNull()
  })
})
