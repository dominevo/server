import { describe, expect, it } from 'vitest'
import type { PersonalDeviceMovement, Stay } from '../../../capabilities/personal-device-app.cap.js'
import { DeviceRole, DeviceType } from '../../device-type.js'
import { resolveHeroLayout } from '../hero-layout.js'
import { HERO_SCENES, resolveHeroSceneId } from '../hero-scene.js'
import { buildWire, NOW } from './hero-test-kit.js'

const LOCATION_SLICE = {
  latitude: 45.46,
  longitude: 9.19,
  accuracy: 25,
  heading: null,
  speed: null,
  fixAt: NOW - 60_000,
  lastChangedAt: NOW - 60_000,
}

const STAY: Stay = {
  startMs: NOW - 3 * 3_600_000,
  endMs: NOW - 12 * 60_000,
  lat: 45.46,
  lon: 9.19,
  fixCount: 20,
  placeIds: [],
  address: { displayName: 'Via Roma 1, Milano' },
  addressState: 'found',
  startsBeforeWindow: false,
  endsAfterWindow: false,
}

function whereOf(movement: PersonalDeviceMovement | undefined) {
  const model = buildWire({
    device: {
      id: 7,
      type: DeviceType.PersonalDevice,
      role: DeviceRole.PersonalPhone,
      name: 'Phone',
      online: true,
    },
    caps: ['location'],
    features: [],
    slices: { location: LOCATION_SLICE },
    now: NOW,
    remoteCommands: null,
    access: { canActuate: true },
    ...(movement === undefined ? {} : { movement }),
  })
  return model.rows.find((r) => r.id === 'where')
}

describe('the hero scene of a personal device is its role', () => {
  it.each([
    [DeviceRole.PersonalPhone, 'phone'],
    [DeviceRole.PersonalTablet, 'tablet'],
    [DeviceRole.PersonalWatch, 'watch'],
    [DeviceRole.PersonalEReader, 'e-reader'],
    [DeviceRole.PersonalOther, 'generic'],
  ] as const)('%s draws the %s scene', (role, scene) => {
    expect(resolveHeroSceneId(role, DeviceType.PersonalDevice)).toBe(scene)
    expect(HERO_SCENES).toContain(scene)
  })

  it('a personal device with no known role falls back to the generic scene', () => {
    expect(resolveHeroSceneId(null, DeviceType.PersonalDevice)).toBe('generic')
  })

  it('the layout of a personal device carries the Where row', () => {
    expect(resolveHeroLayout(DeviceType.PersonalDevice, DeviceRole.PersonalWatch).rows).toEqual([
      'where',
    ])
  })
})

describe('the Where row of a personal device', () => {
  it('names the address of the stay it is at', () => {
    const row = whereOf({ state: 'at-stay', stay: STAY })
    expect(row?.status?.en).toBe('Via Roma 1, Milano')
    expect(row?.icon).toBe('map-pin')
  })

  it.each([
    'none',
    'off',
    'failed',
  ] as const)('a stay whose address is %s reads as an unknown location, in both languages', (addressState) => {
    const { address: _address, ...bare } = STAY
    const row = whereOf({ state: 'at-stay', stay: { ...bare, addressState } })
    expect(row?.status?.en).toBe('Unknown location')
    expect(row?.status?.it).toBe('Posizione sconosciuta')
  })

  it('a pending address is still being looked up, never an unknown location', () => {
    const { address: _address, ...bare } = STAY
    const row = whereOf({ state: 'at-stay', stay: { ...bare, addressState: 'pending' } })
    expect(row?.status?.en).toBe('Locating address…')
    expect(row?.status?.en).not.toBe('Unknown location')
    expect(row?.status?.it).toBe('Ricerca indirizzo…')
  })

  it('says it is moving, from the last stay and how long ago it left', () => {
    const row = whereOf({ state: 'moving', fromStay: STAY, sinceMs: NOW - 12 * 60_000 })
    expect(row?.status?.en).toBe('Moving · from Via Roma 1, Milano, 12 min ago')
    expect(row?.status?.it).toContain('In movimento · da Via Roma 1, Milano')
  })

  it('moving from a stay with no address does not name it', () => {
    const { address: _address, ...bare } = STAY
    const row = whereOf({
      state: 'moving',
      fromStay: { ...bare, addressState: 'none' },
      sinceMs: NOW - 12 * 60_000,
    })
    expect(row?.status?.en).toBe('Moving · left 12 min ago')
  })

  it('moving with no stay in the last 24 h says only that', () => {
    const row = whereOf({ state: 'moving', fromStay: null, sinceMs: null })
    expect(row?.status?.en).toBe('Moving')
  })

  it('adds no row when the movement is unknown or was not answered', () => {
    expect(whereOf({ state: 'unknown' })).toBeUndefined()
    expect(whereOf(undefined)).toBeUndefined()
  })
})

describe('a personal device says its battery once', () => {
  function modelOf(type: DeviceType) {
    return buildWire({
      device: { id: 7, type, role: DeviceRole.PersonalPhone, name: 'Phone', online: true },
      caps: ['battery'],
      features: [],
      slices: { battery: { level: 64, charging: 'none', sleeping: false, lastUpdated: 1 } },
      now: NOW,
      remoteCommands: null,
      access: { canActuate: true },
    })
  }

  it('keeps the chip and draws no battery tile in the scene', () => {
    const model = modelOf(DeviceType.PersonalDevice)
    expect(model.badges.some((b) => b.id === 'battery')).toBe(true)
    expect(model.sideTiles.left).toEqual([])
  })

  it('another type still draws the tile', () => {
    expect(modelOf(DeviceType.Camera).sideTiles.left).toHaveLength(1)
  })
})
