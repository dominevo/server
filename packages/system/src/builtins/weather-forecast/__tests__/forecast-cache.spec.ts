/** One fetch path: due, shared, bounded, and what a failure leaves standing. */
import { describe, expect, it } from 'vitest'
import { houseRequests, refreshIntervalMs, WEATHER_REFRESH_MS } from '../request-share.js'
import { HOUR, LANDMARK, makeRig, MINUTE } from './support.js'

const temperatureOf = (
  read: Awaited<ReturnType<Awaited<ReturnType<typeof makeRig>>['forecasts']['read']>>,
) => read.row?.forecast.hourly?.[0]?.temperature

describe('when a place is fetched', () => {
  it('asks once in 30 minutes, then again on the next read, never by itself', async () => {
    const rig = await makeRig()
    await rig.forecasts.read(LANDMARK, 'house')
    rig.clock.now += WEATHER_REFRESH_MS - 1
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.first.asked).toHaveLength(1)
    rig.clock.now += 1
    expect(temperatureOf(await rig.forecasts.read(LANDMARK, 'house'))).toBe(22)
    expect(rig.first.asked).toHaveLength(2)
  })

  it('waits for the expiry the source named when it is later', async () => {
    const rig = await makeRig()
    const { ok } = rig
    rig.first.answer = async () => {
      const answer = await ok()
      return answer.ok ? { ...answer, expiresAtMs: rig.clock.now + 2 * HOUR } : answer
    }
    await rig.forecasts.read(LANDMARK, 'house')
    rig.clock.now += 2 * HOUR - 1
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.first.asked).toHaveLength(1)
    rig.clock.now += 1
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.first.asked).toHaveLength(2)
  })

  it('readers of one place at once share one request', async () => {
    const rig = await makeRig()
    const reads = await Promise.all(
      Array.from({ length: 5 }, () => rig.forecasts.read(LANDMARK, 'house')),
    )
    expect(rig.first.asked).toHaveLength(1)
    expect(new Set(reads.map(temperatureOf))).toEqual(new Set([21]))
  })

  it('the home does not wait for the turn of a person who reads the same spot', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 160 }
    const anna = { userId: 'anna' }
    await rig.forecasts.read(LANDMARK, anna)
    for (let i = 0; i < 40; i += 1) {
      await rig.forecasts.read({ ...LANDMARK, latitude: i }, { userId: `p-${String(i)}` })
    }
    rig.clock.now += 2 * HOUR
    const [hers, home] = await Promise.all([
      rig.forecasts.read(LANDMARK, anna),
      rig.forecasts.read(LANDMARK, 'house'),
    ])
    expect(hers.waitsUntilMs).toBeGreaterThan(rig.clock.now)
    expect([home.waitsUntilMs, home.row?.fetchedAtMs]).toEqual([null, rig.clock.now])
  })

  it('rounds the position before it leaves and in the key', async () => {
    const rig = await makeRig()
    await rig.forecasts.read(LANDMARK, 'house')
    await rig.forecasts.read({ ...LANDMARK, latitude: 48.8571, longitude: 2.2902 }, 'house')
    expect(rig.first.asked).toEqual([
      { latitude: 48.86, longitude: 2.29, timeZone: 'Europe/Paris' },
    ])
  })

  it('a restart serves the kept forecast without a request', async () => {
    const before = await makeRig()
    await before.forecasts.read(LANDMARK, 'house')
    const after = await makeRig({ mem: before.mem })
    expect(temperatureOf(await after.forecasts.read(LANDMARK, 'house'))).toBe(21)
    expect(after.first.asked).toHaveLength(0)
  })
})

describe('a refresh that fails', () => {
  it('keeps the last forecast, and says why and when', async () => {
    const rig = await makeRig()
    await rig.forecasts.read(LANDMARK, 'house')
    const fetchedAtMs = rig.clock.now
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'unreachable' })
    rig.clock.now += HOUR
    const read = await rig.forecasts.read(LANDMARK, 'house')
    expect(temperatureOf(read)).toBe(21)
    expect(read.row?.fetchedAtMs).toBe(fetchedAtMs)
    expect(read.failure).toEqual({ reason: 'unreachable', atMs: rig.clock.now })
  })

  it('is asked again after 5, then 10 minutes, and forgotten by a success', async () => {
    const rig = await makeRig()
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'timeout' })
    await rig.forecasts.read(LANDMARK, 'house')
    rig.clock.now += 5 * MINUTE - 1
    expect((await rig.forecasts.read(LANDMARK, 'house')).failure?.reason).toBe('timeout')
    expect(rig.first.asked).toHaveLength(1)
    rig.clock.now += 1
    await rig.forecasts.read(LANDMARK, 'house')
    rig.clock.now += 10 * MINUTE - 1
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.first.asked).toHaveLength(2)
    rig.clock.now += 1
    rig.first.answer = rig.ok
    expect((await rig.forecasts.read(LANDMARK, 'house')).failure).toBeNull()
  })

  it('waits as long as the service asked, for every place of that source', async () => {
    const rig = await makeRig()
    rig.first.answer = () =>
      Promise.resolve({ ok: false, reason: 'rate-limited', retryAfterMs: 3 * HOUR })
    await rig.forecasts.read(LANDMARK, 'house')
    rig.clock.now += 3 * HOUR - 1
    await rig.forecasts.read({ ...LANDMARK, latitude: 10 }, 'house')
    expect(rig.first.asked).toHaveLength(1)
    rig.clock.now += 1
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.first.asked).toHaveLength(2)
  })

  it('a bad answer for one place does not stop another', async () => {
    const rig = await makeRig()
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'bad-answer' })
    await rig.forecasts.read(LANDMARK, 'house')
    rig.first.answer = rig.ok
    expect((await rig.forecasts.read({ ...LANDMARK, latitude: 10 }, 'house')).row).not.toBeNull()
    expect((await rig.forecasts.read(LANDMARK, 'house')).failure?.reason).toBe('bad-answer')
  })

  it('requests that fail together are one failure', async () => {
    const rig = await makeRig()
    rig.first.answer = () => Promise.resolve({ ok: false, reason: 'timeout' })
    const all = Array.from({ length: 6 }, (_, i) => ({ ...LANDMARK, latitude: i }))
    await Promise.all(all.map((position) => rig.forecasts.read(position, 'house')))
    expect(rig.first.asked).toHaveLength(6)
    rig.clock.now += 5 * MINUTE
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.first.asked).toHaveLength(7)
    // The next one is the second in a row: 10 minutes.
    rig.clock.now += 10 * MINUTE - 1
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.first.asked).toHaveLength(7)
  })

  it('a source that does not answer is paused like one that fails', async () => {
    const rig = await makeRig()
    let looked = 0
    rig.first.list = () => {
      looked += 1
      return Promise.reject(new Error('down'))
    }
    expect((await rig.forecasts.read(LANDMARK, 'house')).failure?.reason).toBe('unreachable')
    rig.clock.now += 5 * MINUTE - 1
    expect((await rig.forecasts.read(LANDMARK, 'house')).failure?.reason).toBe('unreachable')
    expect(looked).toBe(1)
    rig.clock.now += 1
    await rig.forecasts.read(LANDMARK, 'house')
    expect(looked).toBe(2)
  })

  it('a source that throws is a failure, and its text is not logged', async () => {
    const rig = await makeRig()
    rig.first.answer = () => Promise.reject(new Error('GET /48.86,2.29?key=hunter2 failed'))
    expect((await rig.forecasts.read(LANDMARK, 'house')).failure?.reason).toBe('unreachable')
    expect(rig.lines.join('\n')).toContain('refresh failed')
    expect(rig.lines.join('\n')).not.toMatch(/48\.8|2\.29|hunter2/)
  })
})

describe('the choice of the source', () => {
  it('never serves the forecast of the source before, and says so when the new one fails', async () => {
    const rig = await makeRig()
    await rig.forecasts.read(LANDMARK, 'house')
    rig.second.answer = () => Promise.resolve({ ok: false, reason: 'key-refused' })
    expect(await rig.admin.setSource({ sourceId: 'other:second' })).toEqual({
      ok: true,
      selectedSourceId: 'other:second',
    })
    expect(await rig.forecasts.read(LANDMARK, 'house')).toEqual({
      row: null,
      failure: { reason: 'key-refused', atMs: rig.clock.now },
      waitsUntilMs: null,
    })
    expect(rig.first.asked).toHaveLength(1)
  })

  it('drops the forecasts of the source before from memory at once', async () => {
    const rig = await makeRig()
    await rig.forecasts.read(LANDMARK, 'house')
    expect(rig.forecasts.held()).toBe(1)
    await rig.admin.setSource({ sourceId: 'other:second' })
    expect(rig.forecasts.held()).toBe(0)
  })

  it('and does not keep in memory one that arrives after the change', async () => {
    const rig = await makeRig()
    const { ok } = rig
    let arrive = (): void => undefined
    rig.first.answer = () => new Promise((resolve) => (arrive = () => resolve(ok())))
    const pending = rig.forecasts.read(LANDMARK, 'house')
    await expect.poll(() => rig.first.asked.length).toBe(1)
    await rig.admin.setSource({ sourceId: 'other:second' })
    arrive()
    await pending
    expect(rig.forecasts.held()).toBe(0)
  })

  it('refuses a source that is gone or cannot be used, and keeps the choice', async () => {
    const rig = await makeRig()
    rig.second.info = { ...rig.second.info, blocked: 'key-missing' }
    expect(await rig.admin.setSource({ sourceId: 'other:second' })).toEqual({
      ok: false,
      reason: 'source-not-usable',
    })
    expect(await rig.admin.setSource({ sourceId: 'other:third' })).toEqual({
      ok: false,
      reason: 'source-not-found',
    })
    expect((await rig.admin.listSources()).selectedSourceId).toBe('built-in:first')
  })

  it('a source blocked after it was chosen keeps its last forecast and asks nothing', async () => {
    const rig = await makeRig()
    await rig.forecasts.read(LANDMARK, 'house')
    rig.first.info = { ...rig.first.info, blocked: 'disabled' }
    rig.clock.now += HOUR
    const read = await rig.forecasts.read(LANDMARK, 'house')
    expect([temperatureOf(read), read.failure?.reason]).toEqual([21, 'not-usable'])
    expect(rig.first.asked).toHaveLength(1)
  })
})

describe('the requests a source allows', () => {
  it('spreads the places over the day, never under 30 minutes', () => {
    expect(refreshIntervalMs(1, 600)).toBe(30 * MINUTE)
    expect(refreshIntervalMs(3, 160)).toBe(30 * MINUTE)
    expect(refreshIntervalMs(4, 160)).toBe(36 * MINUTE)
    expect(refreshIntervalMs(100, 600)).toBe(4 * HOUR)
  })

  it('keeps a part for the home and the places of the house, by how many they are', () => {
    // One home needs 48 for every half hour; the whole house 101 for every 5 hours.
    expect([1, 2, 4, 21].map((positions) => houseRequests(positions, 160))).toEqual([
      48, 96, 100, 100,
    ])
    expect([1, 4, 21].map((positions) => houseRequests(positions, 600))).toEqual([48, 120, 120])
    expect(refreshIntervalMs(21, houseRequests(21, 160))).toBeLessThan(6 * HOUR)
    // On the built-in source every place of a full hub stays under it too.
    expect(refreshIntervalMs(21, houseRequests(21, 600))).toBeLessThan(6 * HOUR)
    expect(refreshIntervalMs(100, 600 - houseRequests(21, 600))).toBeLessThan(6 * HOUR)
  })

  it('stops at the daily limit and starts again a day later', async () => {
    const rig = await makeRig()
    rig.first.info = { ...rig.first.info, requestsPerDay: 2 }
    const at = (latitude: number) => rig.forecasts.read({ ...LANDMARK, latitude }, 'house')
    await at(1)
    await at(2)
    expect((await at(3)).failure?.reason).toBe('request-limit')
    expect(rig.first.asked).toHaveLength(2)
    rig.clock.now += 24 * HOUR
    expect((await at(3)).row).not.toBeNull()
  })
})
