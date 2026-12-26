/** What a person's client gets: their own places, one answer shape, no position. */
import {
  WEATHER_HOUSE_PLACES_MAX,
  WEATHER_PLACES_PER_PERSON,
  type WeatherDay,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { weatherRecordKinds } from '../record-kinds.js'
import { HOUR, hourOf, LANDMARK, makeRig } from './support.js'

const caller = (userId: string) => ({ userId, isAdmin: false })
const ANNA = caller('anna')
const BRUNO = caller('bruno')
const TOWER = { ...LANDMARK, name: 'Tower', region: 'Ile-de-France', country: 'France' }
const ASK = { placeId: 'home', days: 16, hours: 48 }

const dayOf = (date: string): WeatherDay => ({
  date,
  condition: 'rain',
  temperatureMax: 0,
  temperatureMin: null,
  precipitation: 0,
  precipitationProbability: null,
  snowfall: null,
  windSpeedMax: null,
  windGustMax: null,
  windBearing: null,
  uvIndexMax: null,
  sunriseMs: null,
  sunsetMs: null,
})

describe('places belong to a person', () => {
  it('nobody lists, reads, renames or removes the place of another', async () => {
    const { person, first } = await makeRig()
    const added = await person.addPlace({ caller: ANNA, ...TOWER })
    if (!added.ok) throw new Error('expected a place')
    const placeId = added.place.id
    expect((await person.listPlaces({ caller: ANNA })).map((p) => p.id)).toEqual(['home', placeId])
    expect((await person.listPlaces({ caller: BRUNO })).map((p) => p.id)).toEqual(['home'])
    expect(await person.getForecast({ caller: BRUNO, ...ASK, placeId })).toEqual({
      state: 'unavailable',
      reason: 'place-not-found',
      refreshFailure: null,
    })
    expect(first.asked).toHaveLength(0)
    const refused = { ok: false, reason: 'not-found' }
    expect(await person.renamePlace({ caller: BRUNO, placeId, name: 'Mine' })).toEqual(refused)
    expect(await person.removePlace({ caller: BRUNO, placeId })).toEqual(refused)
    expect((await person.listPlaces({ caller: ANNA }))[1]?.name).toBe('Tower')
    expect((await person.getForecast({ caller: ANNA, ...ASK, placeId })).state).toBe('ready')
  })

  it('gives a place a stable id, its words apart, and no coordinates', async () => {
    const { person } = await makeRig()
    await person.addPlace({ caller: ANNA, ...TOWER })
    await person.renamePlace({ caller: ANNA, placeId: 'place-1', name: 'Work' })
    expect((await person.listPlaces({ caller: ANNA }))[1]).toEqual({
      id: 'place-1',
      kind: 'saved',
      owner: 'mine',
      name: 'Work',
      region: 'Ile-de-France',
      country: 'France',
      timeZone: 'Europe/Paris',
      hasPosition: true,
    })
  })

  it('stores a position only rounded, and refuses the same spot twice', async () => {
    const { person, mem } = await makeRig()
    const twice = await Promise.all([
      person.addPlace({ caller: ANNA, ...TOWER }),
      person.addPlace({ caller: ANNA, ...TOWER, latitude: 48.8571 }),
    ])
    expect(twice.map((r) => (r.ok ? 'ok' : r.reason))).toEqual(['ok', 'duplicate'])
    const row = await mem.records.kind(weatherRecordKinds['person-places']).get('anna')
    const stored = JSON.stringify(row?.data)
    expect(stored).toContain('"latitude":48.86,"longitude":2.29')
  })

  it('refuses a zone nobody knows and one place too many, also when added at once', async () => {
    const { person } = await makeRig()
    expect(await person.addPlace({ caller: ANNA, ...TOWER, timeZone: 'Mars/Base' })).toEqual({
      ok: false,
      reason: 'invalid-time-zone',
    })
    const all = await Promise.all(
      Array.from({ length: WEATHER_PLACES_PER_PERSON + 1 }, (_, i) =>
        person.addPlace({ caller: ANNA, ...TOWER, latitude: i }),
      ),
    )
    expect(all.filter((r) => r.ok)).toHaveLength(WEATHER_PLACES_PER_PERSON)
    expect(all.at(-1)).toEqual({ ok: false, reason: 'person-limit' })
  })
})

describe('places of the house', () => {
  const ids = async (rig: Awaited<ReturnType<typeof makeRig>>, who: typeof ANNA) =>
    (await rig.person.listPlaces({ caller: who })).map((p) => [p.id, p.owner])

  it('are added by the administrator and seen by everybody, beside their own', async () => {
    const rig = await makeRig()
    await rig.person.addPlace({ caller: ANNA, ...TOWER })
    // The same spot is no duplicate: Anna's list is not the house's, and says nothing about it.
    expect((await rig.admin.addHousePlace(TOWER)).ok).toBe(true)
    expect(await ids(rig, ANNA)).toEqual([
      ['home', 'house'],
      ['place-2', 'house'],
      ['place-1', 'mine'],
    ])
    expect(await ids(rig, BRUNO)).toEqual([
      ['home', 'house'],
      ['place-2', 'house'],
    ])
    const read = await rig.person.getForecast({ caller: BRUNO, ...ASK, placeId: 'place-2' })
    expect(read).toMatchObject({ state: 'ready', place: { owner: 'house' } })
  })

  it('no person changes one, and the administrator changes no person’s', async () => {
    const rig = await makeRig()
    await rig.person.addPlace({ caller: ANNA, ...TOWER })
    await rig.admin.addHousePlace(TOWER)
    const refused = { ok: false, reason: 'not-found' }
    expect(await rig.person.removePlace({ caller: ANNA, placeId: 'place-2' })).toEqual(refused)
    expect(await rig.person.renamePlace({ caller: ANNA, placeId: 'place-2', name: 'x' })).toEqual(
      refused,
    )
    expect(await rig.admin.removeHousePlace({ placeId: 'place-1' })).toEqual(refused)
    expect(await rig.admin.renameHousePlace({ placeId: 'place-1', name: 'x' })).toEqual(refused)
    expect(await ids(rig, ANNA)).toHaveLength(3)
  })

  it('are counted apart from the places of people', async () => {
    const rig = await makeRig()
    const spots = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...TOWER, latitude: i }))
    for (const spot of spots(WEATHER_PLACES_PER_PERSON)) {
      await rig.person.addPlace({ caller: ANNA, ...spot })
    }
    for (const spot of spots(WEATHER_HOUSE_PLACES_MAX)) {
      expect((await rig.admin.addHousePlace(spot)).ok).toBe(true)
    }
    expect(await rig.admin.addHousePlace({ ...TOWER, latitude: 60 })).toEqual({
      ok: false,
      reason: 'house-limit',
    })
    expect((await rig.person.addPlace({ caller: BRUNO, ...TOWER })).ok).toBe(true)
  })

  it('a removed place says so to whoever could see it, and only to them', async () => {
    const rig = await makeRig()
    await rig.person.addPlace({ caller: ANNA, ...TOWER })
    await rig.admin.addHousePlace(TOWER)
    await rig.person.removePlace({ caller: ANNA, placeId: 'place-1' })
    await rig.admin.removeHousePlace({ placeId: 'place-2' })
    const read = (who: typeof ANNA, placeId: string) =>
      rig.person.getForecast({ caller: who, ...ASK, placeId })
    expect(await read(ANNA, 'place-1')).toEqual({ state: 'place-removed' })
    expect(await read(BRUNO, 'place-2')).toEqual({ state: 'place-removed' })
    expect(await read(BRUNO, 'place-1')).toMatchObject({ reason: 'place-not-found' })
    expect(await ids(rig, ANNA)).toEqual([['home', 'house']])
  })
})

describe('the answer', () => {
  it('a forecast that could not be refreshed for 6 hours is still served, marked expired', async () => {
    const rig = await makeRig()
    await rig.person.getForecast({ caller: ANNA, ...ASK })
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'unreachable' })
    const read = async () => {
      const answer = await rig.person.getForecast({ caller: ANNA, ...ASK })
      return answer.state === 'ready' ? [answer.expired, answer.forecast.hourly?.length] : answer
    }
    rig.clock.now += 6 * HOUR - 1
    expect(await read()).toEqual([false, 43])
    rig.clock.now += 1
    expect(await read()).toEqual([true, 42])
  })

  it('carries the source with both credits, when it was fetched, its age and why a refresh failed', async () => {
    const rig = await makeRig()
    await rig.person.getForecast({ caller: ANNA, ...ASK })
    const fetchedAtMs = rig.clock.now
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'timeout' })
    rig.clock.now += 2 * HOUR
    const answer = await rig.person.getForecast({ caller: ANNA, ...ASK, hours: 3 })
    expect(answer).toMatchObject({
      state: 'ready',
      place: { id: 'home', kind: 'home', name: null },
      source: {
        id: 'built-in:first',
        credit: {
          text: 'Weather data by first',
          shortText: 'first',
          url: 'https://first.example.test/',
        },
      },
      fetchedAtMs,
      ageMs: 2 * HOUR,
      refreshFailure: { reason: 'timeout', atMs: rig.clock.now },
      expired: false,
    })
    if (answer.state !== 'ready') return
    // The kept forecast opens with the hour now running, not with the ones gone by.
    expect(answer.forecast.hourly?.map((h) => h.startMs)).toEqual(
      [0, 1, 2].map((i) => rig.clock.now + i * HOUR),
    )
  })

  it('a home nobody placed is its own answer, a home that could not be read is a failure', async () => {
    const rig = await makeRig()
    const placed = rig.site.status
    rig.site.status = async () => ({ ...(await placed()), location: null })
    expect(await rig.person.getForecast({ caller: ANNA, ...ASK })).toEqual({
      state: 'home-not-set',
    })
    expect((await rig.person.listPlaces({ caller: ANNA }))[0]?.hasPosition).toBe(false)
    rig.site.status = () => Promise.reject(new Error('down'))
    expect(await rig.person.getForecast({ caller: ANNA, ...ASK })).toMatchObject({
      state: 'unavailable',
      reason: 'home-position-unread',
    })
    expect(rig.first.asked).toHaveLength(0)
  })

  it('a home that could not be read leaves the other places in the list', async () => {
    const rig = await makeRig()
    await rig.person.addPlace({ caller: ANNA, ...TOWER })
    rig.site.status = () => Promise.reject(new Error('down'))
    const [home, own] = await rig.person.listPlaces({ caller: ANNA })
    expect(home).toMatchObject({ id: 'home', hasPosition: null, timeZone: null })
    expect(own).toMatchObject({ id: 'place-1', owner: 'mine', hasPosition: true })
  })

  it('a date range gives the days known in it and no empty row', async () => {
    const rig = await makeRig()
    const daily = ['2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12'].map(dayOf)
    rig.first.answer = () =>
      Promise.resolve({
        ok: true,
        forecast: { current: null, hourly: [], daily, alerts: null },
        expiresAtMs: null,
      })
    const datesOf = async (range: { from?: string; to?: string; days?: number }) => {
      const answer = await rig.person.getForecast({ caller: ANNA, ...ASK, hours: 0, ...range })
      return answer.state === 'ready' ? answer.forecast.daily?.map((d) => d.date) : answer
    }
    expect(await datesOf({ from: '2026-06-01', to: '2026-06-30' })).toEqual([
      '2026-06-10',
      '2026-06-11',
      '2026-06-12',
    ])
    expect(await datesOf({ from: '2026-06-11', to: '2026-06-11' })).toEqual(['2026-06-11'])
    expect(await datesOf({ from: '2026-07-01', to: '2026-07-31' })).toEqual([])
    expect(await datesOf({ days: 1 })).toEqual(['2026-06-10'])
  })

  it('today is the day at the place, not at the hub', async () => {
    const rig = await makeRig()
    // Still the 10th in Paris, already the 11th in Tokyo.
    rig.clock.now = Date.UTC(2026, 5, 10, 21, 30)
    const daily = ['2026-06-10', '2026-06-11'].map(dayOf)
    rig.first.answer = () =>
      Promise.resolve({
        ok: true,
        forecast: { current: null, hourly: null, daily, alerts: null },
        expiresAtMs: null,
      })
    await rig.person.addPlace({ caller: ANNA, ...TOWER, timeZone: 'Asia/Tokyo' })
    const at = async (placeId: string) => {
      const answer = await rig.person.getForecast({ caller: ANNA, ...ASK, placeId })
      return answer.state === 'ready' ? answer.forecast.daily?.[0]?.date : answer
    }
    expect(await at('place-1')).toBe('2026-06-11')
    expect(await at('home')).toBe('2026-06-10')
  })

  it('the rain ahead is told whatever number of hours is asked', async () => {
    const rig = await makeRig()
    const start = rig.clock.now
    const wet = { condition: 'rain', precipitation: 1, precipitationProbability: 80 } as const
    rig.first.answer = () =>
      Promise.resolve({
        ok: true,
        forecast: {
          current: null,
          hourly: [hourOf(start), hourOf(start + HOUR, wet), hourOf(start + 2 * HOUR)],
          daily: null,
          alerts: null,
        },
        expiresAtMs: null,
      })
    const answer = await rig.person.getForecast({ caller: ANNA, ...ASK, hours: 0 })
    expect(answer).toMatchObject({
      forecast: { hourly: [] },
      nextPrecipitation: { state: 'expected', kind: 'rain', startMs: start + HOUR },
    })
  })
})

describe('the search', () => {
  it('uses the built-in source when the chosen one cannot search, and remembers the answer', async () => {
    const rig = await makeRig()
    let searches = 0
    rig.first.info = { ...rig.first.info, findsPlaces: true }
    rig.first.search = () => {
      searches += 1
      return Promise.resolve({
        ok: true,
        places: [],
        credit: { text: 'Names by first', shortText: 'first', url: 'https://first.example.test/' },
      })
    }
    await rig.admin.setSource({ sourceId: 'other:second' })
    const query = { query: 'Springfield', locale: 'en', limit: 10 }
    expect((await rig.person.searchPlaces({ caller: ANNA, ...query })).state).toBe('ok')
    await rig.person.searchPlaces({ caller: BRUNO, ...query })
    expect(searches).toBe(1)
  })

  it('a person who types without end is told to wait, and others are not', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, findsPlaces: true }
    rig.first.search = () => Promise.resolve({ ok: false, reason: 'bad-answer' })
    const search = (who: typeof ANNA, i: number) =>
      rig.person.searchPlaces({ caller: who, query: `town ${String(i)}`, locale: 'en', limit: 10 })
    for (let i = 0; i < 60; i += 1) await search(ANNA, i)
    expect(await search(ANNA, 61)).toEqual({ state: 'busy' })
    expect((await search(BRUNO, 61)).state).toBe('failed')
    // An hour later she searches again, up to her part of the day.
    rig.clock.now += HOUR
    for (let i = 60; i < 100; i += 1) expect((await search(ANNA, i)).state).toBe('failed')
    expect(await search(ANNA, 100)).toEqual({ state: 'busy' })
    rig.clock.now += HOUR
    expect(await search(ANNA, 101)).toEqual({ state: 'busy' })
    expect((await search(BRUNO, 101)).state).toBe('failed')
    expect(rig.lines.join('\n')).not.toContain('town ')
  })

  it('identical searches at the same time are one request', async () => {
    const rig = await makeRig()
    let searches = 0
    rig.first.info = { ...rig.first.info, findsPlaces: true }
    rig.first.search = () => {
      searches += 1
      return Promise.resolve({ ok: false, reason: 'bad-answer' })
    }
    const query = { query: 'Springfield', locale: 'en', limit: 10 }
    const answers = await Promise.all(
      [ANNA, BRUNO, ANNA].map((who) => rig.person.searchPlaces({ caller: who, ...query })),
    )
    expect(new Set(answers.map((answer) => answer.state))).toEqual(new Set(['failed']))
    expect(searches).toBe(1)
  })
})

it('no log line of a whole life names a position, a place or a person’s words', async () => {
  const rig = await makeRig()
  const { ok } = rig
  await rig.person.addPlace({ caller: ANNA, ...TOWER })
  for (const answer of [ok, () => Promise.resolve({ ok: false, reason: 'timeout' } as const)]) {
    rig.first.answer = answer
    rig.clock.now += 2 * HOUR
    await rig.person.getForecast({ caller: ANNA, ...ASK })
    await rig.person.getForecast({ caller: ANNA, ...ASK, placeId: 'place-1' })
  }
  await rig.admin.setSource({ sourceId: 'other:second' })
  expect(rig.lines.length).toBeGreaterThan(1)
  expect(rig.lines.join('\n')).not.toMatch(/48\.8|2\.29|Tower|Paris|France/)
})
