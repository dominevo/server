/** What is in the track, at each millisecond: which sound, how loud, and how far from the picture. */
import type { AudioConfig } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PictureMoment } from '../sound-sink'
import { SoundTap } from '../sound-tap'
import type { PicturePart } from '../timeline'
import { FakeStudio } from './fake-studio'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

type Rate = 16_000 | 32_000 | 48_000
const SPECIFIC = { 16_000: [0x14, 0x08], 32_000: [0x12, 0x88], 48_000: [0x11, 0x88] } as const
const aac = (sampleRate: Rate): AudioConfig => ({
  codec: 'aac',
  channels: 1,
  sampleRate,
  codecString: 'mp4a.40.2',
  specificConfig: Uint8Array.from(SPECIFIC[sampleRate]),
})

const STEP_MS = 5

interface RoomOptions {
  readonly rate?: Rate
  /** Of the first two frames and a little, as one browser does. */
  readonly leavesOut?: number
  /** Sound is here so far beyond the picture; below zero: it comes late. */
  readonly aheadMs?: number
}

interface Sample {
  readonly gain: number
  /** Against the picture; positive: the sound is ahead. */
  readonly offMs: number
}

interface Room {
  readonly studio: FakeStudio
  readonly tap: SoundTap
  readonly states: readonly string[]
  part: PicturePart
  picture: PictureMoment | null
  moves: boolean
  sends: boolean
  aheadMs: number
  /** Of the picture, against the clock of the sound. */
  speed: number
  /** A stream begins there. */
  readonly begins: (part: PicturePart, atMs: number) => void
  readonly runs: (ms: number) => Promise<void>
  /** What was in the track in the last so many ms. */
  readonly heard: (lastMs: number) => readonly Sample[]
}

function room({ rate = 16_000, leavesOut = 0, aheadMs = 200 }: RoomOptions = {}): Room {
  const studio = new FakeStudio({ leavesOut })
  const frameMs = (1024 * 1000) / rate
  const samples: Sample[] = []
  const sample = (ms: number): Sample => {
    const all = studio.heardAt(studio.currentTime)
    const gain = all.reduce((sum, one) => sum + one.gain, 0)
    const [loudest] = [...all].sort((a, b) => b.gain - a.gain)
    if (loudest === undefined) return { gain, offMs: Number.NaN }
    const loop = 256 * frameMs
    const offMs = (((loudest.mark * frameMs + loudest.intoMs - ms) % loop) + loop) % loop
    return { gain, offMs: offMs > loop / 2 ? offMs - loop : offMs }
  }
  const states: string[] = []
  const firstPart: PicturePart = { feed: 1 }
  const first: PictureMoment | null = { part: firstPart, timeMs: 0, rate: 1 }
  let sent = 0
  const made: Room = {
    studio,
    tap: new SoundTap({
      context: studio,
      choice: { canPlay: () => true },
      pictureNow: () => made.picture,
      changed: () => void states.push(made.tap.state),
      now: () => performance.now(),
    }),
    states,
    part: firstPart,
    picture: first,
    moves: true,
    sends: true,
    aheadMs,
    speed: 1,
    begins: (part: PicturePart, atMs: number): void => {
      made.part = part
      made.picture = { part, timeMs: atMs, rate: 1 }
      sent = Math.floor(atMs / frameMs)
      made.tap.config(part, aac(rate))
    },
    runs: async (ms: number): Promise<void> => {
      for (let passed = 0; passed < ms; passed += STEP_MS) {
        const { picture, part } = made
        if (made.moves && picture !== null) {
          made.picture = { ...picture, timeMs: picture.timeMs + STEP_MS * made.speed }
        }
        studio.passes(STEP_MS)
        const at = made.picture?.timeMs ?? 0
        samples.push(sample(at))
        for (; (sent + 1) * frameMs <= at + made.aheadMs; sent += 1) {
          if (made.sends)
            made.tap.frame(part, Math.round(sent * frameMs), Uint8Array.of(9, sent & 255))
        }
        await vi.advanceTimersByTimeAsync(STEP_MS)
      }
    },
    heard: (lastMs) => samples.slice(-lastMs / STEP_MS),
  }
  made.tap.makeOutlet()
  made.begins(made.part, 1_000)
  return made
}

const isWhole = ({ gain }: Sample): boolean => Math.abs(gain - 1) < 0.02
const farthest = (samples: readonly Sample[]): number =>
  Math.max(...samples.map(({ offMs }) => Math.abs(offMs)))

describe('sound that is here in time', () => {
  it.each([
    [16_000, 0],
    [16_000, 2_112],
    [32_000, 0],
    [48_000, 0],
    [48_000, 2_112],
  ] as const)('at %i, %i samples left out: whole, at the picture', async (rate, leavesOut) => {
    const { runs, heard, states } = room({ rate, leavesOut })
    await runs(5_000)
    const samples = heard(4_000)
    expect(samples).toHaveLength(800)
    expect(samples.every(isWhole)).toBe(true)
    expect(farthest(samples)).toBeLessThan(5)
    expect(states).toEqual(['sounding'])
  })

  it('is at the picture from its first moment on, also when there is little of it', async () => {
    const made = room({ aheadMs: 130 })
    await made.runs(3_000)
    const samples = made.heard(2_800)
    expect(samples.every(isWhole)).toBe(true)
    expect(farthest(samples)).toBeLessThan(5)
  })

  it('stays at a picture whose clock is another one', async () => {
    const made = room()
    made.speed = 1.02
    await made.runs(20_000)
    const samples = made.heard(15_000)
    expect(samples.every(isWhole)).toBe(true)
    expect(farthest(samples)).toBeLessThan(40)
  })

  it('goes at once where the picture goes', async () => {
    const made = room()
    await made.runs(2_000)
    made.begins({ feed: 2 }, 60_000)
    await made.runs(1_000)
    const samples = made.heard(900)
    expect(samples.every(isWhole)).toBe(true)
    expect(farthest(samples)).toBeLessThan(5)
  })
})

describe('sound that comes late', () => {
  it('of one stream says nothing of the next one: that is at the picture at once', async () => {
    const made = room({ aheadMs: -500 })
    await made.runs(3_000)
    expect(farthest(made.heard(1_000))).toBeGreaterThan(400)
    made.aheadMs = 300
    made.begins({ feed: 2 }, 60_000)
    await made.runs(1_000)
    expect(made.heard(800).every(isWhole)).toBe(true)
    expect(farthest(made.heard(800))).toBeLessThan(5)
  })

  it('is whole all the same, and as far behind as it is late', async () => {
    const made = room({ aheadMs: -300 })
    await made.runs(5_000)
    const samples = made.heard(3_000)
    expect(samples.every(isWhole)).toBe(true)
    expect(Math.min(...samples.map(({ offMs }) => offMs))).toBeGreaterThan(-460)
    expect(Math.max(...samples.map(({ offMs }) => offMs))).toBeLessThan(-300)
  })

  it('comes back to the picture when it is in time again', async () => {
    const made = room({ aheadMs: -150 })
    await made.runs(3_000)
    made.aheadMs = 300
    await made.runs(40_000)
    const samples = made.heard(2_000)
    expect(samples.every(isWhole)).toBe(true)
    expect(farthest(samples)).toBeLessThan(25)
  })

  it('by more than a second is left out, and said', async () => {
    const made = room({ aheadMs: -1_500 })
    await made.runs(4_000)
    expect(made.heard(3_000).every(({ gain }) => gain === 0)).toBe(true)
    expect(made.states.at(-1)).toBe('late')
  })
})

describe('no sound', () => {
  it('while the picture stands, and again when it goes on', async () => {
    const made = room()
    await made.runs(2_000)
    made.moves = false
    await made.runs(2_000)
    expect(made.heard(1_500).every(({ gain }) => gain === 0)).toBe(true)
    expect(made.states.at(-1)).toBe('standing')
    made.moves = true
    await made.runs(1_000)
    expect(made.heard(600).every(isWhole)).toBe(true)
    expect(farthest(made.heard(600))).toBeLessThan(5)
  })

  it('in a hole, and at its place after it', async () => {
    const made = room()
    await made.runs(2_000)
    made.sends = false
    await made.runs(1_000)
    expect(made.heard(300).every(({ gain }) => gain === 0)).toBe(true)
    made.sends = true
    await made.runs(1_500)
    expect(made.heard(1_000).every(isWhole)).toBe(true)
    expect(farthest(made.heard(1_000))).toBeLessThan(5)
  })

  it('after the page stood: what was missed is not made up for', async () => {
    const made = room()
    await made.runs(2_000)
    made.studio.passes(700)
    if (made.picture !== null) made.picture = { ...made.picture, timeMs: made.picture.timeMs + 700 }
    await made.runs(1_500)
    expect(made.heard(1_000).every(isWhole)).toBe(true)
    expect(farthest(made.heard(1_000))).toBeLessThan(5)
  })

  it('for a single short frame that is over: it is not tried without end', async () => {
    const made = room({ rate: 48_000 })
    made.sends = false
    await made.runs(200)
    const { part, tap, studio, picture } = made
    const atMs = Math.round(picture?.timeMs ?? 0)
    tap.frame(part, atMs + 600, Uint8Array.of(9, 1))
    // Far more than any run needs, and few enough to end.
    studio.decodesMax = 200
    tap.frame(part, atMs - 5, Uint8Array.of(9, 0))
    tap.frame(part, atMs + 900, Uint8Array.of(9, 2))
    await made.runs(100)
    expect(studio.decodes).toBeLessThan(5)
  })

  it('when it cannot be decoded: tried once a second, and no more', async () => {
    const made = room()
    made.studio.isBroken = true
    await made.runs(10_000)
    expect(made.states).toEqual(['failed'])
    expect(made.studio.decodes).toBeLessThan(13)
    made.studio.isBroken = false
    await made.runs(2_000)
    expect(made.states.at(-1)).toBe('sounding')
  })

  it('of a kind that has no header, which is said at once', () => {
    const { tap } = room()
    const config = { ...aac(16_000), specificConfig: Uint8Array.of(0x14, 0x0c) }
    expect(tap.config({ feed: 3 }, config)).toBe('codec')
    expect(tap.config({ feed: 3 }, null)).toBe('no usable config')
  })
})

it('feeds the track also where there is no sound, for a recorder that would stand', async () => {
  const made = room()
  made.sends = false
  await made.runs(500)
  expect(made.studio.isFed).toBe(true)
  made.tap.close()
  expect(made.studio.isFed).toBe(false)
})

describe('what was heard is let go', () => {
  /** What always feeds the track, and the track. */
  const AT_REST = 2

  it.each([
    ['after its last sound', 200],
    ['in the middle of it', 600],
  ])('each time the picture stands, %s', async (_, aheadMs) => {
    const made = room({ aheadMs })
    for (let times = 0; times < 5; times += 1) {
      made.moves = true
      await made.runs(1_000)
      expect(made.studio.edges).toBeGreaterThan(AT_REST)
      made.moves = false
      await made.runs(1_000)
      expect(made.studio.edges).toBe(AT_REST)
    }
  })

  it('also where nothing came of it', async () => {
    const made = room()
    made.studio.isBroken = true
    await made.runs(5_000)
    expect(made.studio.decodes).toBeGreaterThan(3)
    made.moves = false
    await made.runs(1_000)
    expect(made.studio.edges).toBe(AT_REST)
  })
})

it('leaves nothing behind when it is closed', async () => {
  const made = room()
  await made.runs(1_000)
  made.tap.close()
  await made.runs(200)
  expect(made.heard(150).every(({ gain }) => gain === 0)).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
