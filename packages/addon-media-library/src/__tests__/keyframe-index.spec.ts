import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, truncateSync, copyFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type ByteSource,
  groupSegments,
  KEYFRAME_INDEX_LIMITS,
  readKeyframeIndex,
  readKeyframeIndexFrom,
} from '../keyframe-index.js'

/** The build every node runs when the caller names it, else a developer's own (D622). */
const FFMPEG = process.env['DOMINEVO_FFMPEG_PATH'] ?? 'ffmpeg'

const ffmpeg = (args: readonly string[]): string =>
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })

/** The presentation time of every real keyframe, from a pass over the packets. */
function realKeyframes(path: string): number[] {
  const report = ffmpeg([
    ...['-copyts', '-i', path, '-map', '0:v:0', '-c', 'copy'],
    ...['-bsf:v', 'noise=drop=not(key)', '-f', 'framecrc', '-'],
  ])
  const base = /#tb 0: (\d+)\/(\d+)/.exec(report)
  if (base === null) throw new Error(`no time base in the packet report: ${report.slice(0, 200)}`)
  return report
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => (Number(line.split(',')[2]) * Number(base[1])) / Number(base[2]))
}

const PICTURES = {
  h264: [
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '3', '-g', '72'],
    ...['-force_key_frames', '0,5.1,7.3,19.7'],
  ],
  hevc: [
    ...['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params'],
    'bframes=4:b-adapt=0:open-gop=1:keyint=72:min-keyint=24:log-level=error',
  ],
} as const

describe('keyframe index', () => {
  let dir: string
  const file = (name: string): string => join(dir, name)

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'keyframes-'))
    for (const [name, picture] of Object.entries(PICTURES)) {
      ffmpeg([
        ...['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24000/1001:duration=24'],
        ...[
          '-f',
          'lavfi',
          '-i',
          'sine=duration=24',
          ...picture,
          '-c:a',
          'ac3',
          file(`${name}.mkv`),
        ],
      ])
      ffmpeg(['-i', file(`${name}.mkv`), '-c', 'copy', file(`${name}.mp4`)])
    }
    ffmpeg(['-i', file('h264.mkv'), '-c', 'copy', '-movflags', '+faststart', file('front.mp4')])
    ffmpeg(['-itsoffset', '1.5', '-i', file('h264.mkv'), '-c', 'copy', file('late.mp4')])
    ffmpeg(['-i', file('h264.mkv'), '-c', 'copy', '-map', '0:a', '-map', '0:v', file('second.mkv')])
    ffmpeg([
      '-i',
      file('h264.mkv'),
      '-an',
      '-c',
      'copy',
      '-movflags',
      '+empty_moov+frag_keyframe',
      file('frag.mp4'),
    ])
    ffmpeg(['-i', file('h264.mkv'), '-c', 'copy', '-f', 'matroska', '-live', '1', file('live.mkv')])
    ffmpeg(['-f', 'lavfi', '-i', 'sine=duration=2', file('sound.mkv')])
    ffmpeg(['-i', file('h264.mkv'), '-c', 'copy', file('film.ts')])
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it.each([
    'h264.mkv',
    'h264.mp4',
    'hevc.mkv',
    'hevc.mp4',
    'front.mp4',
    'late.mp4',
    'second.mkv',
  ])('%s: the times in the tables are those of the real keyframes', async (name) => {
    const result = await readKeyframeIndex(file(name))
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    const real = realKeyframes(file(name))
    expect(real.length).toBeGreaterThan(5)
    expect(result.index.timesSec).toHaveLength(real.length)
    for (const [i, time] of real.entries())
      expect(Math.abs((result.index.timesSec[i] ?? -1) - time)).toBeLessThan(0.002)
    expect(result.index.durationSec).toBeGreaterThan(23.9)
    expect(result.index.durationSec).toBeLessThan(25.7)
  })

  it('reads a small part of the file', async () => {
    const result = await readKeyframeIndex(file('h264.mkv'))
    expect(result.ok && result.index.bytesRead).toBeLessThan(statSync(file('h264.mkv')).size / 4)
  })

  it.each([
    ['frag.mp4', 'no-index'],
    ['live.mkv', 'no-index'],
    ['sound.mkv', 'no-video'],
    ['film.ts', 'unsupported-container'],
  ])('%s is refused as %s', async (name, reason) => {
    expect(await readKeyframeIndex(file(name))).toEqual({ ok: false, reason })
  })

  it('a file that is not there is unreadable, not empty', async () => {
    expect(await readKeyframeIndex(file('nothing.mkv'))).toEqual({
      ok: false,
      reason: 'unreadable',
    })
  })

  it.each(['h264.mkv', 'h264.mp4'])('%s cut anywhere is refused or still right', async (name) => {
    const size = statSync(file(name)).size
    const whole = await readKeyframeIndex(file(name))
    for (const part of [0, 1, 7, 40, 300, size >> 1, size - 5000, size - 40, size - 1]) {
      copyFileSync(file(name), file('cut'))
      truncateSync(file('cut'), Math.max(0, part))
      const cut = await readKeyframeIndex(file('cut'))
      if (cut.ok) expect(whole.ok && cut.index.timesSec).toEqual(whole.ok && whole.index.timesSec)
      else expect(cut.reason).toMatch(/^(damaged|no-index|unsupported-container)$/)
    }
  }, 30_000)

  it('damaged tables never hang, throw or read without end', async () => {
    const { readFileSync } = await import('node:fs')
    for (const name of ['h264.mkv', 'h264.mp4']) {
      const whole = readFileSync(file(name))
      // A small generator, not Math.random: a failure must be seen again on the next run.
      let seed = 7
      const next = (max: number): number => {
        seed = (seed * 48271) % 2147483647
        return seed % max
      }
      for (let round = 0; round < 300; round += 1) {
        const bytes = Buffer.from(whole)
        for (let hit = 0; hit < 40; hit += 1) {
          const area = next(2) === 0 ? next(600) : bytes.length - 1 - next(12_000)
          bytes[Math.max(0, area)] = next(3) === 0 ? 0xff : next(256)
        }
        const read = { bytes: 0, calls: 0 }
        const result = await readKeyframeIndexFrom(memory(bytes, read))
        expect(read.bytes).toBeLessThanOrEqual(KEYFRAME_INDEX_LIMITS.totalBytes)
        expect(read.calls).toBeLessThanOrEqual(KEYFRAME_INDEX_LIMITS.reads)
        if (!result.ok) continue
        for (const [i, time] of result.index.timesSec.entries()) {
          expect(Number.isFinite(time)).toBe(true)
          if (i > 0) expect(time).toBeGreaterThan(result.index.timesSec[i - 1] ?? 0)
        }
      }
    }
  }, 60_000)

  it('a table that claims to be huge is refused before it is read', async () => {
    const claims = Buffer.alloc(64)
    claims.write('ftyp', 4)
    claims.writeUInt32BE(16, 0)
    claims.writeUInt32BE(1, 16)
    claims.write('moov', 20)
    claims.writeBigUInt64BE(1n << 50n, 24)
    const read = { bytes: 0, calls: 0 }
    const source = { ...memory(claims, read), size: 2 ** 51 }
    expect(await readKeyframeIndexFrom(source)).toEqual({ ok: false, reason: 'damaged' })
    expect(read.bytes).toBeLessThan(1024 * 1024)
  })
})

function memory(bytes: Uint8Array, read: { bytes: number; calls: number }): ByteSource {
  return {
    size: bytes.length,
    read: async (offset, length) => {
      read.bytes += length
      read.calls += 1
      return bytes.subarray(offset, offset + length)
    },
  }
}

describe('segments from keyframes', () => {
  it('groups consecutive keyframes to the least length and covers the whole film from 0', () => {
    expect(groupSegments([0, 2, 4, 6, 8, 13, 14, 20], 24, 6)).toEqual([0, 6, 13, 20])
  })
  it('starts at 0 when the first picture comes later', () => {
    expect(groupSegments([0.08, 5, 6.5], 10, 6)).toEqual([0, 6.5])
  })
  it('keeps a long gap whole: no boundary is invented', () => {
    expect(groupSegments([0, 21, 22], 40, 6)).toEqual([0, 21])
  })
  it('leaves no sliver at the end and no boundary past it', () => {
    expect(groupSegments([0, 6, 12, 12.4], 12.5, 6)).toEqual([0, 6])
    expect(groupSegments([0, 6, 40], 12, 6)).toEqual([0, 6])
  })
})
