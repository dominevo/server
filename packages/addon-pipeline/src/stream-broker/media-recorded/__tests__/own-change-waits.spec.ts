/**
 * The player goes to a better quality by itself (planning#1368). That never takes the answer of a
 * command away, and never starts what is over.
 */
import type { MediaQuality } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { H265_SET } from '../../media-socket/__tests__/fixtures/fake-sources.js'
import { fakeAllTime, RecordedRig } from './fixtures/recorded-rig.js'
import { type Footage, STEP_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const END = T0 + 1_200_000
const STREAM = { stream: 1 } as const
const FAST = { bitsPerSecond: 20_000_000, roundTripMs: 40 }
const footage = (profile: string, pictureBytes: number): Footage => ({
  ...{ profile, pictureBytes, from: T0, to: END },
})
const FOOTAGE = [footage('high', 8_000), footage('low', 1_000)]

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

const slow = (): RecordedRig => {
  const rig = new RecordedRig(FOOTAGE, { path: FAST })
  rig.recorder.locateMs = () => 60
  rig.recorder.readMs = 80
  return rig
}
const every = (from: number, to: number, step: number): readonly number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, at) => from + at * step)

/** `auto` changes soon after the picture is there, a named quality 5 s after it. */
const CHANGES: readonly (readonly [MediaQuality, readonly number[]])[] = [
  ['auto', every(480, 700, 10)],
  ['high', every(5_420, 5_640, 10)],
]
const answersTo = (rig: RecordedRig, cmd: number): number =>
  [...rig.runs(), ...rig.said('refused')].filter((said) => said.cmd === cmd).length

describe.each(CHANGES)('a command around the change to a better quality, %s', (profile, times) => {
  it('a speed gets its answer at every moment', async () => {
    const unanswered: number[] = []
    for (const ms of times) {
      const rig = slow()
      rig.openAt(AT, { profile })
      await rig.run(ms)
      rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 7 })
      await rig.run(1_500)
      if (answersTo(rig, 7) !== 1) unanswered.push(ms)
      expect(rig.runs().at(-1)).toMatchObject({ rate: 2 })
      expect(rig.said('profile').at(-1)).toMatchObject({ served: 'high' })
    }
    expect(unanswered).toEqual([])
  })

  it('a resume gets its answer at every moment', async () => {
    const unanswered: number[] = []
    for (const ms of times) {
      const rig = slow()
      rig.openAt(AT, { profile })
      await rig.run(ms - 30)
      rig.ask({ t: 'pause', ...STREAM })
      await rig.run(30)
      rig.ask({ t: 'resume', ...STREAM, cmd: 7 })
      await rig.run(1_500)
      if (answersTo(rig, 7) !== 1) unanswered.push(ms)
      expect(rig.said('state').at(-1)).toMatchObject({ state: 'playing' })
      expect(rig.said('profile').at(-1)).toMatchObject({ served: 'high' })
    }
    expect(unanswered).toEqual([])
  })
})

it('a step back that reads another place gets its answer while a better quality is on its way', async () => {
  const unanswered: number[] = []
  for (const ms of every(200, 460, 10)) {
    const rig = slow()
    rig.openAt(AT + 60_000, { profile: 'auto' })
    await rig.run(1_500)
    rig.ask({ t: 'pause', ...STREAM })
    // The first picture of a segment: the one before it is in another one.
    rig.ask({ t: 'seek', ...STREAM, atMs: AT })
    await rig.run(ms)
    rig.ask({ t: 'step', ...STREAM, dir: -1, cmd: 7 })
    await rig.run(1_500)
    if (answersTo(rig, 7) !== 1) unanswered.push(ms)
    expect(rig.said('profile').at(-1)).toMatchObject({ served: 'high' })
  }
  expect(unanswered).toEqual([])
})

describe('at the end of the footage', () => {
  it('nothing is shown again, and the end is said once', async () => {
    const wrong: unknown[] = []
    for (const before of every(80, 800, 20)) {
      for (const isSlow of [false, true]) {
        const rig = isSlow ? slow() : new RecordedRig(FOOTAGE, { path: FAST })
        rig.openAt(END - before, { profile: 'auto' })
        await rig.run(4_000)
        const [first, ...again] = rig.said('ended')
        const atEnd = rig.page.texts.findIndex(({ t }) => t === 'ended')
        const later = rig.page.texts.slice(atEnd + 1).filter(({ t }) => t === 'run')
        const last = rig.shown().at(-1)
        if (first === undefined || again.length + later.length > 0 || last !== END - STEP_MS) {
          wrong.push({ before, isSlow, again: again.length, later: later.length, last })
        }
      }
    }
    expect(wrong).toEqual([])
  })

  it('an answer about codecs starts nothing after it', async () => {
    const h265 = { codec: 'h265', sets: [H265_SET, Buffer.from([0x44, 0x01, 0xc1])] } as const
    const high = { ...footage('high', 8_000), ...h265 }
    const rig = new RecordedRig([high, footage('low', 1_000)], { path: FAST })
    rig.openAt(END - 1_000, { profile: 'auto' })
    await rig.run(4_000)
    expect(rig.said('ended')).toHaveLength(1)
    const before = rig.runs().length
    const codec = rig.said('profile').at(-1)?.auto?.codec
    expect(codec).toBeDefined()
    rig.ask({ t: 'accept', ...STREAM, yes: [codec ?? ''], no: [] })
    await rig.run(2_000)
    expect(rig.runs()).toHaveLength(before)
    expect(rig.said('ended')).toHaveLength(1)
    expect(rig.said('profile').at(-1)).toMatchObject({ served: 'low' })
  })
})

it.each([
  ['auto', 100, 1_000],
  ['high', 4_000, 5_000],
] as const)('%s: nothing is recorded where a speed goes on from, and no better quality starts there', async (profile, ms, later) => {
  const rig = new RecordedRig(FOOTAGE, { path: FAST })
  rig.openAt(AT, { profile })
  await rig.run(ms)
  // The smallest quality ends here, and is what plays.
  rig.recorder.footage = [footage('high', 8_000)]
  rig.recorder.locateMs = () => 20
  rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 7 })
  await rig.run(later)
  const before = rig.runs().length
  await rig.run(10_000)
  expect(rig.said('gap')).toMatchObject([{ cmd: 7 }])
  expect(rig.runs()).toHaveLength(before)
  expect(rig.said('state').at(-1)).toMatchObject({ state: 'paused' })
})
