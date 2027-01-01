import { describe, expect, it } from 'vitest'
import { aacFramingOf, silentFrameOf } from '../../fmp4'
import {
  BEHIND_MAX_MS,
  FrameFixer,
  RESTART_FROM_MS,
  START_SETTLES_MS,
  SoundDelay,
  steerSound,
} from '../sound-steering'
import { SoundTimeline } from '../sound-timeline'

const HOUR_MS = 3_600_000

/** Low complexity, one channel. */
const MONO = { objectType: 2, channelConfiguration: 1 }

describe('where a frame of sound goes', () => {
  it.each([
    8_000, 16_000, 44_100, 48_000,
  ])('at %i Hz an hour of frames has no hole from whole milliseconds', (sampleRate) => {
    const timeline = new SoundTimeline({ ...MONO, sampleRate, samplesPerFrame: 1024 }, 5_000)
    const frames = Math.floor((HOUR_MS * sampleRate) / 1024 / 1000)
    let holes = 0
    for (let index = 0; index < frames; index += 1) {
      const timeMs = 5_000 + Math.round((index * 1024 * 1000) / sampleRate)
      if (timeline.place(timeMs) !== index * 1024) holes += 1
    }
    expect(holes).toBe(0)
    // And the moment an hour later is still where it belongs.
    expect(timeline.at(HOUR_MS)).toBeCloseTo((HOUR_MS - 5_000) / 1000, 6)
  })

  const framing = { ...MONO, sampleRate: 16_000, samplesPerFrame: 1024 }
  const begun = (): SoundTimeline => {
    const timeline = new SoundTimeline(framing, 1_000)
    timeline.place(1_000)
    timeline.place(1_064)
    return timeline
  }

  it('starts at 0 with the first one', () => {
    const timeline = new SoundTimeline(framing, 1_000)
    expect(timeline.place(1_000)).toBe(0)
    expect(timeline.at(1_030)).toBeCloseTo(0.03)
  })

  it('leaves a hole for what was lost, so that the rest stays at its picture', () => {
    const timeline = begun()
    expect(timeline.place(1_256)).toBe(4_096)
    expect(timeline.at(1_300)).toBeCloseTo(0.3)
  })

  it('takes a badly timed frame for the next one, but no more than that', () => {
    const timeline = begun()
    // It should be 1128.
    expect(timeline.place(1_064)).toBe(2_048)
    expect(timeline.place(1_290)).toBe(3_072)
    // Half a second back: it is played next, and found where it is.
    expect(timeline.place(700)).toBe(4_096)
    expect(timeline.at(710)).toBeCloseTo(0.266)
  })

  it('goes on without a hole after a frame that is left out: later sound comes earlier', () => {
    const timeline = begun()
    timeline.leaveOut()
    expect(timeline.place(1_192)).toBe(2_048)
    // What is before it stays where it is.
    expect(timeline.at(1_100)).toBeCloseTo(0.1)
    expect(timeline.at(1_200)).toBeCloseTo(0.136)
    expect(timeline.nextAt(1_100)).toBeCloseTo(0.036)
  })

  it('goes on without a hole after a frame that is repeated: later sound comes later', () => {
    const timeline = begun()
    expect(timeline.again()).toBe(2_048)
    expect(timeline.place(1_128)).toBe(3_072)
    expect(timeline.at(1_050)).toBeCloseTo(0.05)
    expect(timeline.at(1_130)).toBeCloseTo(0.194)
  })
})

describe('how long a frame is', () => {
  it.each([
    ['16 kHz', [0x14, 0x08], 16_000, 1024],
    ['48 kHz', [0x11, 0x88], 48_000, 1024],
    ['a decoder that makes up the upper half', [0x2b, 0x92, 0x08, 0], 22_050, 1024],
    ['short frames', [0x14, 0x0c], 16_000, 960],
  ])('%s', (_name, config, sampleRate, samplesPerFrame) => {
    expect(aacFramingOf(Uint8Array.from(config))).toMatchObject({ sampleRate, samplesPerFrame })
  })

  it('is not guessed from a config that is cut or names no rate', () => {
    expect(aacFramingOf(Uint8Array.of(0x14))).toBeNull()
    expect(aacFramingOf(Uint8Array.of(0x17, 0x08))).toBeNull()
  })
})

describe('keeping the sound at the picture', () => {
  type Input = Parameters<typeof steerSound>[0]
  const steer = (offMs: number, more: Partial<Input> = {}): ReturnType<typeof steerSound> =>
    steerSound({
      offMs,
      pictureRate: 1,
      sinceStartMs: 10_000,
      isCorrecting: false,
      means: 'speed',
      startIsLateMs: 0,
      ...more,
    })

  it('changes the speed for a little, until it is right, and starts again for more', () => {
    expect(steer(30)).toMatchObject({ restarts: false, rate: 1 })
    expect(steer(60).rate).toBeLessThan(1)
    expect(steer(-60).rate).toBeGreaterThan(1)
    expect(steer(30, { isCorrecting: true }).rate).toBeLessThan(1)
    expect(steer(10, { isCorrecting: true })).toMatchObject({ rate: 1, isCorrecting: false })
    expect(steer(RESTART_FROM_MS + 1).restarts).toBe(true)
    expect(steer(-RESTART_FROM_MS - 1).restarts).toBe(true)
  })

  it('starts once, and judges it before the next one', () => {
    expect(steer(-400, { sinceStartMs: START_SETTLES_MS - 1 }).restarts).toBe(false)
  })

  it('does not start again when that would be as late', () => {
    expect(steer(-300, { startIsLateMs: 250 })).toMatchObject({ restarts: false, rate: 1.06 })
    expect(steer(-400, { startIsLateMs: 250 }).restarts).toBe(true)
    expect(steer(300, { startIsLateMs: 250 }).restarts).toBe(true)
  })

  it('goes with a picture that catches up', () => {
    expect(steer(0, { pictureRate: 1.08 }).rate).toBe(1.08)
  })

  it('never touches the speed where that silences the sound', () => {
    for (const offMs of [-100, -60, 0, 60, 100]) {
      expect(steer(offMs, { means: 'frames', pictureRate: 1.08 }).rate).toBe(1)
    }
    expect(steer(200, { means: 'frames' }).restarts).toBe(true)
  })

  it('leaves out or repeats as many frames as it takes, and no more', () => {
    const fixer = new FrameFixer()
    const fates = (count: number): readonly string[] =>
      Array.from({ length: count }, () => fixer.fateOf(64))
    fixer.sees(-120)
    expect(fates(3)).toEqual(['left-out', 'left-out', 'plays'])
    fixer.sees(70)
    expect(fates(2)).toEqual(['twice', 'plays'])
    fixer.sees(-40)
    expect(fates(1)).toEqual(['plays'])
    fixer.sees(-120)
    fixer.sees(null)
    expect(fates(1)).toEqual(['plays'])
  })

  it('stays a little behind when the sound arrives late, never too far, and comes back', () => {
    const delay = new SoundDelay('frames')
    delay.note(0, 300)
    expect(delay.behindMs).toBe(0)
    delay.note(100, 190)
    expect(delay.behindMs).toBe(60)
    delay.note(200, -500)
    expect(delay.behindMs).toBe(BEHIND_MAX_MS)
    // The source stopped: that says nothing.
    delay.note(4_000, -2_000)
    delay.note(4_000, 300)
    expect(delay.behindMs).toBe(0)
  })

  it.each([
    // WebKit plays short silences below about 200 ms, and says nothing.
    ['frames', 250],
    ['speed', 140],
  ] as const)('wishes for a later picture where %s need %i ms at hand', (means, neededMs) => {
    const delay = new SoundDelay(means)
    delay.note(0, neededMs - 50)
    // Too soon to say.
    expect(delay.wishMs(100)).toBeNull()
    delay.note(600, neededMs + 10)
    expect(delay.wishMs(600)).toBe(50)
    delay.gained(50)
    expect(delay.wishMs(600)).toBeNull()
    expect(delay.behindMs).toBe(50)
    delay.note(700, neededMs + 60)
    expect(delay.behindMs).toBe(0)
  })

  it('wishes for nothing because of one hole in sound that is on time', () => {
    const delay = new SoundDelay('speed')
    for (let at = 0; at <= 3_000; at += 60) {
      delay.note(at, at >= 1_500 && at < 2_000 ? -300 : 200)
      expect(delay.wishMs(at)).toBeNull()
    }
  })
})

describe('the frame a hole is filled with', () => {
  it.each<[string, number[], string | null]>([
    ['one channel', [0x14, 0x08], '00000007'],
    ['two', [0x11, 0x90], '2000000000000e'],
    ['one, under an extension', [0x2c, 0x0a, 0x88], '00000007'],
    ['a layout with no number', [0x14, 0x00], null],
  ])('%s', (_name, config, hex) => {
    const framing = aacFramingOf(Uint8Array.from(config))
    const frame = framing === null ? null : silentFrameOf(framing)
    const said = frame === null ? null : Array.from(frame, (b) => b.toString(16).padStart(2, '0'))
    expect(said?.join('') ?? null).toBe(hex)
  })
})
