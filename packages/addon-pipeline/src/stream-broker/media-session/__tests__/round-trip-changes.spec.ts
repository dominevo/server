/**
 * A path whose round trip changes under a running stream, as a phone sees when it leaves the Wi-Fi.
 * What the path holds changes with it: a limit that keeps the old number starves the link, and one
 * that follows every number builds the queue it is there to prevent (D1283).
 */
import { describe, expect, it } from 'vitest'
import { type CarrierName, SessionRig } from './fixtures/session-rig.js'
import { LOW, SIXTEEN_MBIT, SyntheticCamera } from './fixtures/synthetic-camera.js'

const BOTH: readonly CarrierName[] = ['web-socket', 'data-channel']
const SECONDS = 20
const PICTURES = SECONDS * 25

/** The round trip of the path at the start, and at each tenth of a second after 3 s. */
const CHANGES: Readonly<Record<string, { from: number; at: (tick: number) => number }>> = {
  'stays at 10 ms': { from: 10, at: () => 10 },
  'stays at 60 ms': { from: 60, at: () => 60 },
  'grows from 10 to 60 ms': { from: 10, at: () => 60 },
  'grows from 6 to 150 ms': { from: 6, at: () => 150 },
  'falls from 60 to 10 ms': { from: 60, at: () => 10 },
  'jumps between 10 and 60 ms': { from: 10, at: (tick) => (tick % 4 === 0 ? 10 : 60) },
}
const CASES = BOTH.flatMap((carrier) => [
  ...Object.keys(CHANGES).map((name) => ({ carrier, name, mbit: 40 })),
  // Little to spare: a path that is not asked again brings a fraction of the stream.
  { carrier, name: 'grows from 10 to 60 ms', mbit: 20 },
  { carrier, name: 'grows from 6 to 150 ms', mbit: 20 },
])

describe('a round trip that changes', () => {
  it.each(CASES)('$carrier, $mbit Mbit/s, $name: the stream arrives whole', async ({
    carrier,
    name,
    mbit,
  }) => {
    const { from, at } = CHANGES[name]!
    const path = { bitsPerSecond: mbit * 1_000_000, roundTripMs: from }
    const rig = new SessionRig(carrier, path)
    await rig.open(1, 101, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 5))
    await rig.run(3_000)
    const before = rig.page.units(1).length
    for (let tick = 0; tick < SECONDS * 10; tick += 1) {
      path.roundTripMs = at(tick)
      await rig.run(100)
    }
    // A meter that never asks the path loses 42 pictures or more in most of these.
    expect(rig.page.units(1).length - before).toBeGreaterThan(PICTURES * 0.97)
    expect(rig.said('drop').length).toBe(0)
  })

  it.each(BOTH)('%s: a slow link that stays as it is lets two streams through', async (carrier) => {
    const rig = new SessionRig(carrier, { bitsPerSecond: 5_000_000, roundTripMs: 60 })
    const fourMbit = { gop: 50, pictureBytes: 16_950, keyframeBytes: 169_500 }
    await rig.open(1, 101, new SyntheticCamera(rig.clock, fourMbit, 5))
    await rig.open(2, 102, new SyntheticCamera(rig.clock, LOW, 5))
    // A twentieth of the link is free: what the openings brought at once may cost a drop at first.
    await rig.run(5_000)
    const before = [1, 2].map((stream) => rig.page.units(stream).length)
    const dropsAtFirst = rig.said('drop').length
    const arrivals: number[] = []
    const receive = rig.carrier.onArrived
    rig.carrier.onArrived = (message) => {
      arrivals.push(rig.clock.now())
      receive(message)
    }
    await rig.run(30_000)
    // To ask the path, a whole round trip goes by with nothing on the wire: once in 30 s.
    const gaps = arrivals.slice(1).map((at, index) => at - arrivals[index]!)
    const pauses = gaps.filter((ms) => ms >= 50)
    expect(pauses.length).toBeLessThanOrEqual(1)
    expect(Math.max(...gaps)).toBeLessThan(150)
    expect(rig.said('drop').length - dropsAtFirst).toBe(0)
    const [big, small] = [1, 2].map((stream, at) => rig.page.units(stream).slice(before[at]))
    expect(big!.length).toBeGreaterThan(30 * 25 - 10)
    expect(small!.length).toBeGreaterThan(30 * 25 - 10)
    const waits = small!.slice(1).map(({ at }, index) => at - small![index]!.at)
    // A keyframe of the big stream takes 270 ms here, and the small one has its turns between.
    expect(Math.max(...waits)).toBeLessThan(200)
  })

  it('data-channel: a growth that the queue explains too is not missed for good', async () => {
    const path = { bitsPerSecond: 5_000_000, roundTripMs: 10 }
    const rig = new SessionRig('data-channel', path)
    const fourMbit = { gop: 50, pictureBytes: 16_950, keyframeBytes: 169_500 }
    await rig.open(1, 101, new SyntheticCamera(rig.clock, fourMbit, 5))
    await rig.open(2, 102, new SyntheticCamera(rig.clock, LOW, 5))
    await rig.run(5_000)
    const inTenSeconds = async (): Promise<number> => {
      const before = rig.page.units(1).length
      await rig.run(10_000)
      return rig.page.units(1).length - before
    }
    path.roundTripMs = 60
    // The path is asked 30 s after the last time at the latest, and a drop ends at a keyframe.
    await rig.run(35_000)
    expect(await inTenSeconds()).toBeGreaterThan(240)
    path.bitsPerSecond = 40_000_000
    expect(await inTenSeconds()).toBeGreaterThan(240)
    expect(await inTenSeconds()).toBeGreaterThan(240)
  })

  it.each(BOTH)('%s: the queue is short again once the path has settled', async (carrier) => {
    const firstPictureMs = async (big: boolean): Promise<number> => {
      const path = { bitsPerSecond: 20_000_000, roundTripMs: 60 }
      const rig = new SessionRig(carrier, path)
      if (big) await rig.open(1, 101, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 10))
      await rig.run(3_000)
      path.roundTripMs = 10
      await rig.run(5_000)
      const askedAt = rig.clock.now()
      await rig.open(2, 102, new SyntheticCamera(rig.clock, LOW, 13))
      await rig.run(400)
      return (rig.page.units(2)[0]?.at ?? Infinity) - askedAt
    }
    expect((await firstPictureMs(true)) - (await firstPictureMs(false))).toBeLessThanOrEqual(50)
  })
})
