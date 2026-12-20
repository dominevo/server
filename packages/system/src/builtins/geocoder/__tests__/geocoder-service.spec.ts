/**
 * The geocoder provider (planning#1383), over the real in-memory records engine and a fake
 * upstream on a clock the spec moves.
 *
 *   - spacing: three different positions reach the service >= 1.1 s apart;
 *   - cache: a position is asked once; a second provider over the same rows asks nothing;
 *     5th-decimal jitter shares the key;
 *   - D393: a 500 and an unreadable answer are `failed` (asked again next time), the service's
 *     "unable to geocode" is `none`, a blank address is `off` with no request at all;
 *   - the upstream sees one generic User-Agent; a device in scope tags every warning.
 *
 * Disarm: drop the `lookups.get` read and the cache rows ask twice; map a thrown lookup to `none`
 * and the failed rows go red; remove the rounding and the jitter row asks twice.
 */
import { describe, expect, it } from 'vitest'
import { GEOCODER_MAX_PENDING, GEOCODER_USER_AGENT } from '../nominatim.js'
import { ANSWER_ROME, makeRig, NOMINATIM } from './support.js'

const rome = { locale: 'it' as const }

describe('geocoder reverse', () => {
  it('spaces upstream requests by at least 1.1 s', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: ANSWER_ROME }) })
    const geocoder = rig.build()
    await Promise.all(
      [45.0, 45.1, 45.2].map((latitude) => geocoder.reverse({ latitude, longitude: 7.6, ...rome })),
    )
    expect(rig.calls).toHaveLength(3)
    expect(rig.calls[1]!.at - rig.calls[0]!.at).toBeGreaterThanOrEqual(1_100)
    expect(rig.calls[2]!.at - rig.calls[1]!.at).toBeGreaterThanOrEqual(1_100)
  })

  it('answers a repeated position from the cache, and a new provider from the stored rows', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: ANSWER_ROME }) })
    const first = await rig.build().reverse({ latitude: 45.07031, longitude: 7.68692, ...rome })
    expect(first).toEqual({
      state: 'found',
      address: { displayName: 'Via Roma 1, Torino, Italia', locality: 'Torino', country: 'Italia' },
    })
    // The upstream sees the position rounded to 4 decimals, never the raw fix.
    expect(rig.calls[0]!.url).toContain('lat=45.0703')
    expect(rig.calls[0]!.url).not.toContain('45.07031')
    // 5th-decimal jitter is the same ~11 m key.
    await rig.build().reverse({ latitude: 45.07034, longitude: 7.68694, ...rome })
    expect(rig.calls).toHaveLength(1)
  })

  it('keys the cache by locale', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: ANSWER_ROME }) })
    const geocoder = rig.build()
    await geocoder.reverse({ latitude: 45.07, longitude: 7.68, locale: 'it' })
    await geocoder.reverse({ latitude: 45.07, longitude: 7.68, locale: 'en' })
    expect(rig.calls).toHaveLength(2)
    expect(rig.calls[1]!.url).toContain('accept-language=en')
  })

  it('shares one request between two askers of one position', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: ANSWER_ROME }) })
    const geocoder = rig.build()
    const [a, b] = await Promise.all([
      geocoder.reverse({ latitude: 45.07, longitude: 7.68, ...rome }),
      geocoder.reverse({ latitude: 45.07, longitude: 7.68, ...rome }),
    ])
    expect(a).toEqual(b)
    expect(rig.calls).toHaveLength(1)
  })

  it('a failed lookup is `failed`, is never cached, and is asked again', async () => {
    let status = 500
    const rig = await makeRig({
      serviceUrl: NOMINATIM,
      reply: () => ({ status, body: status === 200 ? ANSWER_ROME : {} }),
    })
    const geocoder = rig.build()
    expect(await geocoder.reverse({ latitude: 45.07, longitude: 7.68, ...rome })).toEqual({ state: 'failed' })
    status = 200
    expect((await geocoder.reverse({ latitude: 45.07, longitude: 7.68, ...rome })).state).toBe('found')
    expect(rig.calls).toHaveLength(2)
  })

  it('an answer with neither address nor reason is `failed`, not `none`', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: {} }) })
    expect(await rig.build().reverse({ latitude: 1, longitude: 2, ...rome })).toEqual({ state: 'failed' })
  })

  it('the service saying it knows no address is `none`, remembered in memory only', async () => {
    const rig = await makeRig({
      serviceUrl: NOMINATIM,
      reply: () => ({ status: 200, body: { error: 'Unable to geocode' } }),
    })
    const geocoder = rig.build()
    expect(await geocoder.reverse({ latitude: 0.5, longitude: 0.5, ...rome })).toEqual({ state: 'none' })
    expect(await geocoder.reverse({ latitude: 0.5, longitude: 0.5, ...rome })).toEqual({ state: 'none' })
    expect(rig.calls).toHaveLength(1)
    // A new provider has no memory and no stored row: it asks again.
    await rig.build().reverse({ latitude: 0.5, longitude: 0.5, ...rome })
    expect(rig.calls).toHaveLength(2)
  })

  it('a blank service address is `off` and sends nothing', async () => {
    const rig = await makeRig({ serviceUrl: '', reply: () => ({ status: 200, body: ANSWER_ROME }) })
    const geocoder = rig.build('')
    expect(await geocoder.reverse({ latitude: 45, longitude: 7, ...rome })).toEqual({ state: 'off' })
    expect(await geocoder.getStatus({})).toEqual({ enabled: false, host: null })
    expect(rig.calls).toHaveLength(0)
  })

  it('a service address with no reverse sibling is `failed` and says why, tagged with the device', async () => {
    const rig = await makeRig({ serviceUrl: 'https://geo.example.test/lookup', reply: () => ({ status: 200, body: {} }) })
    const result = await rig.build().reverse({ latitude: 45, longitude: 7, ...rome, deviceId: 42 })
    expect(result).toEqual({ state: 'failed' })
    expect(rig.calls).toHaveLength(0)
    expect(rig.lines.find((l) => l.level === 'warn')?.tags).toEqual({ deviceId: 42 })
  })

  it('tags the failure line with the device in scope', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 502, body: {} }) })
    await rig.build().reverse({ latitude: 45, longitude: 7, ...rome, deviceId: 7 })
    expect(rig.lines.filter((l) => l.level === 'warn').every((l) => l.tags?.['deviceId'] === 7)).toBe(true)
    expect(rig.lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('sends one generic User-Agent and nothing else that identifies a site', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: ANSWER_ROME }) })
    await rig.build().reverse({ latitude: 45, longitude: 7, ...rome, deviceId: 9 })
    expect(rig.calls[0]!.userAgent).toBe(GEOCODER_USER_AGENT)
    expect(GEOCODER_USER_AGENT).toMatch(/^Dominevo-Geocoder\/\d+$/)
    expect(rig.calls[0]!.url).not.toContain('9')
  })

  it('honours Retry-After: the next request waits for it', async () => {
    let busy = true
    const rig = await makeRig({
      serviceUrl: NOMINATIM,
      reply: () =>
        busy
          ? { status: 429, body: {}, retryAfter: '120' }
          : { status: 200, body: ANSWER_ROME },
    })
    const geocoder = rig.build()
    expect((await geocoder.reverse({ latitude: 10, longitude: 10, ...rome })).state).toBe('failed')
    busy = false
    await geocoder.reverse({ latitude: 11, longitude: 11, ...rome })
    expect(rig.calls[1]!.at - rig.calls[0]!.at).toBeGreaterThanOrEqual(120_000)
  })
})

describe('geocoder search', () => {
  const HITS = [{ display_name: 'Torino, Italia', lat: '45.07', lon: '7.68' }]

  it('returns the matches, and `off` / `failed` apart from an empty answer', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: HITS }) })
    expect(await rig.build().search({ query: 'torino', locale: 'it', limit: 5 })).toEqual({
      state: 'ok',
      results: [{ displayName: 'Torino, Italia', latitude: 45.07, longitude: 7.68 }],
    })
    expect(rig.calls[0]!.url).toContain('q=torino')
    expect(rig.calls[0]!.url).toContain('limit=5')

    const empty = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: [] }) })
    expect(await empty.build().search({ query: 'x', locale: 'en', limit: 5 })).toEqual({ state: 'ok', results: [] })

    const broken = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 500, body: {} }) })
    expect((await broken.build().search({ query: 'x', locale: 'en', limit: 5 })).state).toBe('failed')

    const off = await makeRig({ serviceUrl: '', reply: () => ({ status: 200, body: HITS }) })
    expect(await off.build('').search({ query: 'x', locale: 'en', limit: 5 })).toEqual({ state: 'off', results: [] })
  })

  it('past the queue bound a lookup is `failed` (busy), never `none`, never cached, logged once per burst', async () => {
    const rig = await makeRig({ serviceUrl: NOMINATIM, reply: () => ({ status: 200, body: ANSWER_ROME }) })
    const geocoder = rig.build()
    const total = GEOCODER_MAX_PENDING + 5
    const results = await Promise.all(
      Array.from({ length: total }, (_, i) => geocoder.reverse({ latitude: 10 + i, longitude: 20, ...rome })),
    )
    expect(results.filter((r) => r.state === 'found')).toHaveLength(GEOCODER_MAX_PENDING)
    expect(results.filter((r) => r.state === 'failed')).toHaveLength(5)
    expect(results.some((r) => r.state === 'none')).toBe(false)
    expect(rig.calls).toHaveLength(GEOCODER_MAX_PENDING)
    const busyLines = rig.lines.filter((l) => l.message.includes('too many lookups'))
    expect(busyLines).toHaveLength(1)
    // not cached: once the lane has drained, a refused position is asked and found
    const refusedIndex = results.findIndex((r) => r.state === 'failed')
    expect(
      (await geocoder.reverse({ latitude: 10 + refusedIndex, longitude: 20, ...rome })).state,
    ).toBe('found')
  })
})
