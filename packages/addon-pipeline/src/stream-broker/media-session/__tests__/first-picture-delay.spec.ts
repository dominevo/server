/**
 * The number this design stands on (planning#1368): a `low` stream that opens beside one of
 * 16 Mbit/s shows its first picture at most 50 ms later than alone. Both carriers are models: the
 * web socket's system takes everything at once and hides it, the channel has a window of its own.
 */
import { describe, expect, it } from 'vitest'
import { type CarrierName, SessionRig } from './fixtures/session-rig.js'
import { LOW, SIXTEEN_MBIT, SyntheticCamera } from './fixtures/synthetic-camera.js'

const ALLOWED_MS = 50
/** Spread over the two seconds between two keyframes of the big stream. */
const MOMENTS = Array.from({ length: 10 }, (_, index) => index * 211)

const PATHS = [
  { bitsPerSecond: 20_000_000, roundTripMs: 6 },
  { bitsPerSecond: 50_000_000, roundTripMs: 6 },
  { bitsPerSecond: 20_000_000, roundTripMs: 50 },
]
const CASES = (['web-socket', 'data-channel'] satisfies CarrierName[]).flatMap((carrier) =>
  PATHS.map((path) => ({ carrier, path, mbit: path.bitsPerSecond / 1e6, rtt: path.roundTripMs })),
)

type Case = (typeof CASES)[number]

async function firstPictureMs({ carrier, path }: Case, big: boolean, moment: number) {
  const rig = new SessionRig(carrier, path)
  if (big) await rig.open(1, 101, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 10))
  await rig.run(4_000 + moment)
  const askedAt = rig.clock.now()
  await rig.open(2, 102, new SyntheticCamera(rig.clock, LOW, 13))
  await rig.run(400)
  const [first] = rig.page.units(2)
  return first === undefined ? Infinity : first.at - askedAt
}

describe('the first picture of a stream', () => {
  it.each(CASES)('$carrier, $mbit Mbit/s, $rtt ms: beside 16 Mbit/s', async (path) => {
    const alone = await firstPictureMs(path, false, 0)
    const beside: number[] = []
    for (const moment of MOMENTS) beside.push(await firstPictureMs(path, true, moment))
    expect(Math.max(...beside) - alone).toBeLessThanOrEqual(ALLOWED_MS)
  })
})
