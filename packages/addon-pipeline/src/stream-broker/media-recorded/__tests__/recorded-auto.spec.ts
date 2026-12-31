/**
 * "Automatic" on a recording (planning#1368): the rule of the live pictures. It begins small, goes up as
 * soon as the link has proved it, comes down when the link falls behind, and keeps what it knows when
 * the page seeks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { H265_SET } from '../../media-socket/__tests__/fixtures/fake-sources.js'
import {
  CAMERA,
  fakeAllTime,
  RecordedRig,
  type RecordedRigOptions,
} from './fixtures/recorded-rig.js'
import { type Footage, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000
const STREAM = { stream: 1 } as const

const footage = (profile: string, pictureBytes: number, over: Partial<Footage> = {}): Footage => ({
  ...{ profile, pictureBytes, from: T0, to: T0 + 3_600_000 },
  ...over,
})
/** About 1.9 Mbit/s and 0.24 Mbit/s. There is no `mid`. */
const FOOTAGE = [footage('high', 8_000), footage('low', 1_000)]
const FAST = { bitsPerSecond: 20_000_000, roundTripMs: 40 }
const H265 = { codec: 'h265', sets: [H265_SET, Buffer.from([0x44, 0x01, 0xc1])] } as const
/** It carries `high`, and has not 1.5 times that. */
const SHORT = { bitsPerSecond: 2_500_000, roundTripMs: 40 }

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

function open(
  options: RecordedRigOptions = {},
  recorded: readonly Footage[] = FOOTAGE,
): RecordedRig {
  const rig = new RecordedRig(recorded, { path: FAST, ...options })
  rig.openAt(AT, { profile: 'auto' })
  return rig
}

/** What the page was told of the picture, in order: the quality, where it stands and why. */
const told = (rig: RecordedRig): readonly unknown[] =>
  [...rig.said('opened'), ...rig.said('profile')].map(({ served, auto }) => [
    served,
    auto?.step,
    auto?.why,
  ])

const servedNow = (rig: RecordedRig): unknown => rig.said('profile').at(-1)?.served ?? 'low'

describe.each(['web-socket', 'data-channel'] as const)('on a %s', (carrier) => {
  it('begins small, and goes up as soon as the link has proved it', async () => {
    const rig = open({ carrier })
    await rig.run(1_500)
    expect(told(rig)).toEqual([
      ['low', 'low', 'start'],
      ['high', 'high', 'link-proven'],
    ])
    expect(rig.shown()[0]).toBe(AT)
    // Nobody asked for the second run.
    expect(rig.runs().map(({ cmd }) => cmd)).toEqual([undefined, undefined])
  })

  it('stays small on a link that has no room to spare', async () => {
    const rig = open({ carrier, path: SHORT })
    await rig.run(60_000)
    expect(told(rig)).toEqual([['low', 'low', 'start']])
    expect(rig.runs()).toHaveLength(1)
  })

  it('comes down when the link falls behind for good, and does not swing', async () => {
    const path = { ...FAST }
    const rig = open({ carrier, path })
    await rig.run(10_000)
    expect(servedNow(rig)).toBe('high')
    path.bitsPerSecond = 1_000_000
    await rig.run(25_000)
    expect(told(rig).slice(2)).toEqual([['low', 'low', 'link-behind']])
    await rig.run(90_000)
    expect(told(rig)).toHaveLength(3)
  })

  it('a seek goes on from what the link proved', async () => {
    const rig = open({ carrier })
    await rig.run(3_000)
    rig.ask({ t: 'seek', ...STREAM, atMs: AT + 20 * MINUTE, cmd: 4 })
    await rig.run(250)
    expect(told(rig).slice(2)).toEqual([
      ['low', 'low', 'start'],
      ['high', 'high', 'link-proven'],
    ])
    expect(rig.runs().map(({ cmd }) => cmd)).toEqual([undefined, undefined, 4, undefined])
  })
})

it('a quality that is named is that quality: `low` never climbs, `high` follows after its wait', async () => {
  const small = new RecordedRig(FOOTAGE, { path: FAST })
  small.openAt(AT, { profile: 'low' })
  await small.run(60_000)
  expect(told(small)).toEqual([['low', undefined, undefined]])
  const large = new RecordedRig(FOOTAGE, { path: SHORT })
  large.openAt(AT, { profile: 'high' })
  await large.run(4_500)
  expect(told(large)).toEqual([['low', undefined, undefined]])
  await large.run(2_000)
  expect(told(large).slice(1)).toEqual([['high', undefined, undefined]])
})

it('takes the best quality that the link proved, by what its footage weighs', async () => {
  // About 7, 0.9 and 0.24 Mbit/s. A `mid` nobody weighed would need 2.5 Mbit/s.
  const three = [footage('high', 30_000), footage('mid', 4_000), footage('low', 1_000)]
  const rig = open({ path: { bitsPerSecond: 2_200_000, roundTripMs: 40 } }, three)
  await rig.run(3_000)
  expect(told(rig).slice(1)).toEqual([['mid', 'mid', 'link-proven']])
  await rig.run(30_000)
  expect(servedNow(rig)).toBe('mid')
})

it('comes back up when the link does, by the waits of the ladder and not by a seek', async () => {
  const path = { ...FAST }
  const rig = open({ path })
  await rig.run(10_000)
  path.bitsPerSecond = 1_000_000
  await rig.run(25_000)
  path.bitsPerSecond = FAST.bitsPerSecond
  rig.ask({ t: 'seek', ...STREAM, atMs: AT + 20 * MINUTE })
  await rig.run(2_000)
  expect(servedNow(rig)).toBe('low')
  await rig.run(60_000)
  expect(servedNow(rig)).toBe('high')
  rig.ask({ t: 'seek', ...STREAM, atMs: AT + 40 * MINUTE })
  await rig.run(400)
  expect(servedNow(rig)).toBe('high')
})

it('time that stands still does not count for the way back up', async () => {
  const path = { ...FAST }
  const rig = open({ path })
  await rig.run(10_000)
  path.bitsPerSecond = 1_000_000
  await rig.run(25_000)
  path.bitsPerSecond = FAST.bitsPerSecond
  rig.ask({ t: 'pause', ...STREAM })
  await rig.run(60_000)
  rig.ask({ t: 'resume', ...STREAM })
  await rig.run(6_000)
  expect(servedNow(rig)).toBe('low')
})

it('a drag shows the smallest quality, and the place it ends at goes on as before', async () => {
  const rig = open()
  await rig.run(3_000)
  rig.ask({ t: 'scrubStart', ...STREAM })
  for (let index = 1; index <= 10; index += 1) {
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: AT + index * MINUTE })
    await rig.run(100)
  }
  expect(servedNow(rig)).toBe('low')
  rig.ask({ t: 'scrubCommit', ...STREAM, atMs: AT + 10 * MINUTE })
  await rig.run(250)
  expect(servedNow(rig)).toBe('high')
})

it('a measurement that ends while the finger is down changes nothing of the drag', async () => {
  const three = [footage('high', 8_000), footage('mid', 4_000), footage('low', 1_000)]
  // The drag begins at each of these moments: one of them finds the measurement of the way up.
  for (let startAt = 45_800; startAt <= 46_500; startAt += 100) {
    const path = { ...FAST }
    const rig = open({ path }, three)
    await rig.run(10_000)
    path.bitsPerSecond = 1_000_000
    await rig.run(25_000)
    path.bitsPerSecond = FAST.bitsPerSecond
    await rig.run(startAt - 35_000)
    rig.ask({ t: 'scrubStart', ...STREAM })
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: AT + MINUTE })
    await rig.run(4_000)
    const runs = rig.runs().length
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: AT + 2 * MINUTE })
    await rig.run(500)
    expect({ startAt, refused: rig.said('refused') }).toEqual({ startAt, refused: [] })
    expect({ startAt, served: servedNow(rig) }).toEqual({ startAt, served: 'low' })
    expect(rig.runs()).toHaveLength(runs + 1)
  }
})

it('a quality of a codec nobody asked the device about waits for the answer, as with live pictures', async () => {
  const recorded = [footage('high', 8_000, H265), footage('low', 1_000)]
  const rig = open({}, recorded)
  await rig.run(2_000)
  expect(told(rig).slice(1)).toEqual([['low', 'low', 'codec-unasked']])
  expect(rig.said('refused')).toEqual([])
  const codec = rig.said('profile').at(-1)?.auto?.codec ?? ''
  rig.ask({ t: 'accept', ...STREAM, yes: [codec], no: [] })
  await rig.run(1_500)
  expect(told(rig).at(-1)).toEqual(['high', 'high', 'link-proven'])
})

it('a quality that cannot be read is left out, and nothing is refused', async () => {
  const rig = new RecordedRig(FOOTAGE, { path: FAST })
  rig.recorder.failsAt = (profile) => profile === 'high'
  rig.openAt(AT, { profile: 'auto' })
  await rig.run(20_000)
  expect(told(rig)).toEqual([['low', 'low', 'start']])
  expect(rig.said('refused')).toEqual([])
  expect(rig.runs()).toHaveLength(1)
})

it('is chosen and left while it plays: the picture there is goes on', async () => {
  const rig = new RecordedRig(FOOTAGE, { path: FAST })
  rig.openAt(AT, { profile: 'low' })
  await rig.run(1_000)
  rig.ask({ t: 'setProfile', ...STREAM, profile: 'auto' })
  await rig.run(1_500)
  rig.ask({ t: 'setProfile', ...STREAM, profile: 'high' })
  await rig.run(200)
  expect(told(rig)).toEqual([
    ['low', undefined, undefined],
    ['low', 'low', 'start'],
    ['high', 'high', 'link-proven'],
    ['high', undefined, undefined],
  ])
  expect(rig.runs()).toHaveLength(2)
})

it('leaves room for the other streams of the connection', async () => {
  // Two times `high` with its margin is 5.7 Mbit/s.
  const rig = open({ path: { bitsPerSecond: 4_500_000, roundTripMs: 40 } })
  await rig.run(3_000)
  expect(servedNow(rig)).toBe('high')
  rig.openAt(AT, { profile: 'auto' }, 2)
  await rig.run(6_000)
  expect(rig.said('profile').filter(({ stream }) => stream === 2)).toEqual([])
})

it('says at the end what it did', async () => {
  const rig = open()
  await rig.run(3_000)
  rig.ask({ t: 'close', ...STREAM })
  await rig.run(100)
  expect(rig.lines('media stream ended')).toMatchObject([
    { meta: { recorded: { auto: { step: 'high', ups: 1, downs: 0 } } } },
  ])
})

it('a seek while the link is still measured takes over the answer', async () => {
  const rig = open()
  await rig.run(150)
  rig.ask({ t: 'seek', ...STREAM, atMs: AT + 20 * MINUTE })
  await rig.run(800)
  expect(servedNow(rig)).toBe('high')
  expect(rig.shown().at(-1)).toBeGreaterThan(AT + 20 * MINUTE)
})

it('a pause says nothing about the link', async () => {
  const rig = open()
  await rig.run(10_000)
  rig.ask({ t: 'pause', ...STREAM })
  await rig.run(60_000)
  rig.ask({ t: 'resume', ...STREAM })
  await rig.run(20_000)
  expect(told(rig)).toHaveLength(2)
})

it('a view the size of a tile stays on the smallest quality', async () => {
  const rig = new RecordedRig(FOOTAGE, { path: FAST })
  rig.openAt(AT, { profile: 'auto', view: { width: 200, height: 112 } })
  await rig.run(20_000)
  expect(told(rig)).toEqual([['low', 'low', 'start']])
})

it.each([
  ['low', 1_000_000, 20_000_000, 'high'],
  ['high', 20_000_000, 1_000_000, 'low'],
] as const)('chosen while %s plays, it follows a link that goes from %d to %d bit/s', async (profile, before, after, expected) => {
  const path = { bitsPerSecond: before, roundTripMs: 40 }
  const rig = new RecordedRig(FOOTAGE, { path })
  rig.openAt(AT, { profile })
  await rig.run(8_000)
  expect(rig.said('profile').at(-1)?.served ?? 'low').toBe(profile)
  rig.ask({ t: 'setProfile', ...STREAM, profile: 'auto' })
  await rig.run(3_000)
  expect(servedNow(rig)).toBe(profile)
  path.bitsPerSecond = after
  await rig.run(60_000)
  expect(servedNow(rig)).toBe(expected)
})

describe('a quality that is left out', () => {
  const leftOut = (rig: RecordedRig): readonly unknown[] =>
    rig
      .lines('media stream: automatic quality of a recording leaves a quality out')
      .map(({ deviceId, meta }) => [deviceId, meta.quality, meta.reason])

  it('says why, once for as long as nothing changes', async () => {
    const rig = open()
    rig.recorder.failsAt = (profile) => profile === 'high'
    await rig.run(1_000)
    const said = [
      [CAMERA, 'high', 'unreadable'],
      [CAMERA, 'mid', 'not-recorded'],
    ]
    expect(leftOut(rig)).toEqual(said)
    rig.ask({ t: 'seek', ...STREAM, atMs: AT + 20 * MINUTE })
    await rig.run(1_000)
    expect(leftOut(rig)).toEqual(said)
  })

  it('names a codec, and a link without room', async () => {
    const codec = open({}, [footage('high', 8_000, H265), footage('low', 1_000)])
    await codec.run(1_000)
    expect(leftOut(codec)[0]).toEqual([CAMERA, 'high', 'codec-unasked'])
    const short = open({ path: SHORT })
    await short.run(60_000)
    expect(leftOut(short).filter((line) => String(line).includes('high'))).toEqual([
      [CAMERA, 'high', 'no-room'],
    ])
  })

  it('names a disk that is slow', async () => {
    const rig = new RecordedRig(FOOTAGE, { path: FAST })
    rig.recorder.readMs = 700
    rig.openAt(AT, { profile: 'low' })
    await rig.run(12_000)
    rig.ask({ t: 'setProfile', ...STREAM, profile: 'auto' })
    await rig.run(100)
    expect(leftOut(rig)).toEqual([
      [CAMERA, 'high', 'slow-disk'],
      [CAMERA, 'mid', 'slow-disk'],
    ])
  })
})

describe('a drag where the small quality has a hole (planning#1368)', () => {
  const HOLED = [
    footage('high', 8_000),
    footage('low', 1_000, { to: T0 + 900_000 }),
    footage('low', 1_000, { from: T0 + 1_800_000 }),
  ]
  const HOLE = T0 + 1_200_000

  async function dragIntoTheHole(path: typeof FAST) {
    const rig = open({ path }, HOLED)
    await rig.run(5_000)
    rig.ask({ t: 'scrubStart', ...STREAM, dragId: 'd1' })
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: AT + 2_000 })
    await rig.run(1_000)
    const readBefore = rig.recorder.reads.length
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: HOLE })
    await rig.run(2_000)
    return { rig, read: rig.recorder.reads.slice(readBefore).map(({ profile }) => profile) }
  }

  it('holds the last picture on a link that has proved no room for more', async () => {
    const { rig, read } = await dragIntoTheHole(SHORT)

    expect(read).not.toContain('high')
    expect(rig.said('gap')).toHaveLength(1)
  })

  it('goes on in the better one on a link that has', async () => {
    const { read } = await dragIntoTheHole(FAST)

    expect(read).toContain('high')
  })
})

describe('the quality on screen when a drag begins is allowed for all of it (planning#1368)', () => {
  const HIGH_ONLY = [footage('high', 8_000)]
  const HOLED = [
    footage('high', 8_000),
    footage('low', 1_000, { to: T0 + 900_000 }),
    footage('low', 1_000, { from: T0 + 1_800_000 }),
  ]
  const HOLE = T0 + 1_200_000
  const TILE = { width: 200, height: 112 }

  /** The moments the finger is at, and what was read and shown from then on. */
  async function drag(rig: RecordedRig, moments: readonly number[], stream = 1) {
    const readBefore = rig.recorder.reads.length
    rig.ask({ t: 'scrubStart', stream, dragId: 'd1' })
    for (const atMs of moments) {
      rig.ask({ t: 'scrubTo', stream, atMs })
      await rig.run(1_000)
    }
    return rig.recorder.reads.slice(readBefore).map(({ profile }) => profile)
  }

  it('a camera that records only high, never measured, drags with pictures all the way', async () => {
    const rig = open({}, HIGH_ONLY)
    await rig.run(3_000)
    const moments = [AT + 5 * MINUTE, AT + 10 * MINUTE, AT + 15 * MINUTE]

    await drag(rig, moments)

    expect(rig.said('gap')).toEqual([])
    for (const atMs of moments) {
      expect(rig.shown().some((shown) => Math.abs((shown ?? 0) - atMs) < 5_000)).toBe(true)
    }
  })

  it('shown in high at the start, and never measured, a hole in low has pictures', async () => {
    const rig = new RecordedRig(HOLED, { path: SHORT })
    rig.openAt(AT, { profile: 'high' })
    await rig.run(8_000)
    rig.ask({ t: 'setProfile', ...STREAM, profile: 'auto' })
    await rig.run(1_000)

    const read = await drag(rig, [HOLE])

    expect(read).toContain('high')
    expect(rig.said('gap')).toEqual([])
  })

  it.each([
    ['good', FAST, true],
    ['poor', SHORT, false],
  ] as const)('a heavier one, 30 s after a %s measurement, is judged by it', async (_name, path, isShown) => {
    // A tile view stays on `low` and measures nothing; another stream of the connection does.
    const rig = new RecordedRig(HOLED, { path })
    rig.openAt(AT, { profile: 'auto', view: TILE })
    await rig.run(2_000)
    rig.openAt(AT, { profile: 'auto' }, 2)
    await rig.run(3_000)
    rig.ask({ t: 'pause', stream: 2 })
    await rig.run(30_000)

    const read = await drag(rig, [HOLE])

    expect(read.includes('high')).toBe(isShown)
    expect(rig.said('gap')).toHaveLength(isShown ? 0 : 1)
  })
})
