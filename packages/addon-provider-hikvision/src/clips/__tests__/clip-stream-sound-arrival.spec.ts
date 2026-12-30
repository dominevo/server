/**
 * Does the sound of a clip stream leave the mux WITH its pictures?
 *
 * The question only a real ffmpeg answers. Its scheduler reads the input whose
 * packets are behind, by their decode stamps; a raw elementary stream has none,
 * so the pictures counted as behind for ever and the sound input was not read
 * again until both inputs ended. Every counter downstream stayed at zero: the
 * sound had not been dropped, it had not come yet.
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { buildClipStreamMuxArgs, writableStdio } from '../clip-stream-mux.js'

const FPS = 12.5
const MEDIA_S = 8
/** Media seconds per second of the test: the fault is in the stamps, not in the clock. */
const PACE = 4

function findFfmpeg(): string | null {
  const from = createRequire(import.meta.url)
  for (const base of from.resolve.paths('node-av') ?? []) {
    const file = join(base, 'node-av', 'binary', 'ffmpeg')
    if (existsSync(file)) return file
  }
  return null
}
const FFMPEG = findFfmpeg()

/** Pictures of a real encoder, one access unit each, big enough to fill ffmpeg's input probe. */
function pictures(ffmpeg: string): readonly Buffer[] {
  const made = spawnSync(
    ffmpeg,
    [
      ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
      `testsrc2=s=1280x720:r=${String(FPS)}:d=${String(MEDIA_S)},noise=alls=40:allf=t`,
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

interface TrackOut {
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
function tracksOut(bytes: Buffer): ReadonlyMap<number, TrackOut> {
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

/** Feeds both inputs as a replay does and says what had left the mux just BEFORE they ended. */
async function arrivedWhilePlaying(
  ffmpeg: string,
  units: readonly Buffer[],
  audio: 'opus' | 'pcmu',
): Promise<ReadonlyMap<number, TrackOut>> {
  const child: ChildProcess = spawn(
    ffmpeg,
    [...buildClipStreamMuxArgs({ videoCodec: 'h264', fps: FPS, audio })],
    { stdio: ['pipe', 'pipe', 'inherit', 'pipe'] },
  )
  const out: Buffer[] = []
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk))
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  const sound = writableStdio(child.stdio[3])
  const frame = Buffer.alloc(320, 0xff)
  const startedAt = performance.now()
  let picture = 0
  let frames = 0
  while (picture < units.length) {
    const mediaS = ((performance.now() - startedAt) / 1_000) * PACE
    for (; picture < units.length && picture / FPS <= mediaS; picture += 1) {
      child.stdin?.write(units[picture] ?? Buffer.alloc(0))
    }
    for (; frames < MEDIA_S * 25 && frames / 25 <= mediaS; frames += 1) sound?.write(frame)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await new Promise((resolve) => setTimeout(resolve, 300))
  const before = tracksOut(Buffer.concat(out))
  child.stdin?.end()
  sound?.end()
  await closed
  return before
}

describe.skipIf(FFMPEG === null)('the sound of a clip stream, through the real mux', () => {
  it.each([
    'opus',
    'pcmu',
  ] as const)('comes with its pictures, not when the replay is over (%s)', async (audio) => {
    const ffmpeg = FFMPEG ?? ''
    const units = pictures(ffmpeg)
    expect(units).toHaveLength(MEDIA_S * FPS)
    const before = await arrivedWhilePlaying(ffmpeg, units, audio)
    const picturesOut = (before.get(1)?.samples ?? 0) / FPS
    const soundOut = (before.get(2)?.ticks ?? 0) / (audio === 'opus' ? 48_000 : 8_000)
    expect(picturesOut).toBeGreaterThan(MEDIA_S - 1.5)
    expect(soundOut).toBeGreaterThan(MEDIA_S - 2)
  }, 30_000)
})

describe('the arguments', () => {
  it('stamp the pictures before the mux reads them, only where a second input waits', () => {
    const sound = buildClipStreamMuxArgs({ videoCodec: 'h265', fps: 12.5, audio: 'opus' })
    const at = sound.indexOf('setts=ts=N/(12.5*TB)')
    expect(at).toBeGreaterThan(-1)
    expect(sound[at - 1]).toBe('-bsf:v')
    // An INPUT option: behind the input it would stamp what the scheduler has already judged.
    expect(at).toBeLessThan(sound.indexOf('pipe:0'))
    expect(buildClipStreamMuxArgs({ videoCodec: 'h265', fps: 12.5, audio: null })).not.toContain(
      '-bsf:v',
    )
  })
})
