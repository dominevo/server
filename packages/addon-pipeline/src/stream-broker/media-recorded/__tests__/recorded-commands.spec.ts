/**
 * What the commands of the timeline do on a stream of the media protocol (planning#1368, D1316): which
 * are answered, which are overtaken, what is refused, and what they may cost.
 */
import type { MediaReachKind } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  h264Set,
  H265_SET,
  stringOf,
  h264,
} from '../../media-socket/__tests__/fixtures/fake-sources.js'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { MemoryWindows } from '../index.js'
import { CAMERA, fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { STEP_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

async function playing(...args: ConstructorParameters<typeof RecordedRig>): Promise<RecordedRig> {
  const rig = new RecordedRig(...args)
  rig.openAt(AT)
  await rig.run(300)
  expect(rig.said('opened')).toHaveLength(1)
  return rig
}

const PPS = Buffer.from([0x68, 0xce, 0x3c, 0x80])
const HIGH_PROFILE = { sets: [h264Set('640028'), PPS] }
const H265 = { codec: 'h265', sets: [H265_SET, Buffer.from([0x44, 0x01, 0xc1])] } as const
const span = { from: T0, to: T0 + 3_600_000 }

describe('positions', () => {
  it('a seek that is overtaken gets no answer; the last one is shown', async () => {
    const rig = await playing()
    // The first lookup takes longer than the second.
    rig.recorder.locateMs = (epochMs) => (epochMs === AT + MINUTE ? 200 : 0)
    const before = rig.page.texts.length
    rig.ask({ t: 'seek', stream: 1, atMs: AT + MINUTE })
    await rig.run(20)
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 2 * MINUTE })
    await rig.run(600)
    const said = rig.page.texts.slice(before)
    expect(said.filter(({ t }) => t === 'refused' || t === 'gap' || t === 'ended')).toEqual([])
    expect(rig.runs().map(({ atMs }) => atMs)).toEqual([AT, AT + 2 * MINUTE])
  })

  it('a position of the finger that is overtaken gets no answer, even one that nothing covers', async () => {
    const rig = await playing()
    rig.ask({ t: 'scrubStart', stream: 1 })
    const before = rig.page.texts.length
    for (const atMs of [T0 - 3_000 * MINUTE, AT + 3 * MINUTE])
      rig.ask({ t: 'scrubTo', stream: 1, atMs })
    await rig.run(300)
    // The first one was looked at, and may be said to have nothing. No other word is an answer.
    const words = new Set(rig.page.texts.slice(before).map(({ t }) => t))
    expect([...words].filter((word) => !['run', 'gap', 'profile', 'state'].includes(word))).toEqual(
      [],
    )
    expect(rig.shown().at(-1)).toBe(AT + 3 * MINUTE)
  })

  it('a refused command is answered, and the stream goes on', async () => {
    const rig = await playing()
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + MINUTE })
    rig.ask({ t: 'setRate', stream: 1, rate: -1 })
    await rig.run(300)
    expect(rig.said('refused')).toMatchObject([
      { command: 'scrubTo', reason: 'bad-request', fallback: false },
      { command: 'setRate', reason: 'command-unsupported' },
    ])
    const { length } = rig.shown()
    await rig.run(400)
    expect(rig.shown().length).toBeGreaterThan(length + 5)
    expect(rig.lines('media stream: a recording is refused')).toMatchObject([
      { deviceId: CAMERA, meta: { command: 'scrubTo' } },
      { deviceId: CAMERA, meta: { command: 'setRate' } },
    ])
  })

  it('at most two positions are on their way without a word that they arrived', async () => {
    const slow = new RecordedRig(HOUR, { path: { bitsPerSecond: 100_000_000, roundTripMs: 2_000 } })
    slow.openAt(AT)
    await slow.run(4_000)
    slow.ask({ t: 'scrubStart', stream: 1 })
    await slow.run(1_000)
    const before = slow.runs().length
    for (let index = 1; index <= 60; index += 1) {
      slow.ask({ t: 'scrubTo', stream: 1, atMs: AT + index * 10_000 })
      await slow.run(16)
    }
    // The first word that one arrived is a whole round trip away: until then there are two.
    await slow.run(1_980)
    const stills = slow.page.units(1).filter(({ header }) => header.flags.still)
    expect(slow.runs().length - before).toBe(2)
    expect(stills).toHaveLength(2)
  })

  it('warm reads the place and shows nothing; the seek after it reads nothing first', async () => {
    const rig = await playing()
    const runs = rig.runs().length
    rig.ask({ t: 'warm', stream: 1, atMs: AT + 5 * MINUTE })
    await rig.run(100)
    const warmed = rig.recorder.reads.filter(({ startMs }) => startMs === AT + 5 * MINUTE)
    expect(warmed).toMatchObject([{ profile: 'low' }])
    expect(rig.runs()).toHaveLength(runs)
    rig.recorder.readMs = 1_000
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 5 * MINUTE })
    await rig.run(100)
    expect(rig.runs().at(-1)?.atMs).toBe(AT + 5 * MINUTE)
  })
})

describe('the speed', () => {
  it.each([2, 4, 0.5])('at %sx a new run says it, and the moments follow it', async (rate) => {
    const rig = await playing()
    rig.ask({ t: 'setRate', stream: 1, rate })
    await rig.run(1_500)
    const run = rig.runs().at(-1)
    expect(run).toMatchObject({ source: 'recorded', rate })
    const units = rig.page.units(1).filter(({ header }) => header.run === run?.run)
    const moments = units.map((unit) => rig.momentOf(unit) ?? 0)
    const steps = moments.slice(1).map((moment, index) => moment - (moments[index] ?? 0))
    expect(new Set(steps)).toEqual(new Set([STEP_MS]))
    // As many pictures of the recording as the speed says, give or take what was read ahead.
    const played = (moments.at(-1) ?? 0) - (moments.at(0) ?? 0)
    expect(played).toBeGreaterThan(1_000 * rate)
  })

  it('stands still on pause, steps by one picture, and goes on', async () => {
    const rig = await playing()
    rig.ask({ t: 'pause', stream: 1 })
    await rig.run(100)
    const stood = rig.shown().length
    await rig.run(500)
    expect(rig.shown()).toHaveLength(stood)
    const from = rig.shown().at(-1) ?? 0
    rig.ask({ t: 'step', stream: 1, dir: 1 })
    await rig.run(100)
    expect(rig.shown().at(-1)).toBe(from + STEP_MS)
    rig.ask({ t: 'step', stream: 1, dir: -1 })
    await rig.run(100)
    expect(rig.shown().at(-1)).toBe(from)
    expect(rig.page.units(1).at(-1)?.header.flags.still).toBe(true)
    rig.ask({ t: 'resume', stream: 1 })
    await rig.run(500)
    expect(rig.shown().at(-1)).toBeGreaterThan(from + 5 * STEP_MS)
  })

  it('has nothing to pause on live pictures: refused by name', async () => {
    const rig = new RecordedRig()
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    rig.ask({ t: 'pause', stream: 1 })
    rig.ask({ t: 'setRate', stream: 1, rate: 2 })
    await rig.run(50)
    expect(rig.said('refused')).toMatchObject([
      { command: 'pause', reason: 'command-unsupported' },
      { command: 'setRate', reason: 'command-unsupported' },
    ])
  })
})

describe('where nothing was recorded', () => {
  const HOLE = ['high', 'low'].flatMap((profile) => [
    { profile, from: T0, to: AT + MINUTE },
    { profile, from: AT + 20 * MINUTE, to: AT + 30 * MINUTE },
  ])

  it('lands on the nearest footage within two minutes', async () => {
    const rig = await playing(HOLE)
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 19 * MINUTE })
    await rig.run(400)
    expect(rig.runs().at(-1)?.atMs).toBe(AT + 20 * MINUTE)
    expect(rig.said('gap')).toEqual([])
  })

  it('says a gap and where it goes on, and the stream takes the next position', async () => {
    const rig = await playing(HOLE)
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 10 * MINUTE })
    await rig.run(400)
    expect(rig.said('gap')).toEqual([
      { t: 'gap', stream: 1, atMs: AT + 10 * MINUTE, nextAtMs: AT + 20 * MINUTE },
    ])
    expect(rig.lines('media stream: nothing was recorded there')).toMatchObject([
      { deviceId: CAMERA, meta: { command: 'seek', nextAtMs: AT + 20 * MINUTE } },
    ])
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 21 * MINUTE })
    await rig.run(400)
    expect(rig.shown().at(-1)).toBeGreaterThanOrEqual(AT + 21 * MINUTE)
  })

  it('a stream that starts in one opens, and says it', async () => {
    const rig = new RecordedRig(HOLE)
    rig.openAt(AT + 10 * MINUTE)
    await rig.run(400)
    expect(rig.said('opened')).toMatchObject([{ recorded: true, profiles: ['high', 'low'] }])
    expect(rig.said('gap')).toMatchObject([{ nextAtMs: AT + 20 * MINUTE }])
  })

  it('says the end of what there is, and goes on from another position', async () => {
    const rig = await playing(
      ['high', 'low'].map((profile) => ({ profile, from: T0, to: AT + 8_000 })),
    )
    await rig.run(10_000)
    expect(rig.said('ended')).toEqual([
      { t: 'ended', stream: 1, reason: 'recording-end', fallback: false },
    ])
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(400)
    expect(rig.runs().at(-1)?.atMs).toBe(AT)
  })
})

describe('a recording the device cannot play', () => {
  const NOT_THAT = { ...openLive(1, CAMERA).accept, no: [stringOf(h264('640028'))] }
  const ODD_LOW = { profile: 'low', ...span, ...HIGH_PROFILE }

  it('shows another quality that it can, and nothing of the one it cannot', async () => {
    const rig = new RecordedRig([ODD_LOW, { profile: 'mid', ...span }])
    rig.openAt(AT, { accept: NOT_THAT })
    await rig.run(400)
    expect(rig.said('refused')).toEqual([])
    expect(rig.said('opened')).toMatchObject([{ served: 'mid', codecPath: 'lower-stream' }])
    expect(rig.shown()[0]).toBe(AT)
  })

  it('does so during a drag as well', async () => {
    const until = AT + 30 * MINUTE
    const rig = await playing([
      { profile: 'low', from: T0, to: until },
      { ...ODD_LOW, from: until },
      { profile: 'mid', ...span },
    ])
    rig.ask({ t: 'accept', stream: 1, yes: [], no: NOT_THAT.no })
    rig.ask({ t: 'scrubStart', stream: 1 })
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + 40 * MINUTE })
    await rig.run(400)
    expect(rig.said('refused')).toEqual([])
    expect(rig.shown().at(-1)).toBe(AT + 40 * MINUTE)
    expect(rig.said('profile').at(-1)).toMatchObject({ served: 'mid' })
  })

  it('a drag over nothing else is refused once per position, and the release elsewhere plays', async () => {
    const until = AT + 30 * MINUTE
    const rig = await playing([
      { profile: 'low', from: T0, to: until },
      { ...ODD_LOW, from: until },
    ])
    rig.ask({ t: 'accept', stream: 1, yes: [], no: NOT_THAT.no })
    rig.ask({ t: 'scrubStart', stream: 1 })
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + 40 * MINUTE })
    await rig.run(400)
    expect(rig.said('refused')).toMatchObject([{ reason: 'codec-unsupported' }])
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + 41 * MINUTE })
    await rig.run(100)
    expect(rig.said('refused')).toHaveLength(2)
    rig.ask({ t: 'scrubCommit', stream: 1, atMs: AT })
    await rig.run(400)
    expect(rig.shown().at(-1)).toBeGreaterThan(AT)
    expect(rig.shown().at(-1)).toBeLessThan(AT + MINUTE)
  })

  it('asks about a better quality once, and goes to it when the page says yes', async () => {
    const rig = new RecordedRig([
      { profile: 'low', ...span },
      { profile: 'high', ...span, ...HIGH_PROFILE },
    ])
    rig.openAt(AT, { profile: 'high' })
    await rig.run(6_000)
    expect(rig.said('refused')).toMatchObject([
      { command: 'setProfile', reason: 'codec-unasked', codec: stringOf(h264('640028')) },
    ])
    expect(rig.said('profile')).toEqual([])
    rig.ask({ t: 'accept', stream: 1, yes: [stringOf(h264('640028'))], no: [] })
    await rig.run(1_000)
    expect(rig.said('profile')).toMatchObject([{ served: 'high' }])
    expect(rig.said('refused')).toHaveLength(1)
  })

  it.each([
    [
      'said no to',
      { yes: [], no: ['hvc1.1.6.L120.90', stringOf({ codec: 'h265', set: H265_SET })] },
      'codec-unsupported',
    ],
    ['was not asked about', { yes: [], no: [] }, 'codec-unasked'],
  ])('one it %s: refused by name, and not a byte is sent', async (_what, accept, reason) => {
    const rig = new RecordedRig(['high', 'low'].map((profile) => ({ profile, ...span, ...H265 })))
    rig.openAt(AT, { accept })
    await rig.run(400)
    expect(rig.said('refused')).toMatchObject([{ command: 'open', reason, fallback: false }])
    expect(rig.said('refused')[0]?.codec).toMatch(/^hvc1/)
    expect(rig.page.media).toEqual([])
    expect(rig.lines('media stream refused')).toEqual([])
    expect(rig.lines('media stream: a recording is refused')).toMatchObject([
      { deviceId: CAMERA, meta: { command: 'open', reason } },
    ])
  })
})

describe('a moment that only has to be asked about', () => {
  it('says codec-unasked and names that codec, though the wanted quality was refused', async () => {
    const rig = new RecordedRig([
      { profile: 'high', ...span, ...H265 },
      { profile: 'low', ...span, ...HIGH_PROFILE },
    ])
    const no = ['hvc1.1.6.L120.90', stringOf({ codec: 'h265', set: H265_SET })]
    rig.openAt(AT, { profile: 'high', accept: { ...openLive(1, CAMERA).accept, no } })
    await rig.run(600)

    expect(rig.said('refused')).toMatchObject([
      { command: 'open', reason: 'codec-unasked', codec: stringOf(h264('640028')) },
    ])
    expect(rig.page.media).toEqual([])
  })
})

describe('the right to the camera', () => {
  const judged = (): {
    lost: Set<MediaReachKind>
    asked: MediaReachKind[]
    gate: NonNullable<ConstructorParameters<typeof RecordedRig>[1]>['gate']
  } => {
    const lost = new Set<MediaReachKind>()
    const asked: MediaReachKind[] = []
    const gate = {
      enter: () => ({ ok: true, leave: () => {} }) as const,
      mayPlay: (_camera: number, kind: MediaReachKind) => {
        asked.push(kind)
        return !lost.has(kind)
      },
    }
    return { lost, asked, gate }
  }

  it('is asked for every command that carries a position', async () => {
    const { asked, gate } = judged()
    const rig = await playing(HOUR, { ...(gate === undefined ? {} : { gate }) })
    asked.length = 0
    rig.ask({ t: 'warm', stream: 1, atMs: AT })
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    rig.ask({ t: 'scrubStart', stream: 1 })
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT })
    rig.ask({ t: 'scrubCommit', stream: 1, atMs: AT })
    await rig.run(20)
    expect(asked).toEqual(Array.from({ length: 5 }, () => 'recordings'))
  })

  it('withdrawn while a recording is shown: refused, and the stream ends', async () => {
    const { lost, gate } = judged()
    const rig = await playing(HOUR, { ...(gate === undefined ? {} : { gate }) })
    lost.add('recordings')
    rig.ask({ t: 'seek', stream: 1, atMs: AT + MINUTE })
    await rig.run(50)
    expect(rig.said('refused')).toMatchObject([{ command: 'seek', reason: 'not-found' }])
    expect(rig.said('ended')).toMatchObject([{ stream: 1, reason: 'closed' }])
    const { length } = rig.page.media
    await rig.run(500)
    expect(rig.page.media).toHaveLength(length)
  })

  it('live pictures go on when only the recordings are not allowed', async () => {
    const { lost, gate } = judged()
    lost.add('recordings')
    const rig = new RecordedRig(HOUR, { ...(gate === undefined ? {} : { gate }) })
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    await rig.open(1, CAMERA, camera)
    expect(rig.said('opened')).toMatchObject([{ recorded: false }])
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(200)
    expect(rig.said('refused')).toMatchObject([{ command: 'seek', reason: 'not-found' }])
    expect(camera.closed).toBe(false)
    expect(rig.recorder.located).toEqual([])
  })
})

describe('what a viewer costs', () => {
  it('reads one thing at a time, over all its streams', async () => {
    const rig = new RecordedRig()
    rig.recorder.readMs = 40
    for (const stream of [1, 2, 3]) rig.openAt(AT + stream * MINUTE, {}, stream)
    await rig.run(1_000)
    expect(rig.said('opened')).toHaveLength(3)
    expect(rig.recorder.mostAtWork).toBe(1)
  })

  it('has one full window, four on a hub, and gives them back', async () => {
    const windows = new MemoryWindows()
    const rigs: RecordedRig[] = []
    for (let index = 0; index < 5; index += 1) {
      const rig = new RecordedRig(HOUR, { windows })
      rigs.push(rig)
      rig.openAt(AT)
      rig.openAt(AT, {}, 2)
      await rig.run(100)
      expect(windows.taken).toBe(Math.min(index + 1, 4))
    }
    for (const rig of rigs) rig.session.close('hub-stopping', 'done')
    expect(windows.taken).toBe(0)
  })

  it('reads nothing ahead while the disk is slow', async () => {
    const rig = await playing()
    rig.recorder.readMs = 900
    for (let index = 1; index <= 5; index += 1) {
      rig.ask({ t: 'seek', stream: 1, atMs: AT + index * 5 * MINUTE })
      await rig.run(1_500)
    }
    rig.ask({ t: 'pause', stream: 1 })
    await rig.run(2_000)
    const { length } = rig.recorder.reads
    rig.ask({ t: 'warm', stream: 1, atMs: AT + 40 * MINUTE })
    await rig.run(3_000)
    expect(rig.recorder.reads).toHaveLength(length)
  })

  it.each([
    ['a read', false],
    ['a drag', true],
  ])('closed in the middle of %s: nothing more is read, sent or held', async (_what, drags) => {
    const rig = await playing()
    rig.recorder.readMs = 300
    if (drags) rig.ask({ t: 'scrubStart', stream: 1 })
    rig.ask({ t: drags ? 'scrubTo' : 'seek', stream: 1, atMs: AT + 5 * MINUTE })
    await rig.run(50)
    expect(rig.recorder.atWork).toBe(1)
    rig.ask({ t: 'close', stream: 1 })
    await rig.run(10)
    const { length } = rig.page.media
    expect(rig.windows.taken).toBe(0)
    await rig.run(400)
    const reads = rig.recorder.reads.length
    await rig.run(2_000)
    expect(rig.page.media).toHaveLength(length)
    expect(rig.recorder.reads).toHaveLength(reads)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('goes to the better quality after a while, and not when it is asked for the small one', async () => {
    const rig = new RecordedRig()
    rig.openAt(AT, { profile: 'high' })
    await rig.run(4_000)
    expect(rig.said('opened')).toMatchObject([{ served: 'low' }])
    expect(rig.said('profile')).toEqual([])
    await rig.run(3_000)
    expect(rig.said('profile')).toMatchObject([{ served: 'high' }])
    const small = await playing()
    await small.run(7_000)
    expect(small.recorder.reads.filter(({ profile }) => profile === 'high')).toEqual([])
  })
})
