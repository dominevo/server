import { setImmediate as yieldToLoop } from 'node:timers/promises'
import type { IScopedLogger } from '@dominevo/types'
import {
  NO_MARKERS,
  PartialDetectionError,
  TAIL_FRACTION,
  type MarkerDetector,
  type MarkerEpisode,
  type MarkerFinding,
} from './markers.js'

/** Frames are read at this size: enough for rows of credits text, cheap to scan. */
export const FRAME_WIDTH = 384
export const FRAME_HEIGHT = 216

export interface VideoFrame {
  /** Seconds into the episode. */
  readonly timeSec: number
  /** `FRAME_WIDTH * FRAME_HEIGHT * 3` bytes, rgb24. */
  readonly rgb: Uint8Array
}

export interface VideoWindowJob {
  readonly inputPath: string
  readonly startSec: number
  readonly durationSec: number
  /** Decode only keyframes (cheap, a few per minute), or every frame at `fps`. */
  readonly sampling: { readonly kind: 'keyframes' } | { readonly kind: 'fps'; readonly fps: number }
}

/** The swappable door: ffmpeg in production, synthetic frames in a spec. */
export type VideoFrameReader = (job: VideoWindowJob) => Promise<readonly VideoFrame[]>

/** What makes a frame look like rolling credits: light text rows on a dark, colourless picture. */
export const CREDITS_FRAME = {
  brightOverMedian: 45,
  brightFloor: 85,
  blobHeightMin: 3,
  blobHeightMax: 18,
  blobWidthMax: 22,
  blobAreaMin: 3,
  lineBlobsMin: 4,
  linesMin: 2,
  lineRowTolerance: 2.5,
  medianMax: 60,
  chromaMax: 0.08,
  brightFractionMax: 0.2,
  blankMean: 12,
  blankP99: 60,
} as const

/** How text frames join into one run of credits. */
export const CREDITS_RUN = {
  /** Time of other (neither text nor blank) frames tolerated in one gap. */
  maxOtherGapSec: 20,
  /** Longest stretch between two text frames of one run (blank frames bridge it). */
  maxSpanSec: 80,
  minRunSec: 25,
  minTextFrames: 4,
  /** How far before the first text keyframe the dense look goes. */
  refineSec: 20,
  refineFps: 2,
} as const

export interface FrameFeatures {
  readonly mean: number
  readonly median: number
  readonly p99: number
  readonly chroma: number
  readonly brightFraction: number
  readonly textLines: number
}

/** `T` text on dark, `B` blank, `O` anything else. */
export type FrameClass = 'T' | 'B' | 'O'

export function frameFeatures(rgb: Uint8Array): FrameFeatures {
  const W = FRAME_WIDTH
  const H = FRAME_HEIGHT
  const N = W * H
  const luma = new Float32Array(N)
  let sumLuma = 0
  let sumChroma = 0
  for (let p = 0; p < N; p += 1) {
    const r = rgb[p * 3] ?? 0
    const g = rgb[p * 3 + 1] ?? 0
    const b = rgb[p * 3 + 2] ?? 0
    const y = 0.299 * r + 0.587 * g + 0.114 * b
    luma[p] = y
    sumLuma += y
    sumChroma += (Math.max(r, g, b) - Math.min(r, g, b)) / 255
  }
  const sorted = luma.toSorted()
  const median = sorted[N >> 1] ?? 0
  const p99 = sorted[Math.floor(N * 0.99)] ?? 0
  const threshold = Math.max(median + CREDITS_FRAME.brightOverMedian, CREDITS_FRAME.brightFloor)
  const bright = new Uint8Array(N)
  let brightCount = 0
  for (let p = 0; p < N; p += 1) {
    if ((luma[p] ?? 0) > threshold) {
      bright[p] = 1
      brightCount += 1
    }
  }
  return {
    mean: sumLuma / N,
    median,
    p99,
    chroma: sumChroma / N,
    brightFraction: brightCount / N,
    textLines: countTextLines(bright, W, H),
  }
}

interface Blob {
  readonly cy: number
  readonly height: number
  readonly x: number
}

/** Connected bright blobs the size of a glyph. */
function glyphBlobs(bright: Uint8Array, W: number, H: number): Blob[] {
  const seen = new Uint8Array(bright.length)
  const blobs: Blob[] = []
  const stack: number[] = []
  for (let start = 0; start < bright.length; start += 1) {
    if (bright[start] === 0 || seen[start] === 1) continue
    let x0 = W
    let x1 = 0
    let y0 = H
    let y1 = 0
    let area = 0
    stack.push(start)
    seen[start] = 1
    for (let q = stack.pop(); q !== undefined; q = stack.pop()) {
      area += 1
      const x = q % W
      const y = (q / W) | 0
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
      const neighbours = [
        x > 0 ? q - 1 : -1,
        x < W - 1 ? q + 1 : -1,
        y > 0 ? q - W : -1,
        y < H - 1 ? q + W : -1,
      ]
      for (const n of neighbours) {
        if (n >= 0 && bright[n] === 1 && seen[n] === 0) {
          seen[n] = 1
          stack.push(n)
        }
      }
    }
    const width = x1 - x0 + 1
    const height = y1 - y0 + 1
    if (
      height >= CREDITS_FRAME.blobHeightMin &&
      height <= CREDITS_FRAME.blobHeightMax &&
      width <= CREDITS_FRAME.blobWidthMax &&
      area >= CREDITS_FRAME.blobAreaMin
    )
      blobs.push({ cy: (y0 + y1) / 2, height, x: x0 })
  }
  return blobs
}

/** Rows of at least `lineBlobsMin` similar-height glyph blobs at distinct x, within a row tolerance. */
function countTextLines(bright: Uint8Array, W: number, H: number): number {
  const blobs = glyphBlobs(bright, W, H).toSorted((a, b) => a.cy - b.cy)
  let lines = 0
  for (let from = 0; from < blobs.length; ) {
    const first = blobs[from]
    if (first === undefined) break
    let to = from
    while ((blobs[to + 1]?.cy ?? Infinity) - first.cy <= CREDITS_FRAME.lineRowTolerance) to += 1
    const group = blobs.slice(from, to + 1)
    const heights = group.map((blob) => blob.height).toSorted((a, b) => a - b)
    const middle = heights[heights.length >> 1] ?? 0
    const alike = group.filter(
      (blob) => Math.abs(blob.height - middle) <= Math.max(2, middle * 0.5),
    )
    const columns = new Set(alike.map((blob) => blob.x))
    if (alike.length >= CREDITS_FRAME.lineBlobsMin && columns.size >= CREDITS_FRAME.lineBlobsMin)
      lines += 1
    from = to + 1
  }
  return lines
}

export function classifyFrame(features: FrameFeatures): FrameClass {
  if (
    features.median < CREDITS_FRAME.medianMax &&
    features.chroma < CREDITS_FRAME.chromaMax &&
    features.brightFraction < CREDITS_FRAME.brightFractionMax &&
    features.textLines >= CREDITS_FRAME.linesMin
  )
    return 'T'
  if (features.mean < CREDITS_FRAME.blankMean && features.p99 < CREDITS_FRAME.blankP99) return 'B'
  return 'O'
}

interface TextRun {
  first: number
  last: number
  count: number
}

/**
 * Where the credits begin: the first text frame of the LAST run of text frames that lasts long enough.
 * Blank frames bridge a gap freely; other frames bridge up to `maxOtherGapSec` in all; a gap between two text
 * frames is at most `maxSpanSec`. `null` when no run qualifies.
 */
export function creditsStartOf(
  times: readonly number[],
  classes: readonly FrameClass[],
): number | null {
  const runs: TextRun[] = []
  let current: TextRun | null = null
  let otherSec = 0
  for (const [i, time] of times.entries()) {
    const kind = classes[i]
    if (kind === 'T') {
      if (
        current !== null &&
        otherSec <= CREDITS_RUN.maxOtherGapSec &&
        time - current.last <= CREDITS_RUN.maxSpanSec
      ) {
        current.last = time
        current.count += 1
      } else {
        current = { first: time, last: time, count: 1 }
        runs.push(current)
      }
      otherSec = 0
    } else if (kind === 'O' && current !== null) {
      otherSec += (times[i + 1] ?? time + 10) - time
    }
  }
  const long = runs.filter(
    (run) =>
      run.last - run.first >= CREDITS_RUN.minRunSec && run.count >= CREDITS_RUN.minTextFrames,
  )
  return long.at(-1)?.first ?? null
}

/** Frames per event-loop yield: each frame is a full-picture scan. */
const FRAMES_PER_YIELD = 4

async function classifyAll(frames: readonly VideoFrame[]): Promise<FrameClass[]> {
  const out: FrameClass[] = []
  for (const [i, frame] of frames.entries()) {
    if (i % FRAMES_PER_YIELD === 0) await yieldToLoop()
    out.push(classifyFrame(frameFeatures(frame.rgb)))
  }
  return out
}

function round1(seconds: number): number {
  return Math.round(seconds * 10) / 10
}

/**
 * Credits from the picture: rolling text on a dark screen near the end of the episode. It works one
 * episode at a time (no season consensus) and only for episodes an earlier detector left without credits.
 */
export function createVideoCreditsDetector(deps: {
  readonly read: VideoFrameReader
  readonly logger: IScopedLogger
}): MarkerDetector {
  const { read, logger } = deps

  async function creditsOf(episode: MarkerEpisode): Promise<number | null> {
    const tailStartSec = episode.durationSec * (1 - TAIL_FRACTION)
    const keyframes = await read({
      inputPath: episode.path,
      startSec: tailStartSec,
      durationSec: episode.durationSec - tailStartSec,
      sampling: { kind: 'keyframes' },
    })
    if (keyframes.length === 0) throw new Error('ffmpeg answered no keyframe')
    const classes = await classifyAll(keyframes)
    const start = creditsStartOf(
      keyframes.map((frame) => frame.timeSec),
      classes,
    )
    if (start === null) return null
    // The keyframes are seconds apart: look densely just before the first one for the real first text frame.
    const from = Math.max(0, start - CREDITS_RUN.refineSec)
    const dense = await read({
      inputPath: episode.path,
      startSec: from,
      durationSec: start - from,
      sampling: { kind: 'fps', fps: CREDITS_RUN.refineFps },
    })
    const denseClasses = await classifyAll(dense)
    const firstText = dense.find((_, i) => denseClasses[i] === 'T')
    return round1(firstText === undefined ? start : Math.min(start, firstText.timeSec))
  }

  return {
    id: 'video-credits',
    perEpisode: true,
    async detect(input, prior) {
      const found = new Map<string, MarkerFinding>()
      const unreadable: string[] = []
      for (const episode of input.episodes) {
        if ((prior.get(episode.itemId) ?? NO_MARKERS).credits !== null) continue
        try {
          const startSec = await creditsOf(episode)
          found.set(
            episode.itemId,
            startSec === null ? NO_MARKERS : { intro: null, credits: { startSec } },
          )
        } catch (error) {
          unreadable.push(episode.itemId)
          logger.warn('markers: the picture of an episode could not be read', {
            tags: { seriesId: input.seriesId, season: input.seasonNumber, itemId: episode.itemId },
            meta: { reason: error instanceof Error ? error.message : String(error) },
          })
        }
      }
      if (unreadable.length > 0)
        throw new PartialDetectionError(
          `${unreadable.length} episodes' picture unreadable`,
          found,
          unreadable,
        )
      return found
    },
  }
}
