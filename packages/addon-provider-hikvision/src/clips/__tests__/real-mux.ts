/** What the specs that run a real ffmpeg share: pictures to feed it, and what came out by track. */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

function findFfmpeg(): string | null {
  const from = createRequire(import.meta.url)
  for (const base of from.resolve.paths('node-av') ?? []) {
    const file = join(base, 'node-av', 'binary', 'ffmpeg')
    if (existsSync(file)) return file
  }
  return null
}
export const FFMPEG = findFfmpeg()

/** Pictures of a real encoder, one access unit each, big enough to fill ffmpeg's input probe. */
export function pictures(ffmpeg: string, fps: number, seconds: number): readonly Buffer[] {
  const made = spawnSync(
    ffmpeg,
    [
      ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
      `testsrc2=s=1280x720:r=${String(fps)}:d=${String(seconds)},noise=alls=40:allf=t`,
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-bf', '0', '-b:v', '6M'],
      ...['-pix_fmt', 'yuv420p', '-bsf:v', 'h264_metadata=aud=insert', '-f', 'h264', 'pipe:1'],
    ],
    { maxBuffer: 256 * 1024 * 1024 },
  )
  if (made.status !== 0) throw new Error(`no test pictures: ${made.stderr.toString()}`)
  const AUD = Buffer.from([0, 0, 0, 1, 9])
  const starts: number[] = []
  for (let at = made.stdout.indexOf(AUD); at !== -1; at = made.stdout.indexOf(AUD, at + 5)) {
    starts.push(at)
  }
  return starts.map((at, index) => made.stdout.subarray(at, starts[index + 1]))
}

interface Box {
  readonly type: string
  readonly body: Buffer
}

function boxes(bytes: Buffer): readonly Box[] {
  const found: Box[] = []
  for (let at = 0; at + 8 <= bytes.length; ) {
    const size = bytes.readUInt32BE(at)
    if (size < 8 || at + size > bytes.length) break
    found.push({
      type: bytes.toString('latin1', at + 4, at + 8),
      body: bytes.subarray(at + 8, at + size),
    })
    at += size
  }
  return found
}

export interface TrackOut {
  readonly samples: number
  /** On the clock of its track. */
  readonly ticks: number
}

/** The length of one run of samples: each names its own, or all have the one of the fragment. */
function ticksOf(trun: Buffer, defaultTicks: number): number {
  const flags = trun.readUIntBE(1, 3)
  const samples = trun.readUInt32BE(4)
  if ((flags & 0x100) === 0) return samples * defaultTicks
  const first = 8 + ((flags & 0x1) === 0 ? 0 : 4) + ((flags & 0x4) === 0 ? 0 : 4)
  const each = [0x100, 0x200, 0x400, 0x800].filter((bit) => (flags & bit) !== 0).length * 4
  return Array.from({ length: samples }, (_, n) => trun.readUInt32BE(first + n * each)).reduce(
    (sum, ticks) => sum + ticks,
    0,
  )
}

function defaultTicksOf(tfhd: Buffer): number {
  const flags = tfhd.readUIntBE(1, 3)
  if ((flags & 0x8) === 0) return 0
  return tfhd.readUInt32BE(8 + ((flags & 0x1) === 0 ? 0 : 8) + ((flags & 0x2) === 0 ? 0 : 4))
}

/** What the whole fragments of an fMP4 hold, by track. */
export function tracksOut(bytes: Buffer): ReadonlyMap<number, TrackOut> {
  const found = new Map<number, TrackOut>()
  for (const moof of boxes(bytes).filter((box) => box.type === 'moof')) {
    for (const traf of boxes(moof.body).filter((box) => box.type === 'traf')) {
      const parts = boxes(traf.body)
      const tfhd = parts.find((box) => box.type === 'tfhd')?.body
      if (tfhd === undefined) continue
      const track = tfhd.readUInt32BE(4)
      for (const { body } of parts.filter((box) => box.type === 'trun')) {
        const { samples, ticks } = found.get(track) ?? { samples: 0, ticks: 0 }
        found.set(track, {
          samples: samples + body.readUInt32BE(4),
          ticks: ticks + ticksOf(body, defaultTicksOf(tfhd)),
        })
      }
    }
  }
  return found
}
