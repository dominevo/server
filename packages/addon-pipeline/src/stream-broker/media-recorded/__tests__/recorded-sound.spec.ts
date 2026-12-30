/**
 * The sound of a stream that goes between live pictures and recordings (planning#1368): it belongs to
 * the stream, it is always that of the picture that is shown, and a recording has it at normal speed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type FakeEncoder,
  type FakeEncoders,
  fakeEncoders,
} from '../../camera-sound/__tests__/fixtures/fake-encoder.js'
import type { ReceivedMedia } from '../../media-session/__tests__/fixtures/page-model.js'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { SyntheticSound } from '../../media-session/__tests__/fixtures/synthetic-sound.js'
import { CAMERA, fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { type Footage, RECORDED_FRAME_MS, SEGMENT_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})
vi.mock('../../recorded/segment-sound.js', async () => {
  const { packetsOfModel, soundOfModel } = await import('./fixtures/recordings-model.js')
  return { readFragmentSound: packetsOfModel, soundOfFragment: soundOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000
/** The bytes of a frame say whose it is. */
const RECORDED_BYTES = 100

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

const footage = (sound: Footage['sound']): readonly Footage[] =>
  HOUR.map((one) => ({ ...one, ...(sound === undefined ? {} : { sound }) }))

const framesOf = (rig: RecordedRig): readonly ReceivedMedia[] =>
  rig.page.sound(1).filter(({ header }) => header.kind === 'audio-frame')
const saidOf = (rig: RecordedRig): readonly unknown[] =>
  rig.said('audio').map(({ on, reason }) => (on ? 'on' : reason))
const isRecorded = ({ payload }: ReceivedMedia): boolean => payload.byteLength === RECORDED_BYTES

/** Live pictures with sound, over recordings with sound. */
async function live(
  audio: boolean,
  sound: Footage['sound'] = 'aac',
): Promise<{ rig: RecordedRig; camera: SyntheticSound }> {
  const rig = new RecordedRig(footage(sound))
  const camera = new SyntheticSound(rig.clock)
  rig.sounds.set(CAMERA, camera)
  await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5), audio)
  await rig.run(1_000)
  return { rig, camera }
}

async function backToLive(rig: RecordedRig): Promise<void> {
  rig.cameras.set(CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
  rig.ask({ t: 'goLive', stream: 1 })
  await rig.run(1_000)
}

/** Every frame is of what its run shows, has a config in its run, and is later than the one before. */
function expectSoundOfThePicture(rig: RecordedRig): void {
  const frames = framesOf(rig)
  for (const frame of frames) {
    const run = rig.runs().find(({ run }) => run === frame.header.run)
    expect(run?.source).toBe(isRecorded(frame) ? 'recorded' : 'live')
  }
  const times = frames.map(({ header }) => header.timeMs)
  expect(times).toEqual([...new Set(times)].toSorted((a, b) => a - b))
  const media = rig.page.sound(1)
  for (const number of new Set(media.map(({ header }) => header.run))) {
    const first = media.find(({ header }) => header.run === number)
    expect(first?.header.kind).toBe('audio-config')
  }
}

/** The moment a recorded frame says it was heard, by the rule of the wire. */
function momentOf(rig: RecordedRig, { header }: ReceivedMedia): number {
  const run = rig.runs().find((said) => said.run === header.run)
  if (run === undefined) throw new Error('no such run')
  return run.atMs + header.timeMs - run.ptsBase
}

describe('sound belongs to the stream', () => {
  it('goes from live to the recording and back with the picture, as it was asked for once', async () => {
    const { rig, camera } = await live(true)
    expect(camera.listeners.size).toBe(1)
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(2_000)
    // The encoder of the camera is free while the recording is shown.
    expect([camera.listeners.size, camera.released]).toEqual([0, 1])
    await backToLive(rig)
    expect(camera.listeners.size).toBe(1)
    expect(rig.openedWithSound).toEqual([true, true])
    expect(rig.runs().map(({ source }) => source)).toEqual(['live', 'recorded', 'live'])
    const heard = rig
      .runs()
      .map(({ run }) => framesOf(rig).filter(({ header }) => header.run === run).length)
    expect(heard.every((count) => count > 8)).toBe(true)
    expectSoundOfThePicture(rig)
    expect(new Set(saidOf(rig))).toEqual(new Set(['on']))
  })

  it('live sound goes on until the first recorded picture is there', async () => {
    const { rig, camera } = await live(true)
    rig.recorder.locateMs = () => 700
    const before = framesOf(rig).length
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(600)
    expect(framesOf(rig).length).toBeGreaterThan(before + 6)
    expect(camera.listeners.size).toBe(1)
    await rig.run(1_500)
    expect(camera.listeners.size).toBe(0)
    expectSoundOfThePicture(rig)
  })

  it('asked for in a recording it holds for live, and ended there it does too', async () => {
    const { rig, camera } = await live(false)
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(500)
    expect(framesOf(rig)).toEqual([])
    rig.ask({ t: 'setAudio', stream: 1, on: true })
    await rig.run(300)
    // At once, and not with the next segment.
    expect(framesOf(rig).length).toBeGreaterThan(2)
    await backToLive(rig)
    expect(camera.asked).toBe(1)
    expect(framesOf(rig).at(-1)).toSatisfy((frame: ReceivedMedia) => !isRecorded(frame))
    rig.ask({ t: 'seek', stream: 1, atMs: AT + MINUTE })
    await rig.run(500)
    rig.ask({ t: 'setAudio', stream: 1, on: false })
    await rig.run(100)
    const { length } = framesOf(rig)
    await rig.run(500)
    await backToLive(rig)
    expect(framesOf(rig)).toHaveLength(length)
    expect(camera.listeners.size).toBe(0)
    expect(saidOf(rig)).toEqual(['on', 'not-asked'])
    expect(rig.said('refused')).toEqual([])
    expectSoundOfThePicture(rig)
  })

  it('the opener of live pictures is asked for them with sound only while it is wanted', async () => {
    const { rig, camera } = await live(true)
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(500)
    rig.ask({ t: 'setAudio', stream: 1, on: false })
    await rig.run(100)
    const released = camera.released
    await backToLive(rig)
    expect(rig.openedWithSound).toEqual([true, false])
    expect(camera.asked).toBe(1)
    // What the opener began for it is let go at once.
    expect(camera.released).toBe(released + 1)
  })

  it('has its config again in every run of a recording', async () => {
    const { rig } = await live(true)
    for (const minute of [0, 1, 2]) {
      rig.ask({ t: 'seek', stream: 1, atMs: AT + minute * MINUTE })
      await rig.run(600)
    }
    const configs = rig.page.sound(1).filter(({ header }) => header.kind === 'audio-config')
    expect(new Set(configs.map(({ header }) => header.run)).size).toBe(4)
    expectSoundOfThePicture(rig)
  })
})

describe('the sound of a recording', () => {
  it('that is AAC is sent as it is, each frame at the moment it was recorded', async () => {
    const rig = new RecordedRig(footage('aac'))
    rig.openAt(AT, { audio: true })
    // Over the end of a segment.
    await rig.run(SEGMENT_MS + 3_000)
    expect(rig.said('opened')).toMatchObject([{ audio: true, recorded: true }])
    const frames = framesOf(rig)
    expect(frames.length).toBeGreaterThan(130)
    for (const frame of frames) {
      const number = momentOf(rig, frame) / RECORDED_FRAME_MS
      expect(Math.abs(number - Math.round(number))).toBeLessThan(0.05)
      expect(frame.payload[0]).toBe(Math.round(number) & 0xff)
    }
    expect(saidOf(rig)).toEqual(['on'])
    expect(rig.page.refusals).toEqual([])
    expect(frames.filter(({ header }) => header.flags.discontinuity)).toHaveLength(0)
  })

  it.each([
    ['another speed', { t: 'setRate', stream: 1, rate: 2 }, { t: 'setRate', stream: 1, rate: 1 }],
    ['a pause', { t: 'pause', stream: 1 }, { t: 'resume', stream: 1 }],
    ['a step', { t: 'step', stream: 1, dir: 1 }, { t: 'resume', stream: 1 }],
    ['a drag', { t: 'scrubStart', stream: 1 }, { t: 'scrubCommit', stream: 1, atMs: AT + MINUTE }],
  ] as const)('is not there during %s, and comes back after it', async (_what, begin, end) => {
    const rig = new RecordedRig(footage('aac'))
    rig.openAt(AT, { audio: true })
    await rig.run(1_000)
    rig.ask(begin)
    await rig.run(200)
    const { length } = framesOf(rig)
    if (begin.t === 'scrubStart') rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + MINUTE })
    await rig.run(1_500)
    expect(framesOf(rig)).toHaveLength(length)
    expect(saidOf(rig)).toEqual(['on', 'rate'])
    rig.ask(end)
    await rig.run(1_000)
    expect(framesOf(rig).length).toBeGreaterThan(length + 8)
    expect(saidOf(rig)).toEqual(['on', 'rate', 'on'])
    expectSoundOfThePicture(rig)
  })

  it.each([
    0, 100, 200, 300, 400, 500,
  ])('off and on again on a link that is too slow (%i ms later): it is there again', async (later) => {
    const heavy = footage('aac').map((one) => ({ ...one, pictureBytes: 8_000 }))
    const rig = new RecordedRig(heavy, { path: { bitsPerSecond: 1_000_000, roundTripMs: 40 } })
    rig.openAt(AT, { audio: true })
    await rig.run(3_000 + later)
    rig.ask({ t: 'setAudio', stream: 1, on: false })
    await rig.run(1_500)
    const { length } = framesOf(rig)
    await rig.run(500)
    expect(framesOf(rig)).toHaveLength(length)
    expect(saidOf(rig).at(-1)).toBe('not-asked')
    rig.ask({ t: 'setAudio', stream: 1, on: true })
    await rig.run(6_000)
    expect(rig.runs()).toHaveLength(1)
    expect(framesOf(rig).length).toBeGreaterThan(length + 20)
    expect(saidOf(rig).at(-1)).toBe('on')
    expectSoundOfThePicture(rig)
  })

  it.each([
    'no-track',
    'unsupported-codec',
  ] as const)('there is none (%s): said with the opening, and with the reason when it is asked for', async (reason) => {
    const rig = new RecordedRig(footage(reason))
    rig.openAt(AT)
    await rig.run(1_000)
    expect(rig.said('opened')).toMatchObject([{ audio: false }])
    expect(rig.said('audio')).toEqual([])
    rig.ask({ t: 'setAudio', stream: 1, on: true })
    await rig.run(600)
    expect(saidOf(rig)).toEqual([reason])
    expect(framesOf(rig)).toEqual([])
  })

  it('ends where the recording has none any more, and is there again after that', async () => {
    const until = AT + 8_000
    const rig = new RecordedRig([
      { profile: 'low', from: T0, to: until, sound: 'aac' },
      { profile: 'low', from: until, to: until + 8_000, sound: 'no-track' },
      { profile: 'low', from: until + 8_000, to: until + MINUTE, sound: 'aac' },
    ])
    rig.openAt(AT + 4_000, { audio: true })
    await rig.run(16_000)
    expect(saidOf(rig)).toEqual(['on', 'no-track', 'on'])
  })

  it('a live stream without sound is told what the recording has', async () => {
    const { rig } = await live(true, 'no-track')
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(1_500)
    expect(saidOf(rig)).toEqual(['on', 'no-track'])
    await backToLive(rig)
    expect(saidOf(rig)).toEqual(['on', 'no-track', 'on'])
  })
})

describe('the sound of a recording that is Opus', () => {
  const FRAME_MS = 32
  let encoders: FakeEncoders

  /** Puts out what a real one does: a frame that holds nothing, and one per 32 ms it was fed. */
  const working = (): FakeEncoders['spawn'] => {
    encoders = fakeEncoders()
    return (binary, args) => {
      const child = encoders.spawn(binary, args)
      const encoder = encoders.made.at(-1)
      if (encoder !== undefined) works(encoder)
      return child
    }
  }
  const works = (encoder: FakeEncoder): void => {
    const write = encoder.stdin.write
    let fedMs = 0
    let frames = 0
    encoder.stdin.write = (chunk) => {
      const pages = chunk.toString('latin1').split('OggS').length - 1
      fedMs += (pages > 1 ? pages - 2 : pages) * 20
      const due = Math.floor(fedMs / FRAME_MS) + 1
      if (due > frames) encoder.puts(due - frames)
      frames = Math.max(due, frames)
      return write(chunk)
    }
  }
  const heard = (rig: RecordedRig): readonly number[] =>
    framesOf(rig).map((frame) => momentOf(rig, frame))

  it('goes through one encoder, over the ends of the segments', async () => {
    const rig = new RecordedRig(footage('opus'), { spawn: working() })
    rig.openAt(AT, { audio: true })
    await rig.run(2 * SEGMENT_MS + 2_000)
    expect(rig.said('opened')).toMatchObject([{ audio: true }])
    expect(encoders.made).toHaveLength(1)
    expect(encoders.made[0]?.args.join(' ')).toContain('-f ogg -i pipe:0')
    const moments = heard(rig)
    expect(moments.length).toBeGreaterThan(500)
    expect(Math.abs((moments[0] ?? 0) - AT)).toBeLessThan(60)
    const steps = moments.slice(1).map((moment, at) => moment - (moments[at] ?? 0))
    expect(steps.every((step) => step === FRAME_MS)).toBe(true)
  })

  it('has no encoder while nobody listens, at another speed, or when it is closed', async () => {
    const rig = new RecordedRig(footage('opus'), { spawn: working() })
    rig.openAt(AT)
    await rig.run(1_000)
    expect(encoders.made).toHaveLength(0)
    rig.ask({ t: 'setAudio', stream: 1, on: true })
    await rig.run(500)
    expect(encoders.alive).toHaveLength(1)
    rig.ask({ t: 'setRate', stream: 1, rate: 4 })
    await rig.run(500)
    expect(encoders.alive).toHaveLength(0)
    rig.ask({ t: 'setRate', stream: 1, rate: 1 })
    await rig.run(500)
    expect(encoders.alive).toHaveLength(1)
    rig.ask({ t: 'setAudio', stream: 1, on: false })
    await rig.run(50)
    expect(encoders.alive).toHaveLength(0)
    rig.ask({ t: 'setAudio', stream: 1, on: true })
    await rig.run(500)
    rig.cameras.set(CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    rig.ask({ t: 'goLive', stream: 1 })
    await rig.run(50)
    expect(encoders.alive).toHaveLength(0)
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(500)
    expect(encoders.alive).toHaveLength(1)
    rig.ask({ t: 'close', stream: 1 })
    await rig.run(50)
    expect(encoders.alive).toHaveLength(0)
  })

  it('at another position: nothing of the old one is heard there', async () => {
    const rig = new RecordedRig(footage('opus'), { spawn: working() })
    rig.openAt(AT, { audio: true })
    await rig.run(1_000)
    // A little back: the encoder still holds sound of a moment after it.
    rig.ask({ t: 'seek', stream: 1, atMs: AT - 100 })
    await rig.run(1_000)
    const run = rig.runs().at(-1)?.run
    const moments = framesOf(rig)
      .filter(({ header }) => header.run === run)
      .map((frame) => momentOf(rig, frame))
    expect(moments.length).toBeGreaterThan(20)
    expect(Math.abs((moments[0] ?? 0) - (AT - 100))).toBeLessThan(80)
    expectTimesGrow(rig)
  })

  it('cannot be given without an ffmpeg: said with the opening, and when it is asked for', async () => {
    const rig = new RecordedRig(footage('opus'))
    rig.openAt(AT, { audio: true })
    await rig.run(1_000)
    expect(rig.said('opened')).toMatchObject([{ audio: false }])
    expect(saidOf(rig)).toEqual(['failed'])
  })

  const expectTimesGrow = (rig: RecordedRig): void => {
    const times = framesOf(rig).map(({ header }) => header.timeMs)
    expect(times).toEqual([...new Set(times)].toSorted((a, b) => a - b))
  }
})
