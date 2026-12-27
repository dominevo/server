/** People at home and out, for the specs and the screenshots. Invented people and places. */
import { DeviceRole, DeviceType, type DeviceTile, type Place, type TileText } from '@dominevo/types'
import type { PresenceDevice } from '../data/people'
import { text, tile } from './tiles'

const HOUR_MS = 3_600_000

export type At = 'home' | 'away' | 'silent' | { readonly place: string }

const said = (key: 'home' | 'away', words: string): TileText => ({
  key: `vocab:hero.sensors.presence.title.${key}`,
  params: {},
  text: words,
})

/** As the hub sends it: `home` is the state of every place with a name, and of one nobody knows. */
export function personTile(deviceId: number, name: string, at: At): DeviceTile {
  const base = { kind: 'presence', role: 'presence', icon: 'user', name } as const
  if (at === 'silent') {
    return tile(deviceId, { ...base, state: 'unknown', stateText: text('—') })
  }
  if (at === 'away') {
    return tile(deviceId, { ...base, state: 'away', stateText: said('away', 'Away') })
  }
  return tile(deviceId, {
    ...base,
    state: 'home',
    stateText: at === 'home' ? said('home', 'Home') : text(at.place),
  })
}

export const phoneOf = (id: number, ownerUserId?: string): PresenceDevice => ({
  id,
  type: DeviceType.PersonalDevice,
  role: DeviceRole.PersonalPhone,
  disabled: false,
  hidden: false,
  ...(ownerUserId !== undefined && { ownerUserId }),
})
export const trackerOf = (id: number): PresenceDevice => ({
  id,
  type: DeviceType.Presence,
  role: null,
  disabled: false,
  hidden: false,
})

export const HOUSE_PLACE: Place = {
  id: 'pl-house',
  name: 'Villa',
  latitude: 0,
  longitude: 0,
  radiusM: 100,
}

export const PEOPLE_TILES: readonly DeviceTile[] = [
  personTile(231, 'Alba', 'home'),
  personTile(232, 'Milo', 'home'),
  personTile(233, 'Lena', 'away'),
  personTile(234, 'Rex', 'silent'),
  personTile(235, 'Nora', { place: 'Office' }),
  personTile(236, 'Otto', { place: 'Villa' }),
  personTile(237, 'Ivo', 'away'),
  personTile(238, 'Tess', { place: 'Office' }),
]

/** Those above that are phones: in none of the places is not away while the home is not one of them. */
export const DEMO_PHONES: ReadonlySet<number> = new Set([237, 238])

/** Only what gives the time of its last change. */
export const personStatus = (deviceId: number, now: number): object | null =>
  deviceId === 233
    ? { state: 'not_home', location: null, gps: null, lastChangedAt: now - 3 * HOUR_MS }
    : null
