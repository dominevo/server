/** Who is at home, on the page of a person who is not an administrator. */
import type { DeviceTile, Place } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { HOUSE_PLACE, personTile, phoneOf, trackerOf } from '../../__fixtures__/demo-people'
import { widget } from '../../__fixtures__/documents'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { personClient } from '../../__fixtures__/person-client'
import { lampOn } from '../../__fixtures__/tiles'
import type { PresenceDevice } from '../../data/people'
import { openWidget, tilesFrom } from './room-host'

const HOUR_MS = 3_600_000
const hub = vi.hoisted(() => ({
  client: { current: null as unknown },
  listeners: new Map<string, ReadonlySet<(event: unknown) => void>>(),
  listAll: vi.fn(),
  status: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => hub.client.current,
  useLiveEvent: (category: string, listener: (event: unknown) => void) => {
    hub.listeners.set(category, new Set([...(hub.listeners.get(category) ?? []), listener]))
  },
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

let tiles: readonly DeviceTile[] = []
let house: readonly PresenceDevice[] = []
let refused: readonly string[] = []
let places: readonly Place[] = []
const open = (config = {}, devices: number[] = []): Promise<void> =>
  openWidget(widget('people01', 'people', devices, config))

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 94),
  )
  tiles = [
    personTile(1, 'Alba', 'home'),
    personTile(2, 'Milo', 'home'),
    personTile(3, 'Lena', 'away'),
  ]
  house = [trackerOf(1), trackerOf(2), trackerOf(3)]
  places = [HOUSE_PLACE]
  hub.listeners.clear()
  hub.listAll.mockReset().mockImplementation(async () => house)
  hub.status.mockReset().mockImplementation(async () => ({
    state: 'not_home',
    location: null,
    gps: null,
    lastChangedAt: Date.now() - 3 * HOUR_MS - 1000,
  }))
  const person = personClient({
    'deviceManager.listAll': hub.listAll,
    'deviceTiles.listSections': async () => NO_CONTAINERS,
    'deviceTiles.getTiles': tilesFrom(() => tiles),
    'presence.getStatus': hub.status,
    'places.list': async () => places,
  })
  hub.client.current = person.client
  refused = person.refused
})
afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
  vi.restoreAllMocks()
  expect(refused).toEqual([])
})

describe('people at home', () => {
  it('says how many are at home and since when somebody is out', async () => {
    await open()
    expect(await screen.findByText('2 at home')).toBeTruthy()
    expect(await screen.findByText('Lena out for 3 hours')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Alba at home' }).textContent).toBe('A')
  })

  it('asks a phone nothing it does not keep, and says it is out', async () => {
    house = [phoneOf(1, 'u1'), phoneOf(3, 'u3')]
    places = [{ ...HOUSE_PLACE, name: 'Home' }]
    await open()
    expect(await screen.findByText('Lena out')).toBeTruthy()
    expect(hub.status).not.toHaveBeenCalled()
  })

  it('writes no time that was only just written', async () => {
    hub.status.mockResolvedValue({
      state: 'not_home',
      location: null,
      gps: null,
      lastChangedAt: Date.now() - 90_000,
    })
    await open()
    expect(await screen.findByText('Lena out')).toBeTruthy()
    await waitFor(() => expect(hub.status).toHaveBeenCalled())
    expect(screen.queryByText(/out for/)).toBeNull()
  })

  it('says who is not known, and does not say that nobody is at home', async () => {
    tiles = [personTile(1, 'Alba', 'silent'), personTile(3, 'Lena', 'away')]
    house = [trackerOf(1), trackerOf(3)]
    await open()
    expect(await screen.findByText('Not known who is at home')).toBeTruthy()
    expect(screen.getByText('Alba not known')).toBeTruthy()
  })

  it('a place counts as the home once it is chosen, and is named before', async () => {
    tiles = [personTile(1, 'Alba', { place: 'Villa' })]
    house = [phoneOf(1, 'u1')]
    await open()
    expect(await screen.findByText('Alba at Villa')).toBeTruthy()
    expect(screen.getByText('Not known who is at home')).toBeTruthy()
    cleanup()
    await open({ homePlaceId: HOUSE_PLACE.id })
    expect(await screen.findByText('1 at home')).toBeTruthy()
  })

  it('phones in none of the places are not out while the home is not one of them', async () => {
    tiles = [personTile(1, 'Alba', 'away'), personTile(2, 'Milo', 'away')]
    house = [phoneOf(1, 'u1'), phoneOf(2, 'u2')]
    places = [{ ...HOUSE_PLACE, name: 'Office' }]
    await open()
    expect(await screen.findByText('Not known who is at home')).toBeTruthy()
    expect(screen.getByText('Alba not known')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Nobody| out/)
    cleanup()
    places = [...places, { ...HOUSE_PLACE, id: 'pl-home', name: 'Home' }]
    await open()
    expect(await screen.findByText('Nobody at home')).toBeTruthy()
    expect(screen.getByText('Alba out')).toBeTruthy()
  })

  it('a chosen place that is gone is not replaced by the one called Home', async () => {
    tiles = [personTile(1, 'Alba', { place: 'Home' }), personTile(2, 'Milo', 'away')]
    house = [phoneOf(1, 'u1'), phoneOf(2, 'u2')]
    places = [{ ...HOUSE_PLACE, id: 'pl-home', name: 'Home' }]
    await open({ homePlaceId: HOUSE_PLACE.id })
    expect(await screen.findByText('Not known who is at home')).toBeTruthy()
    expect(screen.getByText('Milo not known')).toBeTruthy()
  })

  it('without the places a phone is not out, and a tracker still is', async () => {
    const refusing = personClient({
      'deviceManager.listAll': hub.listAll,
      'deviceTiles.getTiles': tilesFrom(() => tiles),
      'presence.getStatus': hub.status,
      'places.list': () => Promise.reject(new Error('no answer')),
    })
    hub.client.current = refusing.client
    tiles = [personTile(1, 'Alba', 'away'), personTile(3, 'Lena', 'away')]
    house = [phoneOf(1, 'u1'), trackerOf(3)]
    await open({}, [1, 3])
    expect(await screen.findByText('Alba not known')).toBeTruthy()
    expect(await screen.findByText(/Lena out for 3 hours/)).toBeTruthy()
  })

  it.each([
    ['en', 'Casa', '1 at home'],
    ['it', 'Home', '1 in casa'],
  ])('in %s a place called %s is the home', async (language, name, headline) => {
    await i18n.changeLanguage(language)
    tiles = [personTile(1, 'Alba', { place: name })]
    house = [phoneOf(1, 'u1')]
    places = [{ ...HOUSE_PLACE, name }]
    await open()
    expect(await screen.findByText(headline)).toBeTruthy()
  })

  it('a hidden device is nobody', async () => {
    hub.listAll.mockResolvedValue([
      { ...trackerOf(1), display: { hidden: true } },
      { ...trackerOf(2), display: { hidden: false } },
    ])
    await open()
    expect(await screen.findByText('1 at home')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Alba/)
  })

  it('gives no sign of who is not for this person, chosen or not', async () => {
    house = [trackerOf(1)]
    await open({}, [1, 3])
    expect(await screen.findByText('1 at home')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Lena|not known|out/)
    cleanup()
    house = []
    await open()
    expect(await screen.findByText('Nobody to show')).toBeTruthy()
  })

  it('a list that was not read is not an empty house', async () => {
    hub.listAll.mockRejectedValue(new Error('no answer'))
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /try again/i }))
    expect(screen.queryByText(/Nobody/)).toBeNull()
  })

  it('who is added later follows', async () => {
    house = [trackerOf(1)]
    await open()
    expect(await screen.findByText('1 at home')).toBeTruthy()
    house = [trackerOf(1), trackerOf(2)]
    const told = hub.listeners.get('device.registered')
    if (!told) throw new Error(`no listener in ${[...hub.listeners.keys()].join()}`)
    act(() =>
      told.forEach((tell) => tell({ data: { deviceId: 2 }, source: { type: 'device', id: 2 } })),
    )
    await waitFor(() => expect(screen.getByText('2 at home')).toBeTruthy(), { timeout: 8000 })
  }, 12_000)

  it('is not asked for by a page without such a widget', async () => {
    tiles = [lampOn(9)]
    await openWidget(widget('tile0001', 'device-tile', [9]))
    await screen.findByText('Lamp')
    expect(hub.listAll).not.toHaveBeenCalled()
  })
})
