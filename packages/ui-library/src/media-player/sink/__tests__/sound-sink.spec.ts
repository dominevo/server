import type { AudioConfig } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type PictureMoment, SoundSink, type SoundSinkEvents } from '../sound-sink'
import type { MediaSourceChoice } from '../media-source'
import { PictureHold } from '../picture-hold'
import { NO_TALLY } from '../sound-tally'
import { LIVE_TARGET_S } from '../steering'
import { fakeScreen } from './fake-media'
import { fakeSpeaker, type FakeSpeaker } from './fake-speaker'

type Rate = 16_000 | 32_000 | 48_000

/** Its own: low complexity, one channel. */
const SPECIFIC = { 16_000: [0x14, 0x08], 32_000: [0x12, 0x88], 48_000: [0x11, 0x88] } as const

const aac = (sampleRate: Rate): AudioConfig => ({
  codec: 'aac',
  channels: 1,
  sampleRate,
  codecString: 'mp4a.40.2',
  specificConfig: Uint8Array.from(SPECIFIC[sampleRate]),
})
const STEP_MS = 20

interface Room {
  readonly sink: SoundSink
  readonly speaker: FakeSpeaker
  readonly events: { readonly [Name in keyof SoundSinkEvents]: ReturnType<typeof vi.fn> }
  /** What is on the screen; a test moves it. */
  picture: PictureMoment | null
  /** The picture moves. */
  moves: boolean
  /** Sound is sent up to so far beyond the picture. */
  aheadMs: number
  sends: boolean
  /** The frames of this stretch of the stream never come. */
  lost: readonly [fromMs: number, toMs: number]
  readonly runs: (ms: number, each?: () => void) => Promise<void>
  /** Sound against the picture, by the frame that is heard. */
  readonly offMs: () => number
}

const part = { feed: 1 }

/** As the clock of a browser: no two readings are the same. */
const ticking = (): (() => number) => {
  let reads = 0
  return () => performance.now() + (reads += 1) / 1_000
}

type Api = MediaSourceChoice['api']

interface RoomOptions {
  readonly canPlay?: (mime: string) => boolean
  readonly config?: AudioConfig
  readonly api?: Api
  readonly needsTouch?: boolean
}

/** Says which frame of the stream it is. */
const marked = (index: number): Uint8Array => Uint8Array.of(index >> 8, index & 0xff)

function room(options: RoomOptions = {}): Room {
  const { canPlay, config = aac(16_000), api = 'managed', needsTouch = false } = options
  const choice = { ...fakeScreen(canPlay).choice, api }
  const speaker = fakeSpeaker()
  speaker.needsTouch = needsTouch
  const events = {
    heard: vi.fn(),
    blocked: vi.fn(),
    late: vi.fn(),
    overdue: vi.fn(),
    failed: vi.fn(),
  }
  const samples = (1024 * 1000) / config.sampleRate
  let sent = 0
  const made: Room = {
    speaker,
    events,
    picture: { part, timeMs: 1_000, rate: 1 },
    moves: true,
    aheadMs: 300,
    sends: true,
    lost: [0, 0],
    sink: new SoundSink(speaker.audio, choice, () => made.picture, events, ticking()),
    runs: async (ms, each) => {
      for (let passed = 0; passed < ms; passed += STEP_MS) {
        const { picture } = made
        if (picture !== null && made.moves) {
          made.picture = { ...picture, timeMs: picture.timeMs + STEP_MS * picture.rate }
        }
        const upTo = (made.picture?.timeMs ?? 0) + made.aheadMs
        for (; (sent + 1) * samples <= upTo; sent += 1) {
          const [from, to] = made.lost
          const isLost = sent * samples >= from && sent * samples < to
          if (made.sends && !isLost) made.sink.frame(part, Math.round(sent * samples), marked(sent))
        }
        speaker.passes(STEP_MS)
        await vi.advanceTimersByTimeAsync(STEP_MS)
        each?.()
      }
    },
    offMs: () => {
      const heard = speaker.hears()
      if (heard === null) return Number.NEGATIVE_INFINITY
      return heard.mark * samples + heard.intoMs - (made.picture?.timeMs ?? 0)
    },
  }
  made.sink.config(part, config)
  return made
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe.each<Api>(['managed', 'plain'])('the sound of a picture (%s source)', (api) => {
  it.each([16_000, 32_000, 48_000] as const)('is heard at %i Hz, at its picture', async (rate) => {
    const { runs, offMs, events, sink } = room({ api, config: aac(rate) })
    await runs(300)
    const seen: number[] = []
    await runs(20_000, () => seen.push(Math.abs(offMs())))
    expect(Math.max(...seen)).toBeLessThan(50)
    expect(events.heard.mock.calls).toEqual([[true]])
    expect(sink.restarts).toBe(0)
    expect(Math.abs(sink.offsetMs ?? 999)).toBeLessThan(50)
  })

  it.each([0.98, 1.02])('stays there when its clock runs at %f', async (speed) => {
    const { runs, offMs, speaker, sink } = room({ api })
    speaker.speed = speed
    await runs(300)
    const seen: number[] = []
    await runs(20_000, () => seen.push(Math.abs(offMs())))
    expect(Math.max(...seen)).toBeLessThan(110)
    expect(sink.restarts).toBe(0)
  })

  it('stays there while the picture catches up', async () => {
    const made = room({ api })
    await made.runs(1_000)
    made.picture = { part, timeMs: made.picture?.timeMs ?? 0, rate: 1.08 }
    const seen: number[] = []
    await made.runs(5_000, () => seen.push(Math.abs(made.offMs())))
    expect(Math.max(...seen)).toBeLessThan(130)
    expect(made.sink.restarts).toBe(0)
  })

  it('goes with a picture that jumps, with one new start', async () => {
    const made = room({ api })
    await made.runs(3_000)
    made.picture = { part, timeMs: 4_300, rate: 1 }
    await made.runs(300)
    expect(made.sink.restarts).toBe(1)
    expect(Math.abs(made.offMs())).toBeLessThan(50)
    await made.runs(3_000)
    expect(made.sink.restarts).toBe(1)
  })

  it('stops with a picture that stands still, and goes on with it', async () => {
    const made = room({ api })
    // There would be more to play.
    made.aheadMs = 2_000
    await made.runs(3_000)
    made.moves = false
    await made.runs(600)
    expect(made.speaker.hears()).toBeNull()
    await made.runs(3_000)
    expect(made.speaker.hears()).toBeNull()
    expect(made.sink.restarts).toBe(0)
    made.moves = true
    await made.runs(300)
    expect(Math.abs(made.offMs())).toBeLessThan(50)
  })

  it('is heard also when it arrives only just in time, a little behind the picture', async () => {
    const made = room({ api })
    made.aheadMs = 20
    await made.runs(3_000)
    let quietMs = 0
    let last = made.speaker.audio.currentTime
    await made.runs(10_000, () => {
      quietMs += made.speaker.audio.currentTime === last ? STEP_MS : 0
      last = made.speaker.audio.currentTime
    })
    expect(quietMs).toBeLessThan(100)
    expect(made.offMs()).toBeGreaterThan(-150)
    expect(made.sink.offsetMs).toBeLessThan(-30)
  })

  it('begins with the first sound there is, after pictures without any', async () => {
    const made = room({ api })
    made.sends = false
    await made.runs(4_000)
    expect(made.events.heard).not.toHaveBeenCalled()
    made.sends = true
    await made.runs(1_000)
    expect(made.events.heard.mock.calls).toEqual([[true]])
    expect(Math.abs(made.offMs())).toBeLessThan(50)
    expect(made.sink.restarts).toBe(0)
    expect(made.events.failed).not.toHaveBeenCalled()
  })

  it('waits for its picture when it is there first', async () => {
    const made = room({ api })
    made.picture = null
    made.sink.frame(part, 1_500, marked(23))
    await made.runs(500)
    expect(made.events.heard).not.toHaveBeenCalled()
    expect(made.speaker.hears()).toBeNull()
  })

  it('ends when the source stops, is told, and comes back', async () => {
    const made = room({ api })
    await made.runs(2_000)
    made.sends = false
    await made.runs(3_000)
    expect(made.events.heard.mock.calls).toEqual([[true], [false]])
    expect(made.events.failed).not.toHaveBeenCalled()
    made.sends = true
    await made.runs(1_000)
    expect(made.events.heard).toHaveBeenLastCalledWith(true)
    // It looked late before it was gone, so it may stay a little behind for a while.
    expect(Math.abs(made.offMs())).toBeLessThan(150)
  })

  it('changes with the stream that is on the screen, never before it', async () => {
    const made = room({ api })
    await made.runs(2_000)
    const first = made.speaker.source()
    const other = { feed: 2 }
    made.sink.config(other, aac(48_000))
    for (let index = 0; index < 100; index += 1) {
      made.sink.frame(other, Math.round((index * 1024) / 48), marked(1_000 + index))
    }
    // Both are sent for a while.
    await made.runs(200)
    expect(made.speaker.source()).toBe(first)
    expect(first?.buffer?.entries.some(({ mark = 0 }) => mark >= 1_000)).toBe(false)
    made.picture = { part: other, timeMs: 500, rate: 1 }
    await made.runs(500)
    const { mark = 0, intoMs = 0 } = made.speaker.hears() ?? {}
    const heardMs = ((mark - 1_000) * 1024) / 48 + intoMs
    expect(Math.abs(heardMs - (made.picture?.timeMs ?? 0))).toBeLessThan(50)
    expect(made.speaker.source()?.buffer?.appends.filter(({ init }) => init)).toHaveLength(1)
  })

  it('changes with the config of its stream, when the picture is there', async () => {
    const made = room({ api })
    await made.runs(2_000)
    const first = made.speaker.source()
    made.sends = false
    const fromMs = Math.floor(((made.picture?.timeMs ?? 0) + made.aheadMs) / 64) * 64
    made.sink.config(part, aac(48_000))
    for (let index = 0; index < 100; index += 1) {
      made.sink.frame(part, fromMs + Math.round((index * 1024) / 48), marked(1_000 + index))
    }
    await made.runs(100)
    expect(made.speaker.source()).toBe(first)
    await made.runs(900)
    const { mark = 0, intoMs = 0 } = made.speaker.hears() ?? {}
    const heardMs = fromMs + ((mark - 1_000) * 1024) / 48 + intoMs
    expect(Math.abs(heardMs - (made.picture?.timeMs ?? 0))).toBeLessThan(50)
  })

  it('goes on through a config that is only said again', async () => {
    const made = room({ api })
    await made.runs(1_000)
    made.sink.config(part, aac(16_000))
    await made.runs(2_000)
    expect(made.sink.restarts).toBe(0)
  })

  it('starts again when the time of the stream goes back', async () => {
    const made = room({ api })
    await made.runs(2_000)
    made.sends = false
    for (let index = 0; index < 30; index += 1) made.sink.frame(part, index * 64, marked(index))
    made.picture = { part, timeMs: 500, rate: 1 }
    await made.runs(500)
    expect(Math.abs(made.offMs())).toBeLessThan(50)
  })

  it.each([200, 350])('is at its picture also where a start takes %i ms', async (startsAfterMs) => {
    const made = room({ api })
    made.aheadMs = 600
    made.speaker.startsAfterMs = startsAfterMs
    await made.runs(4_000)
    const { restarts } = made.sink
    expect(restarts).toBeLessThanOrEqual(1)
    const seen: number[] = []
    await made.runs(20_000, () => seen.push(Math.abs(made.offMs())))
    expect(Math.max(...seen)).toBeLessThan(130)
    expect(made.sink.restarts).toBe(restarts)
    expect(made.events.failed).not.toHaveBeenCalled()
  })

  it('gives up on an element that never starts, and says so', async () => {
    const made = room({ api })
    made.speaker.startsAfterMs = Number.POSITIVE_INFINITY
    await made.runs(30_000)
    expect(made.events.failed).toHaveBeenCalledExactlyOnceWith('cannot keep up')
    expect(made.speaker.sources()).toBeLessThanOrEqual(5)
    expect(made.events.heard).not.toHaveBeenCalled()
  })

  it.each([
    { startsAfterMs: 0, startsWithMs: 400 },
    { startsAfterMs: 500, startsWithMs: 0 },
  ])('catches up on the way where no start can be in time (%o)', async (how) => {
    const made = room({ api })
    made.aheadMs = 150
    Object.assign(made.speaker, how)
    await made.runs(14_000)
    // Another start would be as late.
    expect(made.sink.restarts).toBeLessThanOrEqual(1)
    const seen: number[] = []
    await made.runs(10_000, () => seen.push(Math.abs(made.offMs())))
    expect(Math.max(...seen)).toBeLessThan(130)
    expect(made.events.failed).not.toHaveBeenCalled()
  })

  it('gives up on an element that takes another time for each start, and says so', async () => {
    const made = room({ api })
    made.aheadMs = 1_500
    await made.runs(30_000, () => {
      made.speaker.startsAfterMs = made.speaker.sources() % 2 === 0 ? 200 : 900
    })
    expect(made.events.failed).toHaveBeenCalledExactlyOnceWith('cannot keep up')
    expect(made.speaker.sources()).toBeLessThanOrEqual(6)
  })

  it('goes on through two frames of the same millisecond', async () => {
    const made = room({ api })
    made.sends = false
    let index = 0
    await made.runs(30_000, () => {
      const upTo = (made.picture?.timeMs ?? 0) + 300
      for (; index * 64 <= upTo; index += 1) {
        made.sink.frame(part, Math.floor(index / 2) * 128, marked(index))
      }
    })
    expect(made.sink.restarts).toBe(0)
    expect(Math.abs(made.offMs())).toBeLessThan(130)
  })

  it('goes on through frames whose time is some steps back', async () => {
    const made = room({ api })
    made.sends = false
    let index = 0
    await made.runs(10_000, () => {
      const upTo = (made.picture?.timeMs ?? 0) + 300
      for (; index * 64 <= upTo; index += 1) {
        // Every tenth is badly timed.
        const backMs = index % 10 === 9 ? 90 : 0
        made.sink.frame(part, index * 64 - backMs, marked(index))
      }
    })
    expect(made.sink.restarts).toBe(0)
    expect(made.speaker.sources()).toBeLessThanOrEqual(2)
    expect(Math.abs(made.offMs())).toBeLessThan(130)
  })

  it('plays on at its speed while the picture is held back for it', async () => {
    const made = room({ api })
    made.aheadMs = 20
    await made.runs(3_000)
    const [wishMs = 0] = made.events.late.mock.lastCall ?? []
    expect(wishMs).toBeGreaterThan(60)
    made.picture = { part, timeMs: made.picture?.timeMs ?? 0, rate: 0.95 }
    const rates = new Set<number>()
    await made.runs(1_000, () => {
      made.aheadMs += STEP_MS * 0.05
      rates.add(made.speaker.audio.playbackRate)
    })
    expect(rates).toContain(1)
    expect(rates).not.toContain(0.95)
    // What it gained is not wished for again.
    made.picture = { part, timeMs: made.picture?.timeMs ?? 0, rate: 1 }
    made.events.late.mockClear()
    await made.runs(100)
    const [nextMs = 0] = made.events.late.mock.lastCall ?? []
    expect(nextMs).toBeLessThan(wishMs - 40)
    expect(made.sink.restarts).toBe(0)
  })

  it('does not start over and over when the time goes back again and again', async () => {
    const made = room({ api })
    await made.runs(1_000)
    made.sends = false
    let count = 0
    await made.runs(20_000, () => {
      const { timeMs = 0 } = made.picture ?? {}
      count += 1
      // Two sources that take turns, far apart.
      made.sink.frame(part, timeMs - (count % 2) * 5_000, marked(1))
    })
    expect(made.speaker.sources()).toBeLessThanOrEqual(8)
    expect(made.events.failed).toHaveBeenCalledExactlyOnceWith('cannot keep up')
  })

  it('does not grow: what was heard long ago is taken out', async () => {
    const made = room({ api })
    await made.runs(60_000)
    const buffered = made.speaker.source()?.buffer?.buffered
    expect((buffered?.end(0) ?? 0) - (buffered?.start(0) ?? 0)).toBeLessThan(25)
  })
})

/** How long the playhead did not move, in the steps of a run. */
const quietOf = (made: Room): { readonly each: () => void; readonly ms: () => number } => {
  let last = made.speaker.audio.currentTime
  let quiet = 0
  return {
    each: () => {
      quiet += made.speaker.audio.currentTime === last ? STEP_MS : 0
      last = made.speaker.audio.currentTime
    },
    ms: () => quiet,
  }
}

describe.each<Api>(['managed', 'plain'])('a hole in the sound that comes (%s source)', (api) => {
  it.each([
    200, 640, 4_000,
  ])('of %i ms, far ahead of the picture: it plays through, at its picture', async (holeMs) => {
    const made = room({ api })
    made.aheadMs = 6_000
    made.lost = [8_000, 8_000 + holeMs]
    await made.runs(1_000)
    const quiet = quietOf(made)
    await made.runs(7_000 + holeMs + 1_000, quiet.each)
    expect(quiet.ms()).toBe(0)
    expect(Math.abs(made.offMs())).toBeLessThan(130)
    expect(made.sink.restarts).toBe(0)
  })

  it.each([
    200, 640, 4_000,
  ])('of %i ms that the element stands at: what follows is heard at its picture', async (holeMs) => {
    const made = room({ api })
    made.lost = [3_000, 3_000 + holeMs]
    // The picture is at 1 000 and moves with the run: past the hole, and a little more.
    await made.runs(2_000 + holeMs + 300)
    expect(Math.abs(made.offMs())).toBeLessThan(130)
    expect(made.sink.restarts).toBe(0)
  })
})

describe.each<Api>(['managed', 'plain'])('sound that arrives after a hole (%s source)', (api) => {
  const FRAME_MS = 64
  const LATE_FRAMES = 12

  /** The line stands for three seconds while the moment goes on, then gives what was on its way. */
  async function afterHole(lateFrames: number) {
    const made = room({ api })
    await made.runs(2_000)
    const first = Math.floor(((made.picture?.timeMs ?? 0) + made.aheadMs) / FRAME_MS)
    made.sends = false
    await made.runs(3_000)
    for (let index = first; index < first + lateFrames; index += 1) {
      made.sink.frame(part, index * FRAME_MS, marked(index))
    }
    made.sends = true
    const heard = new Set<number>()
    await made.runs(3_000, () => heard.add(made.speaker.hears()?.mark ?? -1))
    const late = Array.from({ length: LATE_FRAMES }, (_, at) => first + at)
    return { made, lateHeard: late.filter((mark) => heard.has(mark)) }
  }

  it('is not played late: what is over at its moment is left out', async () => {
    const { made, lateHeard } = await afterHole(LATE_FRAMES)
    // The first of them follows what was heard before the hole, and was due there.
    expect(lateHeard.slice(1)).toEqual([])
    // Its owner hears that sound arrived after its moment.
    expect(made.events.overdue).toHaveBeenCalled()
    expect(Math.abs(made.offMs())).toBeLessThan(110)
  })

  it('goes on at the picture when nothing of the hole arrives at all', async () => {
    const { made } = await afterHole(0)
    expect(Math.abs(made.offMs())).toBeLessThan(110)
  })
})

describe.each<Api>(['managed', 'plain'])('sound that is late all the time (%s source)', (api) => {
  const SETTLES_MS = 8_000
  const WATCHED_MS = 20_000

  /**
   * A line on which each frame of sound arrives so long after its picture did. The picture is shown
   * where a live one is, behind the newest that arrived, and is held back for its sound as the
   * picture sink does it.
   */
  async function onLine(latenessAt: (atMs: number) => number) {
    const made = room({ api })
    const hold = new PictureHold()
    let lagMs = LIVE_TARGET_S * 1000
    let atMs = 0
    made.events.late.mockImplementation((ms: number) => hold.moreBy(ms, lagMs / 1000))
    const step = (): void => {
      atMs += STEP_MS
      const rate = hold.rate(atMs, lagMs / 1000)
      lagMs += STEP_MS * (1 - rate)
      made.picture = { part, timeMs: made.picture?.timeMs ?? 0, rate }
      made.aheadMs = lagMs - latenessAt(atMs)
    }
    step()
    let heardAfterMs = Number.POSITIVE_INFINITY
    await made.runs(SETTLES_MS, () => {
      step()
      if (made.speaker.hears() !== null) heardAfterMs = Math.min(heardAfterMs, atMs)
    })
    const restartsBefore = made.sink.restarts
    const offs: number[] = []
    let steps = 0
    let playheadS = made.speaker.audio.currentTime
    await made.runs(WATCHED_MS, () => {
      step()
      steps += 1
      const { currentTime } = made.speaker.audio
      if (currentTime > playheadS && Number.isFinite(made.offMs())) offs.push(made.offMs())
      playheadS = currentTime
    })
    const behind = offs.map((off) => -off)
    return {
      made,
      heardShare: offs.length / steps,
      mostBehindMs: Math.max(0, ...behind),
      mostAheadMs: Math.max(0, ...offs),
      restarts: made.sink.restarts - restartsBefore,
      heardAfterMs,
    }
  }

  /** What a person notices, on top of what the sound may be held behind its picture. */
  const BEHIND_MOST_MS = 230
  const AHEAD_MOST_MS = 50

  it.each([200, 300])('is heard all the time when it is %i ms late, steadily', async (lateMs) => {
    const line = await onLine(() => lateMs)
    expect(line.heardShare).toBeGreaterThan(0.98)
    expect(line.heardAfterMs).toBeLessThan(1_000)
    expect(line.mostBehindMs).toBeLessThan(110)
    expect(line.mostAheadMs).toBeLessThan(AHEAD_MOST_MS)
    expect(line.restarts).toBe(0)
    expect(line.made.events.overdue).not.toHaveBeenCalled()
    expect(line.made.events.failed).not.toHaveBeenCalled()
  })

  it('is never heard late when it comes later than a live picture waits for it', async () => {
    // 500 ms: more than the picture is behind the newest one, held back for its sound as well.
    const line = await onLine(() => 500)
    expect(line.made.events.late).toHaveBeenCalled()
    expect(line.mostBehindMs).toBeLessThan(BEHIND_MOST_MS)
    expect(line.made.events.failed).not.toHaveBeenCalled()
  })

  it('is heard between the holes when its lateness jumps from 50 to 500 ms', async () => {
    // As behind a packet that was sent again: nothing for 450 ms, then all of it at once.
    const line = await onLine((atMs) => 50 + Math.max(0, (atMs % 4_000) - 3_550))
    expect(line.heardShare).toBeGreaterThan(0.9)
    expect(line.mostBehindMs).toBeLessThan(BEHIND_MOST_MS)
    expect(line.mostAheadMs).toBeLessThan(AHEAD_MOST_MS)
    // One start for each hole, and no more.
    expect(line.restarts).toBeLessThanOrEqual(WATCHED_MS / 4_000)
    expect(line.made.events.failed).not.toHaveBeenCalled()
  })

  it('is heard when its lateness swings slowly between 50 and 500 ms', async () => {
    const line = await onLine((atMs) => 275 + 225 * Math.sin(atMs / 1_500))
    expect(line.heardShare).toBeGreaterThan(0.9)
    expect(line.mostBehindMs).toBeLessThan(BEHIND_MOST_MS)
    expect(line.mostAheadMs).toBeLessThan(AHEAD_MOST_MS)
    expect(line.made.events.failed).not.toHaveBeenCalled()
  })
})

describe('how the sound stood', () => {
  /** A layout of channels with no silent frame here: the hole stays. */
  const unfillable: AudioConfig = { ...aac(16_000), specificConfig: Uint8Array.of(0x14, 0x00) }

  it('counts the hole, the stall at it and how long it was, and the restart out of it', async () => {
    const made = room({ config: unfillable })
    await made.runs(1_000)
    expect(made.sink.tally).toEqual(NO_TALLY)
    made.lost = [3_000, 5_000]
    await made.runs(6_000)
    const { stalls, stalledMs, longestStallMs, holes, holeMs, longestHoleMs } = made.sink.tally
    expect({ stalls, holes }).toEqual({ stalls: 1, holes: 1 })
    // Two seconds of frames of 64 ms never came.
    expect(holeMs).toBeGreaterThan(1_900)
    expect(holeMs).toBeLessThan(2_100)
    expect(longestHoleMs).toBe(holeMs)
    // What was heard of it: nothing, for as long as it stood and a little more.
    expect(made.sink.tally.quiets).toBe(1)
    expect(made.sink.tally.longestQuietMs).toBeGreaterThanOrEqual(longestStallMs)
    expect(longestStallMs).toBeGreaterThan(1_500)
    expect(longestStallMs).toBeLessThan(3_000)
    expect(stalledMs).toBe(longestStallMs)
    expect(made.sink.restarts).toBe(1)
  })

  it('counts no hole where a frame is only badly timed: up to what is not filled either', async () => {
    const made = room()
    // One frame of 64 ms.
    made.lost = [3_000, 3_060]
    await made.runs(5_000)
    expect(made.sink.tally).toMatchObject({ stalls: 0, holes: 0 })
  })

  it('counts a hole that is filled', async () => {
    const made = room()
    made.lost = [3_000, 3_130]
    await made.runs(5_000)
    expect(made.sink.tally).toMatchObject({ stalls: 0, holes: 1 })
  })

  it('counts no stall while the sound of another stream starts', async () => {
    const made = room()
    await made.runs(2_000)
    made.speaker.startsAfterMs = 600
    const other = { feed: 2 }
    made.sink.config(other, aac(16_000))
    for (let index = 0; index < 100; index += 1) {
      made.sink.frame(other, index * 64, marked(index))
    }
    made.picture = { part: other, timeMs: 500, rate: 1 }
    // Only the start for the other stream is slow.
    await made.runs(2_000, () => {
      const { sources, audio } = made.speaker
      if (sources() === 2 && audio.currentTime > 0) made.speaker.startsAfterMs = 0
    })
    expect(made.speaker.hears()).not.toBeNull()
    expect(made.sink.tally).toMatchObject({ stalls: 0, stalledMs: 0 })
  })

  it('counts no stall while the picture stands: the sound stops on purpose', async () => {
    const made = room()
    await made.runs(2_000)
    made.moves = false
    await made.runs(3_000)
    made.moves = true
    await made.runs(2_000)
    const { quiets, quietMs, longestQuietMs, ...stood } = made.sink.tally
    expect(stood).toEqual({
      stalls: 0,
      stalledMs: 0,
      longestStallMs: 0,
      holes: 0,
      holeMs: 0,
      longestHoleMs: 0,
    })
    // It was quiet all the same, and that is said: three seconds, and the start after them.
    expect(quiets).toBe(1)
    expect(quietMs).toBeGreaterThan(2_500)
    expect(quietMs).toBeLessThan(4_500)
    expect(longestQuietMs).toBe(quietMs)
  })
})

describe('an element that does not play', () => {
  it('because the browser wants a touch: said once, and tried again only when asked to', async () => {
    const { speaker, events, sink, runs } = room()
    // The first call was allowed; the next one is not.
    sink.close()
    const { choice } = fakeScreen()
    speaker.needsTouch = true
    const plays = speaker.plays()
    const next = new SoundSink(speaker.audio, choice, () => null, events, ticking())
    await runs(2_000)
    expect(events.blocked.mock.calls).toEqual([[true]])
    expect(speaker.plays()).toBe(plays + 1)
    next.tryAgain()
    await runs(20)
    expect(events.blocked).toHaveBeenCalledTimes(1)
    // Nothing was thrown away: there is nothing in the source yet.
    expect(speaker.sources()).toBe(2)
    next.close()
  })

  it('because the touch was refused as well: the next one is used', async () => {
    const made = room({ needsTouch: true })
    await made.runs(500)
    made.sink.tryAgain()
    await made.runs(500)
    made.speaker.needsTouch = false
    made.sink.tryAgain()
    await made.runs(400)
    expect(made.events.blocked.mock.calls).toEqual([[true], [false]])
  })

  it('because the browser wants a touch: the touch starts it, at its picture', async () => {
    const made = room({ needsTouch: true })
    await made.runs(2_000)
    expect(made.events.blocked.mock.calls).toEqual([[true]])
    made.speaker.needsTouch = false
    // One touch is several events, and any of them may be the one that counts.
    made.sink.tryAgain()
    made.sink.tryAgain()
    await made.runs(400)
    expect(made.events.blocked.mock.calls).toEqual([[true], [false]])
    expect(made.events.heard.mock.calls).toEqual([[true]])
    expect(Math.abs(made.offMs())).toBeLessThan(50)
    expect(made.speaker.sources()).toBe(1)
  })

  it('because it broke: said once, and nothing is left behind', async () => {
    const { speaker, events, runs } = room()
    await runs(500)
    speaker.audio.dispatchEvent(new Event('error'))
    speaker.audio.dispatchEvent(new Event('error'))
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('media 0')
    expect(speaker.source()).toBeNull()
    expect(speaker.audio.muted).toBe(true)
    expect(speaker.audio.paused).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('because the device has no decoder for it', () => {
    const { sink, events } = room({ canPlay: () => false })
    expect(sink.config(part, aac(16_000))).toBe('codec')
    expect(sink.knows(part)).toBe(false)
    expect(sink.config(part, null)).toBe('no usable config')
    expect(events.failed).not.toHaveBeenCalled()
  })
})
