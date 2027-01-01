import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { MediaTranscodeSubtitle } from '@dominevo/types'
import { readFilm } from '../runner.js'
import { extractSubtitles } from '../subtitle-runner.js'
import {
  type SubtitleFiles,
  type SubtitleReader,
  SubtitleRenditions,
} from '../subtitle-renditions.js'
import {
  FFMPEG,
  ffmpeg,
  planOf,
  REAL_FFMPEG,
  type RecordingLogger,
  recordingLogger,
  type Film,
  until,
} from './fixtures.js'

const never = new AbortController().signal

const srtTime = (sec: number): string => `${new Date(sec * 1000).toISOString().slice(11, 19)},000`
const srt = (cues: readonly (readonly [number, number, string])[]): string =>
  cues
    .map(([a, b, text], i) => `${String(i + 1)}\n${srtTime(a)} --> ${srtTime(b)}\n${text}\n`)
    .join('\n')

/** The cue's text to the second it starts at, as served. */
const served = (body: string): Record<string, number> =>
  Object.fromEntries(
    [...body.matchAll(/(\d\d):(\d\d):(\d\d\.\d{3}) --> [\d:.]+\n(.+)/g)].map((m) => [
      m[4] ?? '',
      Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]),
    ]),
  )

describe('the subtitle renditions of a stream, with the real ffmpeg', REAL_FFMPEG, () => {
  let dir: string
  let film: Film
  let logger: RecordingLogger
  let reads: { readonly fromSec: number; readonly toSec: number }[]
  let atOnce: number
  let most: number

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'convert-subtitles-'))
    writeFileSync(
      join(dir, 'a.srt'),
      srt([
        [1, 3, 'first'],
        [55, 68, 'across'],
        [70, 72, 'second minute'],
        [145, 147, 'third minute'],
      ]),
    )
    writeFileSync(join(dir, 'b.srt'), srt([[71, 73, 'other track']]))
    const path = join(dir, 'f.mkv')
    ffmpeg([
      ...['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24000/1001:duration=150'],
      ...['-f', 'lavfi', '-i', 'sine=duration=150'],
      ...['-i', join(dir, 'a.srt'), '-i', join(dir, 'b.srt')],
      ...['-map', '0', '-map', '1', '-map', '2', '-map', '3'],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '3', '-g', '48'],
      ...['-c:a', 'ac3', '-c:s:0', 'ass', '-c:s:1', 'subrip'],
      // Each line stands in the file where its time is, as a disc's tools lay a film out.
      ...['-max_interleave_delta', '0', path],
    ])
    film = { path, codec: 'h264', starts: [0], durationSec: 150 }
  }, 240_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const tracks: MediaTranscodeSubtitle[] = [
    {
      ...{ name: 'A', language: null, forced: false },
      source: { kind: 'embedded', stream: 2, format: 'ass' },
    },
    {
      ...{ name: 'B', language: null, forced: false },
      source: { kind: 'embedded', stream: 3, format: 'srt' },
    },
    { name: 'C', language: null, forced: false, source: { kind: 'file', id: 'c' } },
  ]

  beforeEach(() => {
    logger = recordingLogger()
    reads = []
    atOnce = 0
    most = 0
  })

  const make = (more: { read?: SubtitleReader; work?: string } = {}) => {
    const read: SubtitleReader =
      more.read ??
      (async (job, signal) => {
        reads.push(job)
        atOnce += 1
        most = Math.max(most, atOnce)
        try {
          await extractSubtitles({ ffmpegPath: FFMPEG }, job, signal)
        } finally {
          atOnce -= 1
        }
      })
    return new SubtitleRenditions({
      tracks,
      path: film.path,
      videoStream: 0,
      durationSec: film.durationSec,
      dir: more.work ?? join(dir, 'work'),
      read,
      logger,
      tags: { itemId: 'm' },
    })
  }
  const body = async (
    renditions: SubtitleRenditions,
    track: number,
    piece: number,
    files: SubtitleFiles = [],
  ): Promise<string> => {
    const answer = await renditions.piece(track, piece, async () => files, never)
    if (answer === 'late') throw new Error('late')
    return answer
  }

  it('a piece holds the cues shown during it, at the times of the film', async () => {
    const renditions = make()
    const second = await body(renditions, 0, 1)
    expect(second.split('\n').slice(0, 3)).toEqual([
      'WEBVTT',
      'X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000',
      '',
    ])
    // A cue that began in the minute before is in both.
    expect(served(second)).toEqual({ across: 55, 'second minute': 70 })
    expect(served(await body(renditions, 0, 0))).toEqual({ first: 1, across: 55 })
    expect(served(await body(renditions, 0, 2))).toEqual({ 'third minute': 145 })
    await renditions.close()
  })

  it('a minute is read once for every track, one child at a time, and leaves no file', async () => {
    const renditions = make()
    const [a, b] = await Promise.all([
      body(renditions, 0, 1),
      body(renditions, 1, 1),
      body(renditions, 0, 2),
    ])
    expect(served(a)).toHaveProperty('second minute')
    expect(served(b ?? '')).toEqual({ 'other track': 71 })
    expect(reads.map(({ fromSec, toSec }) => [fromSec, toSec])).toEqual([
      [30, 120],
      [90, 151],
    ])
    expect(most).toBe(1)
    expect(readdirSync(join(dir, 'work'))).toEqual([])
    await renditions.close()
  })

  it('the time of a cue is the time the fragments of a stream started there state', async () => {
    const starts: number[] = []
    for await (const piece of readFilm(
      { ffmpegPath: FFMPEG },
      { path: film.path, plan: planOf(film), seekSec: 69.5 },
      never,
    )) {
      if (piece.kind === 'fragment' && piece.time !== null) starts.push(piece.time.startSec)
      if (starts.length > 6) break
    }
    // The conversion started in the middle states the film's own times, and so does the cue.
    expect(starts[0]).toBeGreaterThan(65)
    expect(starts[0]).toBeLessThanOrEqual(70)
    expect(starts.at(-1)).toBeGreaterThan((starts[0] ?? 0) + 2)
    const renditions = make()
    const at = served(await body(renditions, 0, 1))['second minute'] ?? -1
    expect(at).toBe(70)
    expect(starts.some((start) => Math.abs(start - at) < 1)).toBe(true)
    await renditions.close()
  })

  it('a file beside the film is converted once and cut the same way', async () => {
    const path = join(dir, 'a.srt')
    const files = [{ id: 'c', path, format: 'srt' as const, language: null, forced: false }]
    const renditions = make()
    expect(served(await body(renditions, 2, 1, files))).toEqual({
      across: 55,
      'second minute': 70,
    })
    expect(reads).toEqual([])
    // Not among the files the person may have now: nothing of it.
    expect(served(await body(make(), 2, 1, []))).toEqual({})
    await renditions.close()
  })

  it('a read that fails once is tried again within the same request', async () => {
    let failures = 1
    const renditions = make({
      read: async (job, signal) => {
        if (failures-- > 0) throw new Error('EIO')
        await extractSubtitles({ ffmpegPath: FFMPEG }, job, signal)
      },
    })
    expect(served(await body(renditions, 0, 0))).toHaveProperty('first')
    expect(logger.lines.filter((line) => line.level === 'warn')).toEqual([])
    await renditions.close()
  })

  it('a read that fails twice costs that minute, says so, and is read again later', async () => {
    let fail = true
    let tries = 0
    const renditions = make({
      read: async (job, signal) => {
        tries += 1
        if (fail) throw new Error('EIO')
        await extractSubtitles({ ffmpegPath: FFMPEG }, job, signal)
      },
    })
    expect(served(await body(renditions, 0, 0))).toEqual({})
    expect(tries).toBe(2)
    expect(logger.lines.filter((line) => line.level === 'warn')).toHaveLength(1)
    fail = false
    expect(served(await body(renditions, 0, 0))).toHaveProperty('first')
    await renditions.close()
  })

  it('a file that cannot be read is logged by its code and its number, never its path', async () => {
    const path = join(dir, 'secret-folder', 'private name.srt')
    const files = [{ id: 'c', path, format: 'srt' as const, language: null, forced: false }]
    const renditions = make()
    expect(served(await body(renditions, 2, 0, files))).toEqual({})
    const warned = logger.lines.filter((line) => line.level === 'warn')
    expect(warned.map((line) => line.meta)).toEqual([{ track: 2, piece: 0, code: 'ENOENT' }])
    expect(JSON.stringify(logger.lines)).not.toMatch(/secret-folder|private name/)
    await renditions.close()
  })

  /** A reader that waits to be let go, and says which minute each read was. */
  const gated = () => {
    const started: number[] = []
    const open: (() => void)[] = []
    const read: SubtitleReader = async (job) => {
      started.push(job.toSec)
      await new Promise<void>((resolve) => open.push(resolve))
      for (const { outputPath } of job.tracks) writeFileSync(outputPath, '')
    }
    const release = async (): Promise<void> => {
      await until(() => open.length > 0, 'a read began')
      open.shift()?.()
    }
    return { started, read, release }
  }
  const long = (read: SubtitleReader): SubtitleRenditions =>
    new SubtitleRenditions({
      ...{ tracks, path: film.path, videoStream: 0, durationSec: 3_600 },
      ...{ dir: join(dir, 'queue'), logger, tags: {}, read },
    })
  const ask = (renditions: SubtitleRenditions, piece: number, signal: AbortSignal = never) =>
    renditions.piece(0, piece, async () => [], signal)

  it('reads the newest minute wanted first, and keeps only a few waiting', async () => {
    const { started, read, release } = gated()
    const renditions = long(read)
    const answers = [0, 1, 2, 3, 4, 5, 6].map((piece) => ask(renditions, piece))
    // Asked again: still one read, and it is the newest wanted now.
    const again = ask(renditions, 3)
    // Two minutes past the bound are given up: the player asks again.
    expect(await Promise.all([answers[1], answers[2]])).toEqual(['late', 'late'])
    for (let i = 0; i < 5; i += 1) await release()
    expect(await again).toMatch(/^WEBVTT/)
    expect(started).toEqual([60, 240, 420, 360, 300].map(Math.round))
    await renditions.close()
  })

  it('does not read for a request that has gone, nor for a stream that sleeps', async () => {
    const { started, read, release } = gated()
    const renditions = long(read)
    const first = ask(renditions, 0)
    const gone = new AbortController()
    const left = ask(renditions, 1, gone.signal)
    const slept = ask(renditions, 2)
    gone.abort()
    expect(await left).toBe('late')
    renditions.sleep()
    expect(await slept).toBe('late')
    await release()
    expect(await first).toMatch(/^WEBVTT/)
    expect(started).toEqual([60])
    await renditions.close()
  })

  it('a slow read holds the request, then says late; closing ends the child', async () => {
    let aborted = false
    const renditions = new SubtitleRenditions({
      ...{ tracks, path: film.path, videoStream: 0, durationSec: 150 },
      ...{ dir: join(dir, 'slow'), logger, tags: {}, holdMs: 20 },
      read: (_job, signal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true
            reject(new Error('aborted'))
          })
        }),
    })
    expect(await renditions.piece(0, 0, async () => [], never)).toBe('late')
    await renditions.close()
    expect(aborted).toBe(true)
    expect(existsSync(join(dir, 'slow')) ? readdirSync(join(dir, 'slow')) : []).toEqual([])
  })
})
