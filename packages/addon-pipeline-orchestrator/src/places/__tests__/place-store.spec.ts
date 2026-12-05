import { describe, expect, it } from 'vitest'
import { makeFakeRecords } from '../../__tests__/fake-records.js'
import { orchestratorRecordKinds } from '../../record-kinds.js'
import {
  DEFAULT_GEOCODER_URL,
  DEFAULT_MAP_ATTRIBUTION,
  DEFAULT_MAP_TILE_URL,
  PlaceStore,
  PlacesError,
  type MapSettingsValues,
} from '../place-store.js'

async function makeStore(values: MapSettingsValues = {}): Promise<PlaceStore> {
  const fake = makeFakeRecords()
  await fake.records.declare(orchestratorRecordKinds)
  return new PlaceStore({ records: fake.records, readMapSettings: async () => values })
}

const office = { name: 'Office', latitude: 45.1, longitude: 9.2 }

describe('PlaceStore', () => {
  it('default radius 150', async () => {
    const store = await makeStore()
    const placed = await store.upsert(office)
    expect(placed.radiusM).toBe(150)
    expect((await store.list()).map((p) => p.id)).toEqual([placed.id])
  })

  it('radius below 50 refused', async () => {
    const store = await makeStore()
    await expect(store.upsert({ ...office, radiusM: 49 })).rejects.toThrow(PlacesError)
    expect(await store.list()).toEqual([])
  })

  it('duplicate name refused (case-insensitive)', async () => {
    const store = await makeStore()
    await store.upsert(office)
    await expect(store.upsert({ ...office, name: ' OFFICE ' })).rejects.toThrow(/already exists/)
    expect(await store.list()).toHaveLength(1)
  })

  it('upsert by id renames the same place without a duplicate error', async () => {
    const store = await makeStore()
    const a = await store.upsert(office)
    const b = await store.upsert({ ...office, id: a.id, name: 'office', radiusM: 300 })
    expect(b.id).toBe(a.id)
    expect(b.radiusM).toBe(300)
    expect(await store.list()).toHaveLength(1)
  })

  it('remove unknown -> removed:false', async () => {
    const store = await makeStore()
    expect(await store.remove({ id: 'nope' })).toEqual({ removed: false })
    const a = await store.upsert(office)
    expect(await store.remove({ id: a.id })).toEqual({ removed: true })
    expect(await store.list()).toEqual([])
  })

  it('membership of an unknown device is empty and null', async () => {
    const store = await makeStore()
    expect(await store.getMembership({ deviceId: '42' })).toEqual({
      placeIds: [],
      lastFixAt: null,
      presence: null,
    })
  })

  it('getMapSettings defaults, empty geocoder = search off', async () => {
    const store = await makeStore()
    expect(await store.getMapSettings()).toEqual({
      tileUrl: DEFAULT_MAP_TILE_URL,
      attribution: DEFAULT_MAP_ATTRIBUTION,
      geocoderUrl: null,
    })
    expect(DEFAULT_MAP_TILE_URL).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png')
    expect(DEFAULT_GEOCODER_URL).toBe('')
  })

  it('getMapSettings serves operator values; blanks fall back', async () => {
    const store = await makeStore({
      mapTileUrl: 'https://t.example.com/{z}/{x}/{y}.png',
      mapAttribution: '',
      geocoderUrl: 'https://geo.example.com/search',
    })
    expect(await store.getMapSettings()).toEqual({
      tileUrl: 'https://t.example.com/{z}/{x}/{y}.png',
      attribution: DEFAULT_MAP_ATTRIBUTION,
      geocoderUrl: 'https://geo.example.com/search',
    })
  })
})
