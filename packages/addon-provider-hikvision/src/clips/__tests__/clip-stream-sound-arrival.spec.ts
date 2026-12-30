/**
 * Does the sound of a clip stream leave the mux WITH its pictures?
 *
 * The question only a real ffmpeg answers. Its scheduler reads the input whose
 * packets are behind, by their decode stamps; a raw elementary stream has none,
 * so the pictures counted as behind for ever and the sound input was not read
 * again until both inputs ended. Every counter downstream stayed at zero: the
 * sound had not been dropped, it had not come yet.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'

import { buildClipStreamMuxArgs, writableStdio } from '../clip-stream-mux.js'
import { FFMPEG, pictures, type TrackOut, tracksOut } from './real-mux.js'

const FPS = 12.5
const MEDIA_S = 8
/** Media seconds per second of the test: the fault is in the stamps, not in the clock. */
const PACE = 4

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
    const units = pictures(ffmpeg, FPS, MEDIA_S)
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
