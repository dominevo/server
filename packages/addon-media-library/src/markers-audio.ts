import { setImmediate as yieldToLoop } from 'node:timers/promises'

/** Fingerprint parameters, fixed: a stored marker is only comparable with ones made the same way. */
export const SAMPLE_RATE = 8000
const FRAME = 2048
const HOP = 512
const BANDS = 33
const LOW_HZ = 300
const HIGH_HZ = 3400
/** Fingerprint frames per second (hop 64 ms). */
export const FRAMES_PER_SEC = SAMPLE_RATE / HOP

/** A frame quieter than this carries no signal: it matches nothing. */
const QUIET_ENERGY = 1e-6
/** Longest matching run is searched on every shift of one episode against the other. */
export const MAX_BIT_ERROR_RATE = 0.36
export const MAX_GAP_SEC = 0.6
export const MIN_DENSITY = 0.55
/** An aligned run shorter than this is noise, whatever the acceptance rule later asks for. */
export const MIN_ALIGNED_SEC = 8
/**
 * The two copies of a tune are never further apart than this (a cold open is minutes, not a quarter hour),
 * so shifts beyond it are not scanned. Measured on random noise at the 45 min worst case (25% head = 675 s,
 * 10.5k frames): a pair took ~750 ms over every shift (tail window, 405 s: ~280 ms); with this cap ~500 ms and
 * ~215 ms. The scan yields to the event loop every few milliseconds either way.
 */
export const MAX_SHIFT_SEC = 300
/** Diagonals scanned between two yields to the event loop. */
const YIELD_EVERY_DIAGONALS = 256

export interface Fingerprint {
  /** One 32-bit hash per frame: the sign of the band-energy difference, across bands and across time. */
  readonly hashes: Int32Array
  /** Total energy per frame; a silent frame is excluded from alignment. */
  readonly loud: Float32Array
}

const hann = new Float64Array(FRAME).map(
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)),
)
const cosTable = new Float64Array(FRAME / 2).map((_, i) => Math.cos((2 * Math.PI * i) / FRAME))
const sinTable = new Float64Array(FRAME / 2).map((_, i) => -Math.sin((2 * Math.PI * i) / FRAME))
const reversed = new Uint16Array(FRAME).map((_, i) => {
  let out = 0
  for (let bit = 0; bit < Math.log2(FRAME); bit += 1)
    if (i & (1 << bit)) out |= 1 << (Math.log2(FRAME) - 1 - bit)
  return out
})
const bandEdges = new Int32Array(BANDS + 1).map((_, i) =>
  Math.round(LOW_HZ * Math.pow(HIGH_HZ / LOW_HZ, i / BANDS) * (FRAME / SAMPLE_RATE)),
)

function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < FRAME; i += 1) {
    const j = reversed[i] ?? 0
    if (j > i) {
      const tr = re[i] ?? 0
      re[i] = re[j] ?? 0
      re[j] = tr
      const ti = im[i] ?? 0
      im[i] = im[j] ?? 0
      im[j] = ti
    }
  }
  for (let size = 2; size <= FRAME; size <<= 1) {
    const half = size >> 1
    const step = FRAME / size
    for (let i = 0; i < FRAME; i += size) {
      for (let j = 0, k = 0; j < half; j += 1, k += step) {
        const a = i + j
        const b = a + half
        const c = cosTable[k] ?? 0
        const s = sinTable[k] ?? 0
        const tr = (re[b] ?? 0) * c - (im[b] ?? 0) * s
        const ti = (re[b] ?? 0) * s + (im[b] ?? 0) * c
        re[b] = (re[a] ?? 0) - tr
        im[b] = (im[a] ?? 0) - ti
        re[a] = (re[a] ?? 0) + tr
        im[a] = (im[a] ?? 0) + ti
      }
    }
  }
}

/** 33-band energy-difference hashes of 8 kHz mono PCM: window 2048, hop 64 ms. */
export function fingerprintOf(pcm: Int16Array): Fingerprint {
  const frames = Math.max(0, Math.floor((pcm.length - FRAME) / HOP) + 1)
  const hashes = new Int32Array(frames)
  const loud = new Float32Array(frames)
  let previous = new Float64Array(BANDS)
  let current = new Float64Array(BANDS)
  const re = new Float64Array(FRAME)
  const im = new Float64Array(FRAME)
  for (let frame = 0; frame < frames; frame += 1) {
    for (let i = 0; i < FRAME; i += 1) {
      re[i] = ((pcm[frame * HOP + i] ?? 0) * (hann[i] ?? 0)) / 32768
      im[i] = 0
    }
    fft(re, im)
    let total = 0
    for (let band = 0; band < BANDS; band += 1) {
      let energy = 0
      for (let k = bandEdges[band] ?? 0; k < (bandEdges[band + 1] ?? 0); k += 1)
        energy += (re[k] ?? 0) ** 2 + (im[k] ?? 0) ** 2
      current[band] = energy
      total += energy
    }
    loud[frame] = total
    let hash = 0
    if (frame > 0) {
      for (let bit = 0; bit < 32; bit += 1) {
        const now = (current[bit] ?? 0) - (current[bit + 1] ?? 0)
        const before = (previous[bit] ?? 0) - (previous[bit + 1] ?? 0)
        if (now - before > 0) hash |= 1 << bit
      }
    }
    hashes[frame] = hash
    ;[previous, current] = [current, previous]
  }
  return { hashes, loud }
}

function popcount(value: number): number {
  let x = value - ((value >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

/** A stretch of episode A that sounds like a stretch of episode B, in seconds from each window's start. */
export interface AlignedRun {
  readonly aStartSec: number
  readonly aEndSec: number
  readonly bStartSec: number
  readonly bEndSec: number
  readonly density: number
}

interface RunState {
  start: number
  last: number
  count: number
}

interface BestRun {
  a0: number
  a1: number
  b0: number
  b1: number
  span: number
  density: number
}

/**
 * The longest run of similar frames of `a` against `b` on any shift: matching frames are within the bit
 * error rate, gaps up to `MAX_GAP_SEC` are bridged, and the run must keep `MIN_DENSITY` of matching frames.
 * Yields to the event loop as it goes: the scan is quadratic.
 */
export async function alignFingerprints(
  a: Fingerprint,
  b: Fingerprint,
): Promise<AlignedRun | null> {
  const maxBits = Math.floor(MAX_BIT_ERROR_RATE * 32)
  const gapFrames = Math.round(MAX_GAP_SEC * FRAMES_PER_SEC)
  const minFrames = Math.round(MIN_ALIGNED_SEC * FRAMES_PER_SEC)
  const lenA = a.hashes.length
  const lenB = b.hashes.length
  const top: { best: BestRun | null } = { best: null }
  const maxShift = Math.round(MAX_SHIFT_SEC * FRAMES_PER_SEC)
  for (let shift = -Math.min(lenA, maxShift); shift <= Math.min(lenB, maxShift); shift += 1) {
    if (shift % YIELD_EVERY_DIAGONALS === 0) await yieldToLoop()
    const from = Math.max(0, -shift)
    const to = Math.min(lenA, lenB - shift)
    if (to - from < minFrames) continue
    const run: RunState = { start: -1, last: -1, count: 0 }
    const close = (): void => {
      if (run.start >= 0) {
        const span = run.last - run.start + 1
        const density = run.count / span
        if (
          span >= minFrames &&
          density >= MIN_DENSITY &&
          (top.best === null || span > top.best.span)
        ) {
          top.best = {
            a0: run.start,
            a1: run.last + 1,
            b0: run.start + shift,
            b1: run.last + 1 + shift,
            span,
            density,
          }
        }
      }
      run.start = -1
      run.count = 0
    }
    for (let i = from; i < to; i += 1) {
      const j = i + shift
      const matches =
        (a.loud[i] ?? 0) > QUIET_ENERGY &&
        (b.loud[j] ?? 0) > QUIET_ENERGY &&
        popcount((a.hashes[i] ?? 0) ^ (b.hashes[j] ?? 0)) <= maxBits
      if (matches) {
        if (run.start < 0) run.start = i
        run.last = i
        run.count += 1
      } else if (run.start >= 0 && i - run.last > gapFrames) close()
    }
    close()
  }
  const found = top.best
  if (found === null) return null
  return {
    aStartSec: found.a0 / FRAMES_PER_SEC,
    aEndSec: found.a1 / FRAMES_PER_SEC,
    bStartSec: found.b0 / FRAMES_PER_SEC,
    bEndSec: found.b1 / FRAMES_PER_SEC,
    density: found.density,
  }
}

export interface Consensus {
  readonly startSec: number
  readonly endSec: number
  /** How many neighbours' runs agree within the tolerance. */
  readonly votes: number
}

/** The largest cluster of runs whose start lies within `toleranceSec`, reduced to the median start and end. */
export function consensusOf(
  runs: readonly (AlignedRun | null)[],
  toleranceSec = 4,
): Consensus | null {
  const found = runs.filter((run): run is AlignedRun => run !== null)
  let cluster: AlignedRun[] = []
  for (const run of found) {
    const near = found.filter((other) => Math.abs(other.aStartSec - run.aStartSec) <= toleranceSec)
    if (near.length > cluster.length) cluster = near
  }
  if (cluster.length === 0) return null
  const median = (pick: (run: AlignedRun) => number): number => {
    const sorted = cluster.map(pick).toSorted((x, y) => x - y)
    return sorted[Math.floor(sorted.length / 2)] ?? 0
  }
  return {
    startSec: median((run) => run.aStartSec),
    endSec: median((run) => run.aEndSec),
    votes: cluster.length,
  }
}
