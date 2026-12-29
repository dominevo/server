import type { AudioConfig } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type PictureMoment, SoundSink, type SoundSinkEvents } from '../sound-sink'
import type { MediaSourceChoice } from '../media-source'
import { fakeScreen } from './fake-media'
import { fakeSpeaker, type FakeSpeaker } from './fake-speaker'

const aac = (sampleRate: 16_000 | 48_000): AudioConfig => ({
  codec: 'aac',
  channels: 1,
  sampleRate,
  codecString: 'mp4a.40.2',
  specificConfig: sampleRate === 16_000 ? Uint8Array.of(0x14, 0x08) : Uint8Array.of(0x11, 0x88),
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
  readonly runs: (ms: number, each?: () => void) => Promise<void>
  /** Sound against the picture, by the frame that is heard. */
  readonly offMs: () => number
}

const part = { feed: 1 }

type Api = MediaSourceChoice['api']

interface RoomOptions {
  readonly canPlay?: (mime: string) => boolean
  readonly config?: AudioConfig
  readonly api?: Api
}

/** Says which frame of the stream it is. */
const marked = (index: number): Uint8Array => Uint8Array.of(index >> 8, index & 0xff)

function room({ canPlay, config = aac(16_000), api = 'managed' }: RoomOptions = {}): Room {
  const choice = { ...fakeScreen(canPlay).choice, api }
  const speaker = fakeSpeaker()
  const events = { heard: vi.fn(), blocked: vi.fn(), failed: vi.fn() }
  const samples = (1024 * 1000) / config.sampleRate
  let sent = 0
  const made: Room = {
    speaker,
    events,
    picture: { part, timeMs: 1_000, rate: 1 },
    moves: true,
    aheadMs: 300,
    sends: true,
    sink: new SoundSink(speaker.audio, choice, () => made.picture, events),
    runs: async (ms, each) => {
      for (let passed = 0; passed < ms; passed += STEP_MS) {
        const { picture } = made
        if (picture !== null && made.moves) {
          made.picture = { ...picture, timeMs: picture.timeMs + STEP_MS * picture.rate }
        }
        const upTo = (made.picture?.timeMs ?? 0) + made.aheadMs
        for (; (sent + 1) * samples <= upTo; sent += 1) {
          if (made.sends) made.sink.frame(part, Math.round(sent * samples), marked(sent))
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
  it.each([16_000, 48_000] as const)('is heard at %i Hz, at its picture', async (rate) => {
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

  it('does not grow: what was heard long ago is taken out', async () => {
    const made = room({ api })
    await made.runs(60_000)
    const buffered = made.speaker.source()?.buffer?.buffered
    expect((buffered?.end(0) ?? 0) - (buffered?.start(0) ?? 0)).toBeLessThan(25)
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
    const next = new SoundSink(speaker.audio, choice, () => null, events)
    await runs(2_000)
    expect(events.blocked.mock.calls).toEqual([[true]])
    expect(speaker.plays()).toBe(plays + 1)
    next.tryAgain()
    await runs(20)
    expect(events.blocked).toHaveBeenCalledTimes(1)
    speaker.needsTouch = false
    next.tryAgain()
    await runs(20)
    expect(events.blocked.mock.calls).toEqual([[true], [false]])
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
    const { events } = room({ canPlay: () => false })
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('codec')
  })
})
