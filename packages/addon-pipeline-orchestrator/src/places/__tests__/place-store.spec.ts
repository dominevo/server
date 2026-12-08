import {
  type IScopedLogger,
  PLACE_DUPLICATE_NAME_CODE,
  PLACE_INVALID_CODE,
  readErrorI18n,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeFakeRecords } from '../../__tests__/fake-records.js'
import { orchestratorRecordKinds } from '../../record-kinds.js'
import {
  DEFAULT_GEOCODER_URL,
  DEFAULT_MAP_ATTRIBUTION,
  DEFAULT_MAP_TILE_URL,
  PlaceStore,
  type MapSettingsValues,
} from '../place-store.js'

interface LogLine {
  readonly message: string
  readonly meta: Record<string, unknown>
}

function capturingLogger(lines: LogLine[]): IScopedLogger {
  const warn = (message: string, opts?: { meta?: Record<string, unknown> }): void => {
    lines.push({ message, meta: opts?.meta ?? {} })
  }
  const noop = (): void => {}
  const logger: IScopedLogger = {
    info: noop,
    warn,
    error: noop,
    debug: noop,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (error: unknown) {
    return readErrorI18n(error)?.code ?? 'untyped'
  }
}

async function makeWorld(values: MapSettingsValues = {}) {
  const fake = makeFakeRecords()
  await fake.records.declare(orchestratorRecordKinds)
  const lines: LogLine[] = []
  const store = new PlaceStore({
    records: fake.records,
    logger: capturingLogger(lines),
    readMapSettings: async () => values,
  })
  return { fake, lines, store }
}

async function makeStore(values: MapSettingsValues = {}): Promise<PlaceStore> {
  return (await makeWorld(values)).store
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
    expect(await codeOf(store.upsert({ ...office, radiusM: 49 }))).toBe(PLACE_INVALID_CODE)
    expect(await store.list()).toEqual([])
  })

  it('duplicate name refused (case-insensitive)', async () => {
    const store = await makeStore()
    await store.upsert(office)
    expect(await codeOf(store.upsert({ ...office, name: ' OFFICE ' }))).toBe(
      PLACE_DUPLICATE_NAME_CODE,
    )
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

  it('list logs every record it skips, with its id', async () => {
    const { fake, lines, store } = await makeWorld()
    await store.upsert(office)
    fake.seed('places', { id: 'broken-1', data: { name: '', latitude: 1000 } })
    expect(await store.list()).toHaveLength(1)
    const skipped = lines.filter((l) => l.meta['recordId'] === 'broken-1')
    expect(skipped).toHaveLength(1)
  })

  it('membership of an unknown device is empty and null', async () => {
    const store = await makeStore()
    expect(await store.getMembership({ deviceId: '42' })).toEqual({
      placeIds: [],
      lastFixAt: null,
      presence: null,
    })
  })

  it('membership is the engine answer, and a place change is announced', async () => {
    const fake = makeFakeRecords()
    await fake.records.declare(orchestratorRecordKinds)
    let changes = 0
    const store = new PlaceStore({
      records: fake.records,
      logger: capturingLogger([]),
      readMapSettings: async () => ({}),
      readMembership: async (deviceId) => ({
        placeIds: [`p${deviceId}`],
        lastFixAt: 5,
        presence: 'Home',
      }),
      onPlacesChanged: () => {
        changes += 1
      },
    })
    expect(await store.getMembership({ deviceId: '42' })).toEqual({
      placeIds: ['p42'],
      lastFixAt: 5,
      presence: 'Home',
    })
    const place = await store.upsert({ name: 'Home', latitude: 45, longitude: 9 })
    await store.remove({ id: place.id })
    expect(changes).toBe(2)
  })

  it('getMapSettings defaults to the Nominatim search when the setting is absent', async () => {
    const store = await makeStore()
    expect(await store.getMapSettings()).toEqual({
      tileUrl: DEFAULT_MAP_TILE_URL,
      attribution: DEFAULT_MAP_ATTRIBUTION,
      geocoderUrl: 'https://nominatim.openstreetmap.org/search',
    })
    expect(DEFAULT_MAP_TILE_URL).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png')
    expect(DEFAULT_GEOCODER_URL).toBe('https://nominatim.openstreetmap.org/search')
  })

  it('getMapSettings: a geocoder the operator cleared stays off, blank spaces too', async () => {
    for (const cleared of ['', '   ']) {
      const store = await makeStore({ geocoderUrl: cleared })
      expect((await store.getMapSettings()).geocoderUrl).toBeNull()
    }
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
