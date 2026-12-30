/**
 * Streams on "Automatic" that share one link (planning#1368): each sees what the others are going to
 * need, and what was proved is counted anew at every position.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FakeSteps } from '../../media-session/__tests__/fixtures/auto-rig.js'
import { OPENED, openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { CAMERA, fakeAllTime, RecordedRig } from './fixtures/recorded-rig.js'
import { type Footage, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000
const AUTO = { profile: 'auto' } as const
const footage = (profile: string, pictureBytes: number): Footage => ({
  ...{ profile, pictureBytes, from: T0, to: T0 + 3_600_000 },
})
/** About 1.9 Mbit/s and 0.24 Mbit/s. */
const FOOTAGE = [footage('high', 8_000), footage('low', 1_000)]

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

const on = (bitsPerSecond: number): RecordedRig =>
  new RecordedRig(FOOTAGE, { path: { bitsPerSecond, roundTripMs: 40 } })

const servedOn = (rig: RecordedRig, stream: number): string => {
  const said = rig.said('profile').filter((one) => one.stream === stream)
  return said.at(-1)?.served ?? 'low'
}
const servedOnAll = (rig: RecordedRig, streams: number): readonly string[] =>
  Array.from({ length: streams }, (_, at) => servedOn(rig, at + 1)).sort()
const fellBehind = (rig: RecordedRig): number =>
  rig.said('profile').filter(({ auto }) => auto?.why === 'link-behind').length

it.each([
  [6_000_000, 4, ['high', 'high', 'low', 'low']],
  [4_500_000, 2, ['high', 'low']],
])('on %d bit/s %d recordings that open together share it', async (speed, streams, expected) => {
  const rig = on(speed)
  for (let stream = 1; stream <= streams; stream += 1) rig.openAt(AT, AUTO, stream)
  await rig.run(5_000)
  expect(servedOnAll(rig, streams)).toEqual(expected)
  await rig.run(60_000)
  expect(servedOnAll(rig, streams)).toEqual(expected)
  expect(fellBehind(rig)).toBe(0)
})

it('all of them seek together, long after the link was measured: they share it again', async () => {
  const rig = on(6_000_000)
  for (const stream of [1, 2, 3, 4]) rig.openAt(AT, AUTO, stream)
  await rig.run(40_000)
  for (const stream of [1, 2, 3, 4]) rig.ask({ t: 'seek', stream, atMs: AT + 20 * MINUTE })
  await rig.run(20_000)
  expect(servedOnAll(rig, 4)).toEqual(['high', 'high', 'low', 'low'])
  expect(fellBehind(rig)).toBe(0)
})

it('a live stream sees what a recording is going to need', async () => {
  const live = new FakeSteps(() => rig.clock)
  const rig: RecordedRig = new RecordedRig(FOOTAGE, {
    // `mid` of the live camera has room beside `low` of the recording, and not beside its `high`.
    path: { bitsPerSecond: 4_300_000, roundTripMs: 40 },
    opener: {
      open: () => {
        const { pictures } = live.picturesOf('low')
        const opened = { ...OPENED, profiles: [...live.tiers] }
        return Promise.resolve({ ok: true, opened, ...pictures, auto: live })
      },
    },
  })
  rig.openAt(AT, AUTO)
  await rig.run(60)
  rig.ask({ ...openLive(2, CAMERA + 1), ...AUTO })
  // The recording is on its way to `high` while the live stream measures the link.
  rig.recorder.locateMs = () => 1_500
  await rig.run(30_000)
  expect(servedOn(rig, 1)).toBe('high')
  expect(servedOn(rig, 2)).toBe('low')
})

it('at a seek the other streams are subtracted again', async () => {
  const rig = on(4_500_000)
  rig.openAt(AT, AUTO)
  await rig.run(2_000)
  expect(servedOn(rig, 1)).toBe('high')
  rig.ask({ t: 'pause', stream: 1 })
  rig.openAt(AT, AUTO, 2)
  await rig.run(3_000)
  expect(servedOn(rig, 2)).toBe('high')
  rig.ask({ t: 'seek', stream: 1, atMs: AT + 20 * MINUTE })
  rig.ask({ t: 'resume', stream: 1 })
  await rig.run(30_000)
  expect(servedOnAll(rig, 2)).toEqual(['high', 'low'])
  expect(fellBehind(rig)).toBe(0)
})

it('a proof that is old is not enough: the link is measured again', async () => {
  const path = { bitsPerSecond: 20_000_000, roundTripMs: 40 }
  const rig = new RecordedRig(FOOTAGE, { path })
  rig.openAt(AT, AUTO)
  await rig.run(3_000)
  expect(servedOn(rig, 1)).toBe('high')
  rig.ask({ t: 'pause', stream: 1 })
  await rig.run(MINUTE)
  path.bitsPerSecond = 1_000_000
  rig.ask({ t: 'seek', stream: 1, atMs: AT + 20 * MINUTE })
  rig.ask({ t: 'resume', stream: 1 })
  await rig.run(5_000)
  expect(rig.said('profile').map(({ served }) => served)).toEqual(['high', 'low'])
})

it('a stream that played fast and is back at normal speed gives the room back', async () => {
  const rig = on(26_000_000)
  rig.openAt(AT, AUTO)
  await rig.run(1_000)
  rig.ask({ t: 'setRate', stream: 1, rate: 8 })
  rig.ask({ t: 'seek', stream: 1, atMs: AT + 20 * MINUTE })
  await rig.run(5_000)
  expect(servedOn(rig, 1)).toBe('high')
  rig.ask({ t: 'setRate', stream: 1, rate: 1 })
  await rig.run(5_000)
  rig.openAt(AT, AUTO, 2)
  await rig.run(1_000)
  rig.ask({ t: 'setRate', stream: 2, rate: 4 })
  rig.ask({ t: 'seek', stream: 2, atMs: AT + 40 * MINUTE })
  await rig.run(1_000)
  // It began on the smallest quality there, and needs four times `high`.
  expect(rig.shown(2).at(-1)).toBeGreaterThanOrEqual(AT + 40 * MINUTE)
  await rig.run(30_000)
  expect(servedOnAll(rig, 2)).toEqual(['high', 'high'])
})

it('a named quality that is on its way is seen too', async () => {
  const rig = on(4_500_000)
  rig.openAt(AT, { profile: 'high' })
  await rig.run(4_000)
  expect(servedOn(rig, 1)).toBe('low')
  rig.openAt(AT, AUTO, 2)
  await rig.run(20_000)
  expect(servedOn(rig, 1)).toBe('high')
  expect(servedOn(rig, 2)).toBe('low')
})

it('a fast link was measured only until it was enough: with more streams it is measured on', async () => {
  const rig = on(70_000_000)
  rig.openAt(AT, AUTO)
  for (const stream of [2, 3, 4]) rig.openAt(AT, { profile: 'high' }, stream)
  await rig.run(6_000)
  for (const stream of [2, 3, 4]) rig.ask({ t: 'setRate', stream, rate: 8 })
  await rig.run(2_000)
  expect(servedOnAll(rig, 4)).toEqual(['high', 'high', 'high', 'high'])
  rig.ask({ t: 'seek', stream: 1, atMs: AT + 20 * MINUTE })
  await rig.run(800)
  expect(rig.shown(1).at(-1)).toBeGreaterThanOrEqual(AT + 20 * MINUTE)
  expect(servedOn(rig, 1)).toBe('high')
})
