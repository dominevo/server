/** Live streams over a whole session: real messages, a modelled carrier, a clock moved by hand. */
import { decodeVideoConfig } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  BURST_DRAIN_MAX_MS,
  CONNECTION_WAITING_MAX_BYTES,
  LIVE_UNCONFIRMED_MAX_MS,
  STREAM_WAITING_MAX_BYTES,
} from '../limits.js'
import { type CarrierName, HOME, SessionRig } from './fixtures/session-rig.js'
import {
  LOW,
  OTHER_PPS,
  PARAMETER_SETS,
  SIXTEEN_MBIT,
  SyntheticCamera,
} from './fixtures/synthetic-camera.js'

const BOTH: readonly CarrierName[] = ['web-socket', 'data-channel']
const numberOf = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN)

describe.each(BOTH)('a live stream over a %s', (carrier) => {
  it('starts with the keyframe shown, the rest of the GOP decoded only, then live', async () => {
    const rig = new SessionRig(carrier, HOME)
    await rig.open(1, 104, new SyntheticCamera(rig.clock, LOW, 10))
    await rig.run(500)

    expect(rig.page.refusals).toEqual([])
    expect(rig.page.texts.map((text) => text.t).slice(0, 6)).toEqual([
      'welcome',
      'opened',
      'run',
      'state',
      'clock',
      'attach',
    ])
    const units = rig.page.units(1).map(({ header }) => header)
    expect(units[0]!.flags).toMatchObject({ keyframe: true, burst: false, discontinuity: false })
    expect(units.slice(1, 9).every(({ flags }) => flags.burst)).toBe(true)
    expect(units.slice(9).some(({ flags }) => flags.burst)).toBe(false)
    expect(units.map(({ timeMs }) => timeMs)).toEqual(units.map((_, index) => index * 40))
    expect(rig.page.media[0]!.header.kind).toBe('video-config')
    expect(rig.page.media.filter(({ header }) => header.kind === 'video-config')).toHaveLength(1)

    // The newest picture of the burst was taken at the attach.
    const [run] = rig.said('run')
    expect(run).toMatchObject({ run: 1, source: 'live', rate: 1, ptsBase: 0 })
    expect(run!.atMs + 9 * 40).toBeLessThanOrEqual(rig.clock.wallNow() - 500)
    expect(run!.atMs + 9 * 40).toBeGreaterThan(rig.clock.wallNow() - 520)

    const [attach] = rig.said('attach')
    expect(attach).toMatchObject({ burstMs: 360, source: 'current-gop' })
    expect(rig.lines('media stream attach')).toMatchObject([
      { deviceId: 104, meta: { stream: 1, outcome: 'caught up', requestedMs: 0, burstMs: 360 } },
    ])
  })

  it('a slow link: the big stream drops, the small one beside it loses nothing', async () => {
    const rig = new SessionRig(carrier, { bitsPerSecond: 10_000_000, roundTripMs: 20 })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 5))
    await rig.open(2, 102, new SyntheticCamera(rig.clock, LOW, 5))
    await rig.run(15_000)

    expect(rig.page.refusals).toEqual([])
    expect(rig.said('drop').length).toBeGreaterThan(0)
    expect(rig.said('drop').every(({ stream }) => stream === 1)).toBe(true)
    const small = rig.page.units(2).map(({ header }) => header.timeMs)
    expect(small.length).toBeGreaterThan(360)
    expect(small).toEqual(small.map((_, index) => index * 40))

    // Every hole of the big one ends at a keyframe that says so.
    const big = rig.page.units(1).map(({ header }) => header)
    const afterHole = big.filter(({ timeMs }, at) => at > 0 && timeMs - big[at - 1]!.timeMs > 40)
    expect(afterHole.length).toBeGreaterThan(0)
    expect(afterHole.every(({ flags }) => flags.keyframe && flags.discontinuity)).toBe(true)

    rig.session.close('normal')
    const ended = rig.lines('media stream ended')
    expect(ended.map(({ deviceId }) => deviceId)).toEqual([101, 102])
    for (const { meta } of ended) {
      expect(numberOf(meta['maxUnconfirmedMs'])).toBeLessThanOrEqual(LIVE_UNCONFIRMED_MAX_MS)
    }
    expect(ended[1]!.meta).toMatchObject({ dropped: 0, drops: 0 })
  })

  it('a link that needs longer for a keyframe than a page may owe still shows keyframes', async () => {
    const rig = new SessionRig(carrier, { bitsPerSecond: 3_000_000, roundTripMs: 20 })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 5))
    await rig.run(40_000)
    const shownAt = rig.page
      .units(1)
      .flatMap(({ header, at }) =>
        header.kind === 'video-unit' && header.flags.keyframe ? [at] : [],
      )
    const waits = shownAt.slice(1).map((at, index) => at - shownAt[index]!)
    expect(shownAt.length).toBeGreaterThan(8)
    // Two GOPs: one keyframe leaves while the next goes by.
    expect(Math.max(...waits)).toBeLessThan(4_500)
  })

  it('a link far too slow shows a keyframe now and then, and they do not get older and older', async () => {
    const rig = new SessionRig(carrier, { bitsPerSecond: 1_000_000, roundTripMs: 20 })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 5))
    await rig.run(90_000)
    const ages = rig.page.units(1).map(({ header, at }) => at - header.timeMs)
    expect(ages.length).toBeGreaterThan(8)
    // One keyframe alone takes 5.4 s here.
    expect(Math.max(...ages)).toBeLessThan(6_500)
  })

  // Around three quarters of what the stream needs: a drop finds keyframes that have not begun to
  // leave, and at one of these speeds it is one with a new config.
  it.each([
    1_000_000, 1_100_000, 1_200_000, 1_300_000,
  ])('a config that was given up with its picture leaves again with the next one, %s bit/s', async (bitsPerSecond) => {
    const [sps, pps] = PARAMETER_SETS
    const setsOf = (gop: number) => [sps!, gop % 4 < 2 ? pps! : OTHER_PPS]
    const rig = new SessionRig(carrier, { bitsPerSecond, roundTripMs: 20 })
    const shape = { gop: 50, pictureBytes: 6_800, keyframeBytes: 68_000, setsOf }
    await rig.open(1, 101, new SyntheticCamera(rig.clock, shape, 5))
    await rig.run(60_000)
    expect(rig.said('drop').length).toBeGreaterThan(3)
    const configs = new Map(
      rig.page.media.flatMap(({ header, payload }) => {
        const config = decodeVideoConfig(payload)
        return header.kind === 'video-config' && config.ok ? [[header.epoch, config.value]] : []
      }),
    )
    const wrong = rig.page.units(1).filter(({ header }) => {
      const expected = setsOf(Math.floor(header.timeMs / 40 / shape.gop))[1]
      const sent = configs.get(header.epoch)?.parameterSets[1]
      return sent === undefined || expected?.equals(sent) !== true
    })
    expect(wrong.map(({ header }) => header.timeMs)).toEqual([])
  })

  it('the hole of a drop counts for nothing: one stall is one drop', async () => {
    const rig = new SessionRig(carrier, HOME)
    await rig.open(1, 104, new SyntheticCamera(rig.clock, LOW, 5))
    await rig.run(1_000)
    // The page stops confirming for longer than the limit, then goes on as if nothing had been.
    rig.page.acks = false
    await rig.run(3_000)
    rig.page.acks = true
    await rig.run(8_000)
    expect(rig.said('drop')).toHaveLength(1)
    expect(rig.said('drop')[0]!.durationMs).toBeGreaterThan(500)
    rig.session.close('normal')
    expect(rig.lines('media stream ended')[0]!.meta).toMatchObject({ drops: 1 })
  })

  it('goes on when all it sent has arrived, though the page confirms only at the next picture', async () => {
    const rig = new SessionRig(carrier, HOME)
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    await rig.open(1, 104, camera)
    await rig.run(500)
    rig.page.acks = false
    await rig.run(6_000)
    // One picture of a whole GOP now and then, instead of a stream that stands still for ever.
    const newest = rig.page.units(1).at(-1)!
    expect(rig.clock.now() - newest.at).toBeLessThan(2_100)
  })
})

describe('the start of a stream', () => {
  it('may take longer than a page may owe: what comes live meanwhile counts for nothing', async () => {
    const rig = new SessionRig('web-socket', { bitsPerSecond: 14_000_000, roundTripMs: 6 })
    const shape = { gop: 100, keyframeBytes: 3_000_000, pictureBytes: 1_000 }
    await rig.open(1, 104, new SyntheticCamera(rig.clock, shape, 2))
    // Past the next keyframe: only there would the page hear of a drop.
    await rig.run(6_000)
    expect(rig.lines('media stream attach')).toMatchObject([{ meta: { outcome: 'caught up' } }])
    expect(rig.said('attach')[0]!.drainMs).toBeGreaterThan(LIVE_UNCONFIRMED_MAX_MS)
    expect(rig.said('drop')).toEqual([])
  })

  it('gives up at the deadline what has not left by then', async () => {
    const rig = new SessionRig('web-socket', { bitsPerSecond: 8_000_000, roundTripMs: 6 })
    await rig.open(1, 104, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 40))
    await rig.run(BURST_DRAIN_MAX_MS + 3_000)
    const held = rig.page.units(1).filter(({ header }) => header.timeMs < 40 * 40)
    expect(held.length).toBeGreaterThan(5)
    expect(held.at(-1)!.at).toBeLessThan(BURST_DRAIN_MAX_MS + 100)
  })

  it('that does not drain in time is dropped, and what was asked first still arrives', async () => {
    const rig = new SessionRig('web-socket', { bitsPerSecond: 1_500_000, roundTripMs: 40 })
    await rig.open(1, 104, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 40))
    await rig.run(BURST_DRAIN_MAX_MS + 3_000)
    expect(rig.lines('media stream attach')).toMatchObject([{ meta: { outcome: 'too slow' } }])
    expect(rig.said('attach')[0]!.drainMs).toBe(BURST_DRAIN_MAX_MS)
    const units = rig.page.units(1)
    expect(units.map(({ header }) => header.flags.keyframe)).toContain(true)
    expect(units.length).toBeLessThan(10)
  })

  it('that is larger than a stream may hold is only its keyframe', async () => {
    const rig = new SessionRig(
      'web-socket',
      { bitsPerSecond: 1e9, roundTripMs: 2 },
      { runs: false },
    )
    const huge = { keyframeBytes: 2_000_000, pictureBytes: 1_000_000, gop: 50 }
    expect(huge.pictureBytes * 20).toBeGreaterThan(STREAM_WAITING_MAX_BYTES)
    const camera = new SyntheticCamera(rig.clock, huge, 20)
    await rig.open(1, 104, camera)
    await rig.run(1_000)
    expect(rig.page.units(1)).toHaveLength(1)
    camera.send(huge.gop - 20 + 1)
    await rig.run(1_000)
    expect(rig.page.units(1)).toHaveLength(2)
    expect(rig.page.units(1)[1]!.header.flags).toMatchObject({ keyframe: true, burst: false })
    expect(rig.said('drop')).toHaveLength(1)
  })

  it('of many streams is held only up to what a connection may hold', async () => {
    const path = { bitsPerSecond: 1e9, roundTripMs: 2 }
    const rig = new SessionRig('web-socket', path, { streams: 16, runs: false })
    // 11 MB each: one is under the limit of a stream, all of them are 176 MB.
    const big = { keyframeBytes: 600_000, pictureBytes: 550_000, gop: 50 }
    for (let stream = 1; stream <= 16; stream += 1) {
      await rig.open(stream, 100 + stream, new SyntheticCamera(rig.clock, big, 20))
    }
    await rig.run(1_900)
    const counts = Array.from({ length: 16 }, (_, index) => rig.page.units(index + 1).length)
    // Every one of them shows a picture; the ones there was no room for only that.
    expect(new Set(counts)).toEqual(new Set([20, 1]))
    const bytes = counts.filter((count) => count === 20).length * 20 * big.pictureBytes
    // What had left while they were opened made room for others: 1.25 MB in the 10 ms of each.
    expect(bytes).toBeLessThan(CONNECTION_WAITING_MAX_BYTES + 16 * 1_250_000 + 1_000_000)
  })

  it('without a held picture says that it loads, and starts at the next keyframe', async () => {
    const rig = new SessionRig('web-socket', HOME)
    await rig.open(1, 104, new SyntheticCamera(rig.clock, LOW, 0))
    expect(rig.said('state').map(({ state }) => state)).toEqual(['loading'])
    await rig.run(200)
    expect(rig.said('state').map(({ state }) => state)).toEqual(['loading', 'live'])
    expect(rig.said('attach')[0]!.source).toBe('next-keyframe')
  })
})

describe('the source of a stream', () => {
  it('is dialed again: a new run and config, time goes on, nothing of the old run follows', async () => {
    const rig = new SessionRig('web-socket', HOME)
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    await rig.open(1, 104, camera)
    await rig.run(1_000)
    camera.restart()
    await rig.run(1_000)
    expect(rig.said('run').map(({ run }) => run)).toEqual([1, 2])
    const headers = rig.page.units(1).map(({ header }) => header)
    const first = headers.findIndex(({ run }) => run === 2)
    expect(headers[first]!.flags).toMatchObject({ keyframe: true, discontinuity: true })
    expect(headers[first]!.epoch).toBe(headers[first - 1]!.epoch + 1)
    expect(headers.slice(first).every(({ run }) => run === 2)).toBe(true)
    expect(headers[first]!.timeMs).toBe(rig.said('run')[1]!.ptsBase)
    const times = headers.map(({ timeMs }) => timeMs)
    expect(times).toEqual(times.toSorted((a, b) => a - b))
    // The page is told what an attach cost once; the log has every run.
    expect(rig.said('attach')).toHaveLength(1)
    expect(rig.lines('media stream attach')).toHaveLength(2)
  })

  it('is dialed again while its burst leaves: what waits of the old run is given up', async () => {
    const rig = new SessionRig('web-socket', { bitsPerSecond: 20_000_000, roundTripMs: 6 })
    const camera = new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 30)
    await rig.open(1, 104, camera)
    await rig.run(400)
    camera.restart()
    await rig.run(3_000)
    const runs = rig.page.units(1).map(({ header }) => header.run)
    expect(runs.filter((run) => run === 1).length).toBeLessThan(15)
    expect(runs.filter((run) => run === 2).length).toBeGreaterThan(20)
  })

  it('turns out to reorder its pictures: the view goes to the other transport', async () => {
    const rig = new SessionRig('web-socket', HOME)
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    await rig.open(1, 104, camera)
    await rig.run(300)
    camera.reorder()
    await rig.run(50)
    expect(rig.said('ended')).toEqual([{ t: 'ended', stream: 1, reason: 'failed', fallback: true }])
    expect(camera.closed).toBe(true)
    expect(rig.lines('media stream ended')).toMatchObject([
      { deviceId: 104, meta: { reason: 'failed', detail: 'the stream reorders its pictures' } },
    ])
  })

  it('is stopped by the broker: said to the page, one line', async () => {
    const rig = new SessionRig('web-socket', HOME)
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    await rig.open(1, 104, camera)
    camera.brokerStops()
    await rig.run(50)
    expect(rig.said('ended')).toMatchObject([{ reason: 'source-lost', fallback: false }])
    expect(rig.lines('media stream ended')).toHaveLength(1)
  })
})
