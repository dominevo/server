/**
 * Pictures do not wait for sound that does not come.
 *
 * The mux reads its two inputs by their stamps, so an input that stops holds the other one. The whole
 * producer runs here against a real ffmpeg, and the replay leaves sound out as a camera or its network does.
 */
import { spawn } from 'node:child_process'
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'

import type { HikvisionClipRow } from '../clip-catalog.js'
import { createClipStreamProducer } from '../clip-stream.js'
import type { RtspReplayEnd, RtspReplayHandlers } from '../rtsp/rtsp-replay-session.js'
import { FFMPEG, pictures, tracksOut } from './real-mux.js'

const quiet = (): void => {}
const warnings: string[] = []
const logger: IScopedLogger = {
  ...{ info: quiet, error: quiet, debug: quiet },
  warn: (message: string) => void warnings.push(message),
  child: () => logger,
  withTags: () => logger,
}

const FPS = 12.5
const MEDIA_S = 12
const PACE = 4
const SAMPLES = 320
const FRAMES = (MEDIA_S * 8_000) / SAMPLES
/** The clock of the sound passes its end in every one of these. */
const FIRST_TIMESTAMP = 2 ** 32 - 40 * SAMPLES

const ROW: HikvisionClipRow = {
  clipKey: 'b'.repeat(40),
  trackId: 101,
  fileName: 'ch01_1',
  startMs: 1_790_000_000_000,
  endMs: 1_790_000_000_000 + MEDIA_S * 1_000,
  playbackPath: '/Streaming/tracks/101/',
  sizeBytes: 1,
  recordTypes: ['motion'],
}

interface Watched {
  readonly outcome: string
  /** The farthest the pictures that left the mux were behind the ones that went in, in seconds of the clip. */
  readonly worstLagS: number
  readonly lastLagS: number
  readonly picturesS: number
  readonly soundS: number
  /** Seconds of sound that had left when the clip was half over. */
  readonly soundAtHalfS: number
}

/** Plays a clip whose sound packet `n` (40 ms each) comes only where `comes(n)`, `behind(n)` samples back. */
async function watch(
  ffmpeg: string,
  comes: (n: number) => boolean,
  behind: (n: number) => number = () => 0,
): Promise<Watched> {
  const units = pictures(ffmpeg, FPS, MEDIA_S)
  const out: Buffer[] = []
  const to: { handlers?: RtspReplayHandlers } = {}
  let end: (end: RtspReplayEnd) => void = () => {}
  const ended = new Promise<RtspReplayEnd>((resolve) => {
    end = resolve
  })
  const run = createClipStreamProducer({
    logger,
    resolveFfmpeg: async () => ffmpeg,
    spawnMux: (args) => spawn(ffmpeg, [...args], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }),
    openReplay: async (_target, given) => {
      to.handlers = given
      return {
        ended,
        video: {
          ...{ kind: 'video', codec: 'h264', payloadType: 96, clockRate: 90_000 },
          ...{ control: 'trackID=1', parameterSets: [] },
        },
        hasAudio: true,
        close: async () => {},
      }
    },
  }).stream({
    camera: { deviceId: 7, host: '203.0.113.1', username: 'u', password: 'p' },
    row: ROW,
    audio: 'pcmu',
    sink: {
      ...{
        begin: () => {},
        onceDrain: () => {},
        onceClose: () => {},
        end: () => {},
        destroy: () => {},
      },
      write: (chunk) => {
        out.push(chunk)
        return true
      },
    },
  })
  await new Promise((resolve) => setTimeout(resolve, 5))
  const leftS = (): { pictures: number; sound: number } => {
    const tracks = tracksOut(Buffer.concat(out))
    return {
      pictures: (tracks.get(1)?.samples ?? 0) / FPS,
      sound: (tracks.get(2)?.ticks ?? 0) / 8_000,
    }
  }
  const frame = Buffer.alloc(SAMPLES, 0x55)
  const startedAt = performance.now()
  let [picture, sound, worstLagS, lastLagS, soundAtHalfS] = [0, 0, 0, 0, 0]
  while (picture < units.length) {
    const mediaS = ((performance.now() - startedAt) / 1_000) * PACE
    for (; picture < units.length && picture / FPS <= mediaS; picture += 1) {
      to.handlers?.onVideo({
        bytes: units[picture] ?? Buffer.alloc(0),
        keyframe: picture % 50 === 0,
        timestamp: picture * 7_200,
      })
    }
    for (; sound < FRAMES && (sound * SAMPLES) / 8_000 <= mediaS; sound += 1) {
      const timestamp = (FIRST_TIMESTAMP + sound * SAMPLES - behind(sound)) % 2 ** 32
      if (comes(sound)) to.handlers?.onAudio?.(frame, timestamp)
    }
    const left = leftS()
    lastLagS = picture / FPS - left.pictures
    // The encoder and the fragment have to start first.
    if (mediaS > 3) worstLagS = Math.max(worstLagS, lastLagS)
    if (mediaS <= MEDIA_S / 2) soundAtHalfS = left.sound
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  end({ kind: 'complete', deliveredMs: MEDIA_S * 1_000 })
  const { kind } = await run
  const whole = leftS()
  return {
    ...{ outcome: kind, worstLagS, lastLagS, soundAtHalfS },
    ...{ picturesS: whole.pictures, soundS: whole.sound },
  }
}

/** A fragment is 0.5 s, the wait for sound 0.5 s, and the rest is the clock of this test at 4x. */
const LAG_S = 2.2

describe.skipIf(FFMPEG === null)('a clip whose sound has holes, through the real mux', () => {
  it.each<{ name: string; comes: (n: number) => boolean }>([
    { name: 'comes without a hole', comes: () => true },
    { name: 'stops at 3 s and never comes back', comes: (n) => n < 75 },
    { name: 'is away from 3 s to 6 s', comes: (n) => n < 75 || n >= 150 },
    { name: 'loses one packet in twenty', comes: (n) => n % 20 !== 13 },
    { name: 'begins 3 s after the pictures', comes: (n) => n >= 75 },
    { name: 'is announced and never comes', comes: () => false },
  ])('the pictures go on, and the sound stays with them: it $name', async ({ comes }) => {
    const seen = await watch(FFMPEG ?? '', comes)
    expect(seen.outcome).toBe('served')
    expect(seen.worstLagS).toBeLessThan(LAG_S)
    expect(seen.lastLagS).toBeLessThan(LAG_S)
    expect(seen.picturesS).toBe(MEDIA_S)
    expect(seen.soundS).toBeGreaterThan(MEDIA_S - 0.3)
    expect(seen.soundS).toBeLessThan(MEDIA_S + 0.3)
    expect(seen.soundAtHalfS).toBeGreaterThan(MEDIA_S / 2 - LAG_S - 0.5)
  }, 30_000)

  it('a clock that goes back twice: the pictures go on, and one line says that the sound was moved', async () => {
    warnings.length = 0
    const behind = (n: number): number => (n < 75 ? 0 : n < 175 ? 16_000 : 32_000)
    const seen = await watch(FFMPEG ?? '', () => true, behind)
    expect(seen.outcome).toBe('served')
    expect(seen.worstLagS).toBeLessThan(LAG_S)
    expect(seen.picturesS).toBe(MEDIA_S)
    expect(Math.abs(seen.soundS - MEDIA_S)).toBeLessThan(0.3)
    expect(warnings).toEqual(['videoclips: the sound of a clip was re-aligned with its pictures'])
  }, 30_000)
})
