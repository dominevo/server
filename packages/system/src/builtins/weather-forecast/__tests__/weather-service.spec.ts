/** The weather as a service, through the real door: what is declared is answered, nothing else is. */
import {
  type CapCaller,
  SUPPORTED_LOCALES,
  type ServiceArgs,
  type ServiceDescriptor,
  type ServiceValueRef,
  type WeatherDay,
  type WeatherForecastData,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { createTestLogger } from '../../app-rules/__tests__/test-logger.js'
import { ADMIN_TOKEN as HOUSE } from '../../services/__tests__/door-world.js'
import { createServicesDoor } from '../../services/services-door.js'
import { weatherService } from '../weather-service.js'
import { HOUR, hourOf, LANDMARK, makeRig, MINUTE } from './support.js'

const ANNA = { userId: 'anna', isAdmin: false, features: ['weather.view'] }
const BRUNO = { ...ANNA, userId: 'bruno' }
const TOWER = { ...LANDMARK, latitude: 45.1, name: 'Tower', region: null, country: null }
const START = Date.UTC(2026, 5, 10, 9)

function dayOf(date: string, over: Partial<WeatherDay> = {}): WeatherDay {
  return {
    date,
    condition: 'rain',
    temperatureMax: 25,
    temperatureMin: 12,
    precipitation: 4,
    precipitationProbability: 80,
    snowfall: null,
    windSpeedMax: null,
    windGustMax: null,
    windBearing: null,
    uvIndexMax: null,
    sunriseMs: null,
    sunsetMs: null,
    ...over,
  }
}

function fullForecast(): WeatherForecastData {
  const point = { humidity: 60, windSpeed: 3, uvIndex: 5 }
  const hourly = Array.from({ length: 48 }, (_, i) =>
    hourOf(START + i * HOUR, {
      ...point,
      temperature: i,
      precipitationProbability: (i * 10) % 100,
    }),
  )
  return {
    current: { ...hourOf(START, { ...point, temperature: 21 }), atMs: START },
    hourly,
    daily: ['2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12'].map((date, i) =>
      dayOf(date, { temperatureMax: 20 + i }),
    ),
    alerts: null,
  }
}

async function open(forecast: WeatherForecastData = fullForecast()) {
  const rig = await makeRig()
  rig.first.answer = () => Promise.resolve({ ok: true, forecast, expiresAtMs: null })
  const { logger } = createTestLogger()
  const door = createServicesDoor({
    logger,
    usage: [],
    accounts: async () => [],
    sources: () => ({
      running: [{ addonId: 'weather-forecast', provider: rig.service }],
      installed: Promise.resolve({ addonIds: ['weather-forecast'], known: true }),
    }),
  })
  const read = async (value: string, args?: ServiceArgs, item = 'home') => {
    const ref: ServiceValueRef = { service: 'weather', item, value, ...(args ? { args } : {}) }
    const [answer] = (await door.read({ caller: HOUSE, refs: [ref] })).answers
    if (answer === undefined) throw new Error('no answer')
    return answer
  }
  return { ...rig, door, read }
}

function everyRef(service: ServiceDescriptor): readonly ServiceValueRef[] {
  return service.values.flatMap((value): readonly ServiceValueRef[] => {
    const base = { service: service.id, item: 'home', value: value.id }
    const [arg] = value.args
    if (arg?.offer.kind !== 'enum') return [base]
    return arg.offer.values.map((choice) => ({ ...base, args: { [arg.key]: choice.value } }))
  })
}

describe('the weather service', () => {
  it('answers every value and every list it declares, and nothing else', async () => {
    const { door, service } = await open()
    const [described] = (await door.describe({ caller: HOUSE })).services
    if (described === undefined) throw new Error('the weather is not offered')
    for (const ref of everyRef(described)) {
      const { answers } = await door.read({ caller: HOUSE, refs: [ref] })
      expect(answers[0]?.reason, `${ref.value} ${JSON.stringify(ref.args)}`).toBeUndefined()
      expect(answers[0]?.value).not.toBeNull()
    }
    for (const list of described.lists) {
      const { rows } = await door.readList({
        caller: HOUSE,
        ref: { service: 'weather', item: 'home', list: list.id },
      })
      expect(rows?.length, list.id).toBeGreaterThan(0)
      for (const column of list.columns) expect(rows?.[0]?.[column.id], column.id).not.toBeNull()
    }
    const undeclared = { item: 'home', value: 'now.pressure', args: {} }
    const { answers } = await service.read({
      service: 'weather',
      forUserId: null,
      refs: [undeclared],
    })
    expect(answers[0]).toMatchObject({ value: null, reason: 'no-binding' })
  })

  it.each(
    SUPPORTED_LOCALES,
  )('has its texts in "%s" and the credit of the source in use', async (locale) => {
    expect(() => weatherService(locale)).not.toThrow()
    const { door } = await open()
    expect((await door.describe({ caller: HOUSE, locale })).services[0]?.attribution?.short).toBe(
      'first',
    )
  })

  it('reads a day at the place, and a span of hours from now', async () => {
    const { read } = await open()
    expect((await read('day.max', { when: 'today' })).value).toBe(21)
    expect((await read('day.max', { when: 'tomorrow' })).value).toBe(22)
    expect((await read('rain.chance', { when: 'next-3-hours' })).value).toBe(20)
    expect((await read('rain.chance', { when: 'tomorrow' })).value).toBe(80)
  })

  it('a hole in the forecast is not "no rain"', async () => {
    const full = fullForecast()
    const hourly = (full.hourly ?? []).map((hour, i) =>
      i === 1 ? { ...hour, precipitation: null, precipitationProbability: null } : hour,
    )
    const { read } = await open({ ...full, hourly })
    for (const value of ['rain.expected', 'rain.chance', 'rain.amount']) {
      expect(await read(value, { when: 'next-3-hours' })).toMatchObject({
        value: null,
        reason: 'no-value',
      })
    }
    expect((await read('rain.expected', { when: 'next-1-hour' })).value).toBe(false)
  })

  it('believes a forecast for 6 hours, and says since when it could not be refreshed', async () => {
    const { clock, first, read } = await open()
    expect((await read('now.temperature')).asOfMs).toBe(START)
    first.answer = () => Promise.resolve({ ok: false, reason: 'unreachable' })
    clock.now = START + 6 * HOUR
    expect(await read('now.temperature')).toMatchObject({
      value: 6,
      asOfMs: START,
      staleSinceMs: clock.now,
    })
    clock.now = START + 6 * HOUR + 1
    expect(await read('now.temperature')).toMatchObject({ value: null, reason: 'expired' })
  })

  it('asks nothing new before the refresh is due: one cache for every reader', async () => {
    const { clock, first, read, person } = await open()
    await read('now.temperature')
    await person.getForecast({ caller: ANNA, placeId: 'home', days: 1, hours: 1 })
    clock.now += 10 * MINUTE
    expect((await read('now.humidity')).freshUntilMs).toBe(START + 30 * MINUTE)
    expect(first.asked).toHaveLength(1)
  })

  it('serves what it holds while a slow refresh goes on, then wakes the readers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { clock, first, read, woken } = await open()
      await read('now.temperature')
      await vi.advanceTimersByTimeAsync(0)
      woken.length = 0
      clock.now += 31 * MINUTE
      let arrive = (): void => undefined
      first.answer = () =>
        new Promise((resolve) => {
          arrive = () => resolve({ ok: true, forecast: fullForecast(), expiresAtMs: null })
        })
      const reading = read('now.temperature')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(await reading).toMatchObject({ value: 21, asOfMs: START })
      expect(woken).toEqual([])
      arrive()
      await vi.advanceTimersByTimeAsync(0)
      expect(woken).toEqual(['home'])
      expect((await read('now.temperature')).asOfMs).toBe(clock.now)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a place of the house is everybody’s; a person’s is theirs, and never the house’s own', async () => {
    const { door, admin, person, woken } = await open()
    const house = await admin.addHousePlace(TOWER)
    const own = await person.addPlace({ caller: ANNA, ...TOWER, name: 'Cove', latitude: 46 })
    if (!house.ok || !own.ok) throw new Error('expected two places')
    const ids = async (caller: CapCaller = HOUSE) =>
      (await door.listItems({ service: 'weather', caller })).items?.map(({ id, owner }) => [
        id,
        owner,
      ])
    const shared = [
      ['home', 'house'],
      [house.place.id, 'house'],
    ]
    expect(await ids(ANNA)).toEqual([...shared, [own.place.id, 'mine']])
    expect(await ids(BRUNO)).toEqual(shared)
    expect(await ids()).toEqual(shared)

    const askedFor = async (item: string, caller: CapCaller = HOUSE) =>
      (
        await door.read({
          caller,
          refs: [{ service: 'weather', item, value: 'now.temperature' }],
        })
      ).answers[0]
    expect((await askedFor(own.place.id, ANNA))?.value).toBe(21)
    expect((await askedFor(own.place.id))?.reason).toBe('not-visible')

    await admin.removeHousePlace({ placeId: house.place.id })
    expect((await askedFor(house.place.id))?.reason).toBe('item-removed')
    expect(woken).toContain(house.place.id)
  })

  describe('one forecast per position, read through somebody’s place', () => {
    /** Anna's forecast is `ageMs` old when Bruno saves a place at the same position. */
    async function shared(ageMs: number) {
      const rig = await open()
      const add = async (caller: typeof ANNA) => {
        const added = await rig.person.addPlace({ caller, ...TOWER })
        if (!added.ok) throw new Error('expected a place')
        return added.place.id
      }
      const readBy = async (caller: typeof ANNA, item: string) => {
        const refs = [{ service: 'weather', item, value: 'now.temperature' }]
        return (await rig.door.read({ caller, refs })).answers[0]
      }
      const annas = await add(ANNA)
      expect((await readBy(ANNA, annas))?.asOfMs).toBe(START)
      rig.first.answer = () => Promise.resolve({ ok: false, reason: 'unreachable' })
      rig.clock.now += ageMs
      // Asked again and refused: the failure is on record before Bruno's place is.
      await readBy(ANNA, annas)
      rig.clock.now += MINUTE
      return { ...rig, readBy, annas, brunos: await add(BRUNO) }
    }

    it.each([
      10 * MINUTE,
      2 * HOUR,
    ])('is never older than the place, after %i ms', async (ageMs) => {
      const { readBy, person, brunos, annas, clock } = await shared(ageMs)
      const savedAtMs = clock.now
      clock.now += 5_000
      const answer = await readBy(BRUNO, brunos)
      expect(answer).toMatchObject({ value: 21, asOfMs: savedAtMs })
      expect(answer?.staleSinceMs ?? savedAtMs).toBeGreaterThanOrEqual(savedAtMs)
      expect(answer?.freshUntilMs).toBeGreaterThanOrEqual(savedAtMs + 5 * MINUTE)
      const asked = { placeId: brunos, days: 1, hours: 1 }
      const forecast = await person.getForecast({ caller: BRUNO, ...asked })
      expect(forecast).toMatchObject({
        state: 'ready',
        fetchedAtMs: savedAtMs,
        ageMs: 5_000,
        forecast: { current: { atMs: savedAtMs } },
      })
      if (forecast.state !== 'ready') return
      expect(forecast.refreshFailure?.atMs ?? savedAtMs).toBeGreaterThanOrEqual(savedAtMs)
      expect((await readBy(ANNA, annas))?.asOfMs).toBe(START)
    })

    it('one too old to believe is not there yet for a new place', async () => {
      const { readBy, person, brunos } = await shared(7 * HOUR)
      expect(await readBy(BRUNO, brunos)).toMatchObject({
        value: null,
        reason: 'read-failed',
        asOfMs: null,
      })
      const asked = { placeId: brunos, days: 1, hours: 1 }
      expect(await person.getForecast({ caller: BRUNO, ...asked })).toMatchObject({
        state: 'unavailable',
        reason: 'no-forecast-yet',
      })
    })

    it('a change of one person’s place is announced without its id', async () => {
      const { readBy, person, admin, woken, ok, first, clock, brunos } = await shared(HOUR)
      const house = await admin.addHousePlace({ ...TOWER, latitude: 47 })
      if (!house.ok) throw new Error('expected a place')
      woken.length = 0
      first.answer = ok
      clock.now += 31 * MINUTE
      await readBy(BRUNO, brunos)
      await vi.waitFor(() => expect(woken).toEqual([null]))
      await readBy(BRUNO, house.place.id)
      await vi.waitFor(() => expect(woken).toEqual([null, house.place.id]))
      await person.removePlace({ caller: BRUNO, placeId: brunos })
      expect(woken).toEqual([null, house.place.id, null])
    })
  })
})
