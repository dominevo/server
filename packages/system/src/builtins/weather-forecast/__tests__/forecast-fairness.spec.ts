/** Who may spend the requests a source allows, and what stays of a place that is gone. */
import {
  WEATHER_BELIEVED_MS,
  WEATHER_HOUSE_PLACES_MAX,
  WEATHER_PLACES_PER_PERSON,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { weatherRecordKinds } from '../record-kinds.js'
import { HOUR, LANDMARK, makeRig, MINUTE } from './support.js'

type Rig = Awaited<ReturnType<typeof makeRig>>

const caller = (userId: string) => ({ userId, isAdmin: false })
const ANNA = caller('anna')
const BRUNO = caller('bruno')
const SPOT = { ...LANDMARK, name: 'Tower', region: null, country: null }
const ASK = { days: 1, hours: 1 }
/** What one person may read in a day of places nobody read before. */
const NEW_PLACES_A_DAY = 20

const read = (rig: Rig, who: typeof ANNA, placeId = 'home') =>
  rig.person.getForecast({ caller: who, ...ASK, placeId })

async function addFor(rig: Rig, who: typeof ANNA, latitude: number): Promise<string> {
  const added = await rig.person.addPlace({ caller: who, ...SPOT, latitude })
  if (!added.ok) throw new Error(added.reason)
  return added.place.id
}

/** Adds, reads and removes `count` places one after the other; the answers of the reads. */
async function passThrough(rig: Rig, who: typeof ANNA, count: number, from = 0) {
  const answers: Awaited<ReturnType<typeof read>>[] = []
  for (let i = 0; i < count; i += 1) {
    const placeId = await addFor(rig, who, -80 + from + i)
    answers.push(await read(rig, who, placeId))
    await rig.person.removePlace({ caller: who, placeId })
  }
  return answers
}

const keptRows = async (rig: Rig) =>
  (await rig.mem.records.kind(weatherRecordKinds.forecasts).query({ limit: 100 })).records.length

const sourceOf = async (rig: Rig) => {
  const [source] = (await rig.admin.listSources()).sources
  if (source === undefined) throw new Error('expected a source')
  return source
}

describe('the requests of a day are shared', () => {
  it('a person reads a bounded number of new places a day, and nobody else notices', async () => {
    const rig = await makeRig()
    const answers = await passThrough(rig, ANNA, NEW_PLACES_A_DAY + 5)
    expect(answers.filter((a) => a.state === 'ready')).toHaveLength(NEW_PLACES_A_DAY)
    expect(answers.at(-1)).toMatchObject({
      reason: 'no-forecast-yet',
      refreshFailure: { reason: 'request-limit' },
    })
    expect((await read(rig, BRUNO, await addFor(rig, BRUNO, 60))).state).toBe('ready')
    // Her own limit is not a failure of the source.
    expect((await sourceOf(rig)).lastFailure).toBeNull()
    rig.clock.now += 24 * HOUR
    expect((await read(rig, ANNA, await addFor(rig, ANNA, 61))).state).toBe('ready')
  })

  it('removed and refused places do not make the others wait longer', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    await passThrough(rig, ANNA, NEW_PLACES_A_DAY + 5)
    expect(await sourceOf(rig)).toMatchObject({
      refreshIntervalMs: 30 * MINUTE,
      personalRefreshIntervalMs: 30 * MINUTE,
    })
  })

  it('a place nobody was served does not count either', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'bad-answer' })
    for (let i = 0; i < 20; i += 1) {
      const who = caller(`p-${String(Math.floor(i / 10))}`)
      expect((await read(rig, who, await addFor(rig, who, i))).state).toBe('unavailable')
    }
    expect((await sourceOf(rig)).personalRefreshIntervalMs).toBe(30 * MINUTE)
  })

  it('the home is read all day long when people have spent their share', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    let last = await passThrough(rig, caller('p-0'), NEW_PLACES_A_DAY)
    for (let i = 1; i < 10; i += 1) {
      last = await passThrough(rig, caller(`p-${String(i)}`), NEW_PLACES_A_DAY)
    }
    expect(last.at(-1)).toMatchObject({ refreshFailure: { reason: 'request-limit' } })
    for (let half = 0; half < 60; half += 1) {
      expect(await read(rig, BRUNO), String(half)).toMatchObject({
        state: 'ready',
        ageMs: 0,
        refreshFailure: null,
      })
      rig.clock.now += 30 * MINUTE
    }
    expect((await sourceOf(rig)).requestsLast24h).toBeLessThanOrEqual(160)
  })

  it('a refusal of one person is not the answer of another who asks for the same spot', async () => {
    const rig = await makeRig()
    await passThrough(rig, ANNA, NEW_PLACES_A_DAY)
    const hers = await addFor(rig, ANNA, 60)
    const his = await addFor(rig, BRUNO, 60)
    const [refused, served] = await Promise.all([read(rig, ANNA, hers), read(rig, BRUNO, his)])
    expect([refused.state, served.state]).toEqual(['unavailable', 'ready'])
  })
})

describe('a hub with every place it may hold, on a source of 160 requests a day', () => {
  async function fullHub() {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    const house = ['home']
    for (let i = 0; i < WEATHER_HOUSE_PLACES_MAX; i += 1) {
      const added = await rig.admin.addHousePlace({ ...SPOT, latitude: i })
      if (added.ok) house.push(added.place.id)
    }
    const people: { who: typeof ANNA; placeId: string }[] = []
    for (let i = 0; i < 100; i += 1) {
      const who = caller(`p-${String(Math.floor(i / WEATHER_PLACES_PER_PERSON))}`)
      people.push({ who, placeId: await addFor(rig, who, -80 + i / 2) })
    }
    return { rig, house, people }
  }

  it('the home and the places of the house are never expired', { timeout: 60_000 }, async () => {
    const { rig, house, people } = await fullHub()
    let oldest = 0
    let waiting = 0
    for (let hour = 0; hour < 60; hour += 1) {
      for (const { who, placeId } of people) {
        const answer = await read(rig, who, placeId)
        if (answer.state !== 'ready') continue
        expect(answer.expired).toBe(answer.ageMs >= WEATHER_BELIEVED_MS)
        if (!answer.expired || answer.refreshFailure !== null) continue
        // Nothing failed: it says until when it waits for its turn.
        expect(answer.waitsForTurnUntilMs).toBeGreaterThan(rig.clock.now)
        waiting += 1
      }
      for (const placeId of house) {
        const answer = await read(rig, BRUNO, placeId)
        if (answer.state !== 'ready') throw new Error(`${placeId}: ${JSON.stringify(answer)}`)
        expect(answer.expired).toBe(false)
        oldest = Math.max(oldest, answer.ageMs)
      }
      rig.clock.now += HOUR
    }
    expect(oldest).toBeLessThan(WEATHER_BELIEVED_MS)
    expect(waiting).toBeGreaterThan(0)
    expect((await sourceOf(rig)).requestsLast24h).toBeLessThanOrEqual(160)
  })
})

describe('when the number of places changes', () => {
  /** Reads these places every 5 minutes; the oldest age of the home and the most requests in 24 h. */
  async function readAll(rig: Rig, hours: number, placeIds: readonly string[]) {
    let oldest = 0
    let requests = 0
    for (let step = 0; step < hours * 12; step += 1) {
      const home = await read(rig, BRUNO)
      if (home.state !== 'ready') throw new Error(JSON.stringify(home))
      oldest = Math.max(oldest, home.ageMs)
      for (const placeId of placeIds) await read(rig, BRUNO, placeId)
      requests = Math.max(requests, (await sourceOf(rig)).requestsLast24h)
      rig.clock.now += 5 * MINUTE
    }
    return { oldest, requests }
  }
  async function addHousePlaces(rig: Rig, count: number): Promise<string[]> {
    const ids: string[] = []
    for (let i = 0; i < count; i += 1) {
      const added = await rig.admin.addHousePlace({ ...SPOT, latitude: i })
      if (added.ok) ids.push(added.place.id)
    }
    return ids
  }

  for (const requestsPerDay of [160, 600]) {
    for (const count of [1, 5, 20]) {
      it(`the home stays under 6 hours after ${String(count)} are removed (${String(requestsPerDay)} a day)`, async () => {
        const rig = await makeRig()
        rig.first.info = { ...rig.first.info, requestsPerDay }
        const ids = await addHousePlaces(rig, count)
        const before = await readAll(rig, 26, ids)
        for (const placeId of ids) await rig.admin.removeHousePlace({ placeId })
        // The room is now for the places of people, who take what they can.
        for (let i = 0; i < 8; i += 1) await passThrough(rig, caller(`p-${String(i)}`), 20)
        const after = await readAll(rig, 26, [])
        expect(Math.max(before.oldest, after.oldest)).toBeLessThan(WEATHER_BELIEVED_MS)
        expect(Math.max(before.requests, after.requests)).toBeLessThanOrEqual(requestsPerDay)
      })
    }
  }

  it('removing a place of the house does not refuse the home what the day still has', async () => {
    const rig = await makeRig()
    const ids = await addHousePlaces(rig, 20)
    await readAll(rig, 26, ids)
    for (const placeId of ids) await rig.admin.removeHousePlace({ placeId })
    const { oldest } = await readAll(rig, 26, [])
    expect(oldest).toBeLessThanOrEqual(30 * MINUTE)
  })

  it('the home stays under 6 hours when the house gets 20 places on a full small source', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    await readAll(rig, 12, [])
    for (let i = 0; i < 8; i += 1) await passThrough(rig, caller(`p-${String(i)}`), 20)
    await readAll(rig, 13, [])
    const after = await readAll(rig, 40, await addHousePlaces(rig, 20))
    expect(after.oldest).toBeLessThan(WEATHER_BELIEVED_MS)
    expect(after.requests).toBeLessThanOrEqual(160)
  })

  /** A source of 160 whose day the house and a person spent at once, all but the home's reserve. */
  async function spentAtOnce() {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    await read(rig, BRUNO)
    await read(rig, ANNA, await addFor(rig, ANNA, 85))
    for (let i = 0; i < 160; i += 1) {
      await rig.forecasts.read({ ...LANDMARK, latitude: i / 2 - 80 }, 'house')
    }
    expect(rig.first.asked).toHaveLength(150)
    return rig
  }

  it('the home makes its reserve last until the day has room again', async () => {
    const { oldest, requests } = await readAll(await spentAtOnce(), 30, [])
    expect(oldest).toBeLessThan(WEATHER_BELIEVED_MS)
    expect(requests).toBeLessThanOrEqual(160)
  })

  it('and never passes the total of the source, also while it fails', async () => {
    const rig = await spentAtOnce()
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'timeout' })
    await readAll(rig, 23, [])
    expect(rig.first.asked).toHaveLength(160)
  })

  it('places of the house added do not refuse a person what the day still has', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    const hers = await addFor(rig, ANNA, 60)
    await read(rig, ANNA, hers)
    for (let i = 0; i < 8; i += 1) await passThrough(rig, caller(`p-${String(i)}`), 20)
    await addHousePlaces(rig, 20)
    rig.clock.now += HOUR
    expect(await read(rig, ANNA, hers)).toMatchObject({ ageMs: 0, refreshFailure: null })
  })
})

describe('a place that was removed', () => {
  it('takes its forecast with it, from memory and from disk', async () => {
    const rig = await makeRig()
    const placeId = await addFor(rig, ANNA, 10)
    await read(rig, ANNA, placeId)
    expect(await keptRows(rig)).toBe(1)
    await rig.person.removePlace({ caller: ANNA, placeId })
    expect(await keptRows(rig)).toBe(0)
    await read(rig, ANNA, await addFor(rig, ANNA, 10))
    expect(rig.first.asked).toHaveLength(2)
  })

  it('and the forecast every source gave for it', async () => {
    const rig = await makeRig()
    const placeId = await addFor(rig, ANNA, 10)
    await read(rig, ANNA, placeId)
    await rig.admin.setSource({ sourceId: 'other:second' })
    await read(rig, ANNA, placeId)
    expect(await keptRows(rig)).toBe(2)
    await rig.person.removePlace({ caller: ANNA, placeId })
    expect(await keptRows(rig)).toBe(0)
  })

  it('leaves it when the home, the house or another person has the same spot', async () => {
    const rig = await makeRig()
    const houseSpot = { ...SPOT, latitude: 20 }
    await rig.admin.addHousePlace(houseSpot)
    const his = await addFor(rig, BRUNO, 30)
    for (const latitude of [LANDMARK.latitude, 20.001, 30.001]) {
      const placeId = await addFor(rig, ANNA, latitude)
      await read(rig, ANNA, placeId)
      await rig.person.removePlace({ caller: ANNA, placeId })
    }
    expect(await keptRows(rig)).toBe(3)
    expect((await read(rig, BRUNO, his)).state).toBe('ready')
    expect(rig.first.asked).toHaveLength(3)
  })

  it('also when the answer arrives after the removal', async () => {
    const rig = await makeRig()
    const { ok } = rig
    let arrive = (): void => undefined
    rig.first.answer = () => new Promise((resolve) => (arrive = () => resolve(ok())))
    const placeId = await addFor(rig, ANNA, 10)
    const pending = read(rig, ANNA, placeId)
    await expect.poll(() => rig.first.asked.length).toBe(1)
    await rig.person.removePlace({ caller: ANNA, placeId })
    arrive()
    expect((await pending).state).toBe('ready')
    await expect.poll(() => keptRows(rig)).toBe(0)
  })

  it('goes with the place of the house too', async () => {
    const rig = await makeRig()
    const added = await rig.admin.addHousePlace({ ...SPOT, latitude: 10 })
    if (!added.ok) throw new Error(added.reason)
    await read(rig, ANNA, added.place.id)
    await rig.admin.removeHousePlace({ placeId: added.place.id })
    expect(await keptRows(rig)).toBe(0)
  })
})

it('a person who is deleted takes their places and forecasts, and nobody else’s', async () => {
  const rig = await makeRig()
  await read(rig, ANNA, await addFor(rig, ANNA, 10))
  await read(rig, BRUNO, await addFor(rig, BRUNO, 11))
  expect(await rig.admin.removeUser({ userId: 'anna' })).toEqual({ removed: 1 })
  const people = await rig.mem.records.kind(weatherRecordKinds['person-places']).query({})
  expect(people.records.map((row) => row.id)).toEqual(['bruno'])
  expect(await keptRows(rig)).toBe(1)
  expect(await rig.admin.removeUser({ userId: 'anna' })).toEqual({ removed: 0 })
})
