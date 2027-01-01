import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaStreamEndReason, MediaTranscodePlan } from '@dominevo/types'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Conversion, type ConversionDeps, type FilmReader } from '../conversion.js'
import { readFilm } from '../runner.js'
import { SegmentStore } from '../segment-store.js'
import {
  FFMPEG,
  type Film,
  makeFilm,
  pictureTimes,
  planOf,
  REAL_FFMPEG,
  type RecordingLogger,
  recordingLogger,
  shownTimes,
  until,
} from './fixtures.js'

const stay = new AbortController().signal

describe('a conversion, with the real ffmpeg', REAL_FFMPEG, () => {
  let films: string
  let h264: Film
  let hevc: Film
  let close: Film
  /** 300 s in segments of 4: far longer than what may be ready ahead. */
  let long: Film
  let dir: string
  let logger: RecordingLogger
  let faults: { reason: MediaStreamEndReason; detail: Readonly<Record<string, unknown>> }[]
  let children: { started: number; alive: number; most: number; seeks: (number | null)[] }
  let conversions: Conversion[]

  beforeAll(() => {
    films = mkdtempSync(join(tmpdir(), 'convert-films-'))
    h264 = makeFilm(films, 'h264')
    hevc = makeFilm(films, 'hevc')
    // A keyframe 0.13 s after a segment starts: a seek past the first one lands on it.
    close = makeFilm(films, 'h264', {
      name: 'close',
      container: 'mp4',
      keys: '0,10,10.13,20',
      seconds: 30,
      gop: 900,
    })
    long = makeFilm(films, 'h264', { name: 'long', seconds: 300 })
  }, 240_000)
  afterAll(() => rmSync(films, { recursive: true, force: true }))

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'convert-out-')), 'session')
    logger = recordingLogger()
    faults = []
    children = { started: 0, alive: 0, most: 0, seeks: [] }
    conversions = []
  })
  afterEach(async () => {
    for (const conversion of conversions) await conversion.stop()
    expect(children.alive).toBe(0)
    rmSync(join(dir, '..'), { recursive: true, force: true })
  })

  const counted: FilmReader = async function* (job, signal) {
    children.started += 1
    children.alive += 1
    children.most = Math.max(children.most, children.alive)
    children.seeks.push(job.seekSec)
    try {
      yield* readFilm({ ffmpegPath: FFMPEG }, job, signal)
    } finally {
      children.alive -= 1
    }
  }

  const open = (
    film: Film,
    plan: Partial<MediaTranscodePlan> = {},
    more: Partial<ConversionDeps> = {},
  ): { readonly conversion: Conversion; readonly store: SegmentStore } => {
    const store = new SegmentStore(dir)
    const conversion = new Conversion({
      path: film.path,
      plan: planOf(film, plan),
      store,
      read: counted,
      logger,
      tags: { itemId: 'm', sessionId: 's' },
      mayWrite: () => true,
      onFault: (reason, detail) => faults.push({ reason, detail }),
      now: () => Date.now(),
      settleMs: 60,
      holdMs: 10_000,
      ...more,
    })
    conversions.push(conversion)
    return { conversion, store }
  }

  /** The picture times a player finds in one segment. */
  const timesIn = async (
    conversion: Conversion,
    store: SegmentStore,
    index: number,
  ): Promise<readonly number[]> => {
    expect(await conversion.segment(index, stay)).toBe('ready')
    const header = await conversion.init(stay)
    return shownTimes(Buffer.concat([header ?? Buffer.alloc(0), readFileSync(store.pathOf(index))]))
  }

  it.each([
    ['h264', true],
    ['h264', false],
    ['hevc', true],
    ['hevc', false],
  ] as const)(
    '%s, sound converted %s: every picture is in its segment, at the time of the original',
    async (codec, convertSound) => {
      const film = codec === 'h264' ? h264 : hevc
      // Entered in the middle, then from the start: the segments of two children side by side.
      const middle = 5
      const { conversion, store } = open(film, { convertSound, startSec: film.starts[middle] })
      conversion.begin()
      const original = pictureTimes(film.path)
      const found: number[] = []
      for (const index of [middle, middle + 1, 0, 1, 2, 3, 4])
        found.push(...(await timesIn(conversion, store, index)))
      expect(children.started).toBe(2)

      const end = film.starts[middle + 2] ?? 0
      const expected = original.filter((time) => time < end - 0.001)
      found.sort((a, b) => a - b)
      // An open group shows a few of its pictures before its keyframe: at the end of what was asked
      // for they are in the next segment.
      expect(Math.abs(found.length - expected.length)).toBeLessThanOrEqual(2)
      // Those at the place a child entered cannot be decoded after a jump, and may be a frame off.
      const entered = (time: number): boolean =>
        codec === 'hevc' &&
        [film.starts[middle] ?? 0, end].some((edge) => Math.abs(time - edge) < 0.1)
      for (const time of found)
        expect(Math.min(...original.map((other) => Math.abs(other - time)))).toBeLessThan(0.002)
      const seen = found.filter((time) => !entered(time))
      expect(seen.filter((time, i) => time - (seen[i - 1] ?? -1) < 0.01)).toEqual([])
      expect(seen.length).toBe(expected.filter((time) => !entered(time)).length)
      expect(faults).toEqual([])
    },
    60_000,
  )

  it('enters a segment whose keyframe has another one right behind it', async () => {
    const index = close.starts.findIndex((start) => Math.abs(start - 10) < 0.05)
    expect(index).toBeGreaterThan(0)
    const { conversion, store } = open(close, { startSec: close.starts[index] })
    conversion.begin()
    const [first] = await timesIn(conversion, store, index)
    expect(first).toBeCloseTo(close.starts[index] ?? -1, 3)
    // The first try lands on the second keyframe, and is what makes the second try necessary.
    expect(children.started).toBe(2)
    expect(faults).toEqual([])
  })

  it('stops reading the child while enough is ready, and goes on when the player does', async () => {
    const { conversion, store } = open(long)
    conversion.begin()
    const ready = (): number => long.starts.filter((_start, i) => store.has(i)).length
    await conversion.segment(0, stay)
    await until(() => ready() >= 14, 'a minute is ready')
    await new Promise((resolve) => setTimeout(resolve, 400))
    const held = ready()
    expect(long.starts[held] ?? 0).toBeLessThanOrEqual(66)
    expect(children.alive).toBe(1)
    await conversion.segment(5, stay)
    await until(() => ready() > held, 'the child goes on')
    expect(children.started).toBe(1)
  })

  it('keeps two minutes behind the player and no more', async () => {
    const { conversion, store } = open(long)
    conversion.begin()
    for (let i = 0; i < 50; i += 1) await conversion.segment(i, stay)
    const kept = long.starts.filter((_start, i) => store.has(i))
    expect(Math.min(...kept)).toBeGreaterThan((long.starts[49] ?? 0) - 130)
    expect(Math.min(...kept)).toBeLessThan((long.starts[49] ?? 0) - 110)
    expect(readdirSync(dir).filter((name) => name.endsWith('.m4s')).length).toBe(kept.length)
  })

  it('twenty places asked for while dragging: two children at most, one left, the last one served', async () => {
    const { conversion } = open(long)
    conversion.begin()
    await conversion.segment(0, stay)
    const answers: Promise<string>[] = []
    for (let i = 0; i < 20; i += 1) {
      answers.push(conversion.segment(69 - ((i * 13) % 45), stay))
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(await answers.at(-1)).toBe('ready')
    expect(children.started).toBeLessThanOrEqual(2)
    expect(children.most).toBe(1)
    expect(children.alive).toBe(1)
  })

  it('a player that asks for the next segment too gets both', async () => {
    // Backwards: the child that runs never comes past them by itself.
    const { conversion } = open(long, { startSec: long.starts[60] })
    conversion.begin()
    await conversion.segment(60, stay)
    const both = [conversion.segment(10, stay), conversion.segment(11, stay)]
    expect(await Promise.all(both)).toEqual(['ready', 'ready'])
    expect(children.started).toBe(2)
  })

  it('a request that went away starts nothing', async () => {
    const { conversion } = open(long)
    conversion.begin()
    await conversion.segment(0, stay)
    const gone = new AbortController()
    const answer = conversion.segment(60, gone.signal)
    gone.abort()
    expect(await answer).toBe('late')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(children.started).toBe(1)
  })

  it('a place back that was deleted is made again', async () => {
    const { conversion, store } = open(long)
    conversion.begin()
    await conversion.segment(0, stay)
    await conversion.segment(60, stay)
    expect(store.has(60)).toBe(true)
    expect(await conversion.segment(2, stay)).toBe('ready')
    expect(children.started).toBe(3)
  })

  it('a segment that does not come in time is late, not lost', async () => {
    const stuck: FilmReader = async function* (_job, signal) {
      yield* []
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    }
    const { conversion } = open(long, {}, { read: stuck, holdMs: 80 })
    conversion.begin()
    expect(await conversion.segment(0, stay)).toBe('late')
    expect(await conversion.init(stay)).toBeNull()
    expect(faults).toEqual([])
  })

  it('two starts with two headers end it as format-changed', async () => {
    const altered: FilmReader = async function* (job, signal) {
      for await (const piece of counted(job, signal))
        yield piece.kind === 'init' && children.started === 2
          ? { kind: 'init', bytes: new Uint8Array([...piece.bytes, 0]) }
          : piece
    }
    const { conversion } = open(long, {}, { read: altered })
    conversion.begin()
    await conversion.segment(0, stay)
    expect(await conversion.segment(60, stay)).toBe('stopped')
    expect(faults.map((fault) => fault.reason)).toEqual(['format-changed'])
  })

  it('a film shorter than it says, a file that is not one and a full disk have their reason', async () => {
    const cut = open(h264, { segmentStartsSec: [...h264.starts, 50], durationSec: 60 })
    cut.conversion.begin()
    await until(() => faults.length === 1, 'the short film faults')
    expect(faults[0]).toMatchObject({ reason: 'converter-failed' })

    const broken = join(films, 'broken.mkv')
    writeFileSync(broken, 'not a film')
    const bad = open({ ...h264, path: broken })
    bad.conversion.begin()
    await until(() => faults.length === 2, 'the broken film faults')
    expect(faults[1]).toMatchObject({
      reason: 'converter-failed',
      detail: { exitCode: expect.any(Number), stderr: expect.stringContaining('Invalid') },
    })

    const full = open(h264, {}, { mayWrite: () => false })
    full.conversion.begin()
    await until(() => faults.length === 3, 'the full disk faults')
    expect(faults[2]?.reason).toBe('disk-full')
    expect(await full.conversion.segment(0, stay)).toBe('stopped')
  })

  it('stops with whoever waits, and can be asked again', async () => {
    const { conversion, store } = open(long)
    conversion.begin()
    await conversion.segment(0, stay)
    const waiting = conversion.segment(20, stay)
    await conversion.stop()
    expect(await waiting).toBe('stopped')
    expect(children.alive).toBe(0)
    expect(existsSync(store.pathOf(0))).toBe(true)
    expect(await conversion.segment(30, stay)).toBe('ready')
    const started = children.started
    const late = conversion.segment(5, stay)
    await conversion.close()
    expect(await late).toBe('stopped')
    expect(await conversion.segment(5, stay)).toBe('stopped')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(children.started).toBe(started)
    await store.destroy()
    expect(existsSync(dir)).toBe(false)
  })
})
