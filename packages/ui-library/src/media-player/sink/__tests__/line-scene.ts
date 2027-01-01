/**
 * A live stream with its sound over one line, played by a screen and a speaker that run by the clock
 * of the test. The line can hold everything back for a while and then bring it at once, as an ordered
 * channel does after a lost packet. What is counted is what a person would notice: sound that does
 * not come out, a picture that stands, a speed that changes.
 */
import type { AudioConfig, VideoConfig } from '@dominevo/types/media-protocol'
import { vi } from 'vitest'
import { LiveSink } from '../live-sink'
import { SoundSink } from '../sound-sink'
import { fakeScreen } from './fake-media'
import { fakeSpeaker } from './fake-speaker'

const STEP_MS = 20
const PICTURE_MS = 40
/** One frame of 1024 samples at 16 kHz. */
const FRAME_MS = 64
/** Of a frame of the stream; silence that fills a hole has none. */
const REAL = 0xf000
/** What the hub sends of the past when a stream begins. */
const HISTORY_MS = 1_000

const h264: VideoConfig = {
  codec: 'h264',
  width: 320,
  height: 180,
  codecString: 'avc1.64000b',
  parameterSets: [Uint8Array.of(0x67, 0x64, 0, 0x0b, 1), Uint8Array.of(0x68, 1)],
}
const aac: AudioConfig = {
  codec: 'aac',
  channels: 1,
  sampleRate: 16_000,
  codecString: 'mp4a.40.2',
  specificConfig: Uint8Array.of(0x14, 0x08),
}

export interface Noticed {
  /** Stretches without sound of the stream, how long in all and at most. */
  readonly silences: number
  readonly silentMs: number
  readonly longestSilentMs: number
  /** The picture did not move. */
  readonly stoodMs: number
  /** Times the speed of the picture changed. */
  readonly speedChanges: number
}

const NOTHING: Noticed = {
  silences: 0,
  silentMs: 0,
  longestSilentMs: 0,
  stoodMs: 0,
  speedChanges: 0,
}

export interface LineScene {
  readonly live: LiveSink
  readonly sound: SoundSink
  /** The sound asks for a later picture. */
  readonly late: ReturnType<typeof vi.fn>
  readonly runs: (ms: number) => Promise<void>
  /** From now on nothing arrives for so long, and then all of it at once. */
  readonly holdsBack: (ms: number) => void
  /** Why the sound gave up. */
  readonly soundFailures: readonly string[]
  /** What was noticed since it was asked last. */
  readonly noticed: () => Noticed
  /** The playhead behind the newest picture that is here. */
  readonly lagMs: () => number
}

interface Sent {
  readonly at: number
  readonly deliver: () => void
}

export async function lineScene(): Promise<LineScene> {
  const screen = fakeScreen()
  const speaker = fakeSpeaker()
  const { video } = screen
  const live = new LiveSink(video, screen.choice, {
    shown: () => undefined,
    stalled: () => undefined,
    failed: (detail) => {
      throw new Error(`the picture failed: ${detail}`)
    },
  })
  const soundFailures: string[] = []
  const late = vi.fn((ms: number) => live.waitsForSound(ms))
  const sound = new SoundSink(
    speaker.audio,
    { ...fakeScreen().choice, api: 'managed' },
    () => live.moment,
    {
      heard: () => undefined,
      blocked: () => undefined,
      late,
      failed: (detail) => {
        soundFailures.push(detail)
      },
    },
  )
  screen.source().open()
  const feed = live.feed()
  feed.config(h264)
  sound.config(feed.part, aac)
  const end = (): number => {
    const buffered = screen.source().buffer?.buffered
    return buffered === undefined || buffered.length === 0 ? 0 : buffered.end(buffered.length - 1)
  }
  let clock = HISTORY_MS - STEP_MS
  let pictures = 0
  let frames = 0
  let heldUntil = 0
  let waiting: readonly Sent[] = []
  let seen = NOTHING
  let silentFor = 0
  let speed = 1
  let isDrawn = false
  const sends = (): void => {
    for (; pictures * PICTURE_MS <= clock; pictures += 1) {
      const timeMs = pictures * PICTURE_MS
      const keyframe = pictures % 50 === 0
      const burst = timeMs + PICTURE_MS < HISTORY_MS
      const picture = { timeMs, keyframe, burst, capturedAtMs: timeMs }
      const payload = Uint8Array.of(0, 0, 0, 1, 9)
      waiting = [...waiting, { at: timeMs, deliver: () => feed.picture({ ...picture, payload }) }]
    }
    for (; frames * FRAME_MS <= clock; frames += 1) {
      const timeMs = frames * FRAME_MS
      const mark = REAL | frames
      const payload = Uint8Array.of(mark >> 8, mark & 0xff)
      waiting = [...waiting, { at: timeMs, deliver: () => sound.frame(feed.part, timeMs, payload) }]
    }
    if (clock < heldUntil) return
    for (const { deliver } of waiting.toSorted((one, other) => one.at - other.at)) deliver()
    waiting = []
  }
  const plays = (): void => {
    const before = video.currentTime
    const isPlaying = !video.paused && isDrawn
    const next = isPlaying ? before + (STEP_MS * video.playbackRate) / 1000 : before
    if (end() > 0 && (!isDrawn || next !== before)) {
      isDrawn = true
      screen.draw(Math.min(end(), next))
    }
    const stood = video.currentTime === before ? STEP_MS : 0
    const movedMs = speaker.passes(STEP_MS)
    const isHeard = movedMs > STEP_MS / 2 && ((speaker.hears()?.mark ?? 0) & REAL) === REAL
    const ended = !isHeard || silentFor === 0 ? 0 : 1
    const longest = Math.max(seen.longestSilentMs, isHeard ? silentFor : silentFor + STEP_MS)
    silentFor = isHeard ? 0 : silentFor + STEP_MS
    const changed = video.playbackRate === speed ? 0 : 1
    speed = video.playbackRate
    seen = {
      silences: seen.silences + ended,
      silentMs: seen.silentMs + (isHeard ? 0 : STEP_MS),
      longestSilentMs: longest,
      stoodMs: seen.stoodMs + stood,
      speedChanges: seen.speedChanges + changed,
    }
  }
  return {
    live,
    sound,
    late,
    soundFailures,
    runs: async (ms) => {
      for (let passed = 0; passed < ms; passed += STEP_MS) {
        clock += STEP_MS
        sends()
        plays()
        await vi.advanceTimersByTimeAsync(STEP_MS)
      }
    },
    holdsBack: (ms) => {
      heldUntil = clock + ms
    },
    noticed: () => {
      const told = seen
      seen = NOTHING
      return told
    },
    lagMs: () => Math.round((end() - video.currentTime) * 1000),
  }
}
