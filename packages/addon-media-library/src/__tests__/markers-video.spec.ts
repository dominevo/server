import { describe, expect, it } from 'vitest'
import { framesOf, videoWindowArgs } from '../markers-ffmpeg.js'
import type { MarkerFinding } from '../markers.js'
import {
  classifyFrame,
  createVideoCreditsDetector,
  creditsStartOf,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  frameFeatures,
  type FrameClass,
  type VideoFrame,
  type VideoWindowJob,
} from '../markers-video.js'
import { recordingLogger } from './helpers.js'

function blankFrame(level: number): Uint8Array {
  return new Uint8Array(FRAME_WIDTH * FRAME_HEIGHT * 3).fill(level)
}

function fillRect(
  rgb: Uint8Array,
  x: number,
  y: number,
  width: number,
  height: number,
  value: number,
): void {
  for (let row = y; row < y + height; row += 1)
    for (let col = x; col < x + width; col += 1)
      for (let channel = 0; channel < 3; channel += 1)
        rgb[(row * FRAME_WIDTH + col) * 3 + channel] = value
}

/** Rows of glyph-sized light blobs (6x9 px every 10 px) on a dark picture: what rolling credits look like. */
function textFrame(rows = [40, 90, 140]): Uint8Array {
  const rgb = blankFrame(20)
  for (const y of rows) for (let x = 30; x < 330; x += 10) fillRect(rgb, x, y, 6, 9, 230)
  return rgb
}

const classOf = (rgb: Uint8Array): FrameClass => classifyFrame(frameFeatures(rgb))

describe('what a credits frame looks like', () => {
  it('light text rows on a dark picture are text', () => {
    expect(classOf(textFrame())).toBe('T')
  })

  it('a dark scene with a few scattered specks is not text', () => {
    const rgb = blankFrame(20)
    for (const [x, y] of [
      [40, 30],
      [200, 77],
      [310, 150],
      [120, 190],
      [260, 20],
    ] as const)
      fillRect(rgb, x, y, 7, 9, 230)
    expect(classOf(rgb)).toBe('O')
  })

  it('a single row is not enough: two lines are needed', () => {
    expect(classOf(textFrame([60]))).toBe('O')
  })

  it('a bright frame is not text, whatever it holds', () => {
    const rgb = blankFrame(190)
    for (const y of [40, 90, 140]) for (let x = 30; x < 330; x += 10) fillRect(rgb, x, y, 6, 9, 255)
    expect(classOf(rgb)).toBe('O')
  })

  it('a coloured picture is not text', () => {
    const rgb = textFrame()
    for (let p = 0; p < rgb.length; p += 3) rgb[p] = Math.min(255, (rgb[p] ?? 0) + 90)
    expect(classOf(rgb)).toBe('O')
  })

  it('a black frame is blank', () => {
    expect(classOf(blankFrame(2))).toBe('B')
  })
})

const classes = (spec: string): FrameClass[] =>
  [...spec].map((letter) => (letter === 'T' || letter === 'B' ? letter : 'O'))
/** One frame every 5 s from `first`. */
const every5 = (count: number, first = 0): number[] =>
  Array.from({ length: count }, (_, i) => first + i * 5)

describe('where the credits start', () => {
  it('is the first text frame of the last long run', () => {
    // run one: 100-140 s; a scene; run two: 400-440 s
    const times = every5(90)
    const spec = Array.from({ length: 90 }, (_, i) =>
      i >= 20 && i <= 28 ? 'T' : i >= 80 && i <= 88 ? 'T' : 'O',
    ).join('')
    expect(creditsStartOf(times, classes(spec))).toBe(400)
  })

  it('is nothing when the run is shorter than 25 s or has under 4 text frames', () => {
    const times = every5(30)
    const short = Array.from({ length: 30 }, (_, i) => (i >= 10 && i <= 14 ? 'T' : 'O')).join('')
    expect(creditsStartOf(times, classes(short))).toBeNull()
    const sparse = Array.from({ length: 30 }, (_, i) => (i === 10 || i === 18 ? 'T' : 'B')).join('')
    expect(creditsStartOf(times, classes(sparse))).toBeNull()
  })

  it('bridges blank frames freely, other frames only up to 20 s in a gap', () => {
    const times = every5(30)
    const blankGap = `${'T'.repeat(5)}${'B'.repeat(10)}${'T'.repeat(5)}${'B'.repeat(10)}`
    expect(creditsStartOf(times, classes(blankGap))).toBe(0)
    // a 15 s other gap is bridged, a 30 s one splits the run in two short halves
    const bridged = `TTTOOOTTT${'B'.repeat(20)}`
    expect(creditsStartOf(times, classes(bridged))).toBe(0)
    const split = `TTTOOOOOOOTTT${'B'.repeat(20)}`
    expect(creditsStartOf(times, classes(split))).toBeNull()
  })

  it('does not join text frames more than 80 s apart', () => {
    const times = [0, 10, 20, 30, 40, 200, 210, 220, 230, 240]
    expect(creditsStartOf(times, classes('TTTTTBBBBB'))).toBe(0)
    expect(creditsStartOf([0, 10, 20, 30, 40, 200], classes('TTTTTT'))).toBe(0)
    expect(creditsStartOf([0, 10, 20, 110, 120, 130], classes('TTTTTT'))).toBeNull()
  })

  it('is nothing for an episode with no text frame', () => {
    expect(creditsStartOf(every5(20), classes('O'.repeat(20)))).toBeNull()
  })
})

describe('the video credits detector', () => {
  const DURATION = 2400
  const TAIL_START = 2040
  const episode = (n: number) => ({
    itemId: `s:e:${n}`,
    path: `/tv/e${n}.mkv`,
    durationSec: DURATION,
    audioOrdinal: 0,
  })
  const input = (count: number) => ({
    seriesId: 's',
    seasonNumber: 1,
    episodes: Array.from({ length: count }, (_, i) => episode(i + 1)),
  })

  /** Credits text from `creditsAt`; before it, a lit scene. Keyframes every 5 s, dense frames per the job. */
  function reader(creditsAt: number | null, jobs: VideoWindowJob[] = []) {
    return async (job: VideoWindowJob): Promise<readonly VideoFrame[]> => {
      jobs.push(job)
      const step = job.sampling.kind === 'keyframes' ? 5 : 1 / job.sampling.fps
      const frames: VideoFrame[] = []
      for (let t = job.startSec; t < job.startSec + job.durationSec; t += step) {
        const text = creditsAt !== null && t >= creditsAt
        frames.push({ timeSec: t, rgb: text ? textFrame() : blankFrame(140) })
      }
      return frames
    }
  }

  const none = new Map<string, MarkerFinding>()

  it('finds the start of the credits, refined with a dense look before the first keyframe', async () => {
    const jobs: VideoWindowJob[] = []
    const detector = createVideoCreditsDetector({
      read: reader(2203, jobs),
      logger: recordingLogger(),
    })
    const found = await detector.detect(input(1), none)
    // the first keyframe in the text is 2205; the dense look finds the real first text frame at 2203
    expect(found.get('s:e:1')).toEqual({ intro: null, credits: { startSec: 2203 } })
    expect(jobs[0]).toMatchObject({ startSec: TAIL_START, sampling: { kind: 'keyframes' } })
    expect(jobs[1]).toMatchObject({ startSec: 2185, sampling: { kind: 'fps', fps: 2 } })
  })

  it('has no marker for an episode with no credits text', async () => {
    const detector = createVideoCreditsDetector({ read: reader(null), logger: recordingLogger() })
    expect((await detector.detect(input(1), none)).get('s:e:1')).toEqual({
      intro: null,
      credits: null,
    })
  })

  it('does not read an episode whose ending an earlier detector found', async () => {
    const jobs: VideoWindowJob[] = []
    const detector = createVideoCreditsDetector({
      read: reader(2203, jobs),
      logger: recordingLogger(),
    })
    const prior = new Map<string, MarkerFinding>([
      ['s:e:1', { intro: null, credits: { startSec: 2100 } }],
    ])
    const found = await detector.detect(input(2), prior)
    expect(found.has('s:e:1')).toBe(false)
    expect(found.get('s:e:2')?.credits?.startSec).toBe(2203)
    expect(jobs.every((job) => job.inputPath === '/tv/e2.mkv')).toBe(true)
  })

  it('fails when the picture cannot be read, so nothing is stored as "no credits"', async () => {
    const logger = recordingLogger()
    const detector = createVideoCreditsDetector({
      read: async () => {
        throw new Error('nas is gone')
      },
      logger,
    })
    await expect(detector.detect(input(1), none)).rejects.toThrow('unreadable')
    expect(logger.lines[0]?.tags).toMatchObject({ seriesId: 's', season: 1, itemId: 's:e:1' })
  })
})

describe('the ffmpeg door for pictures', () => {
  it('reads only keyframes of the tail, scaled, at low cost', () => {
    const args = videoWindowArgs({
      inputPath: '/tv/a.mkv',
      startSec: 2040,
      durationSec: 360,
      sampling: { kind: 'keyframes' },
    }).join(' ')
    expect(args).toContain('-skip_frame nokey -ss 2040.00 -t 360.00 -i file:/tv/a.mkv')
    expect(args).toContain('scale=384:216:flags=area,showinfo')
    expect(args).toContain('-pix_fmt rgb24 pipe:1')
  })

  it('a dense look samples at a fixed rate and decodes every frame', () => {
    const args = videoWindowArgs({
      inputPath: '/tv/a.mkv',
      startSec: 10,
      durationSec: 20,
      sampling: { kind: 'fps', fps: 2 },
    }).join(' ')
    expect(args).not.toContain('-skip_frame')
    expect(args).toContain('fps=2,scale=384:216')
  })

  it('pairs each frame with its showinfo time, offset by the window start', () => {
    const size = FRAME_WIDTH * FRAME_HEIGHT * 3
    const frames = framesOf(
      Buffer.alloc(size * 2),
      'n:0 pts:0 pts_time:0 x\nn:1 pts:9 pts_time:4.5 y',
      100,
    )
    expect(frames.map((frame) => frame.timeSec)).toEqual([100, 104.5])
    expect(frames[1]?.rgb.length).toBe(size)
  })
})
