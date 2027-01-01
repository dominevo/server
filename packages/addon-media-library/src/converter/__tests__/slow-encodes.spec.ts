/**
 * When a smaller picture is "made slower than the film plays": judged on the child's latest work,
 * picture by picture, and never on what a seek threw away or on a wait for the player.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaTranscodePlan } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FilmJob, FilmPiece } from '../runner.js'
import { SLOW_AFTER_MS, StreamSessions } from '../sessions.js'
import { type RecordingLogger, recordingLogger, until } from './fixtures.js'

const stay = new AbortController().signal
const GB = 1024 ** 3
const SEGMENT_SEC = 10

/** A film of five hours, in segments of ten seconds, asked for at 480p. */
const PLAN: MediaTranscodePlan = {
  ...{ videoStream: 0, videoCodec: 'h264', audioStream: null, convertSound: false },
  segmentStartsSec: Array.from({ length: 1800 }, (_, i) => i * SEGMENT_SEC),
  ...{ durationSec: 18_000, startSec: 0, size: 1_000_000_000, mtimeMs: 1 },
  ...{ rendition: '480p', cause: 'quality' },
}

/** One child, driven by the test: it gives a picture when told, and says when it was taken. */
interface Child {
  readonly job: FilmJob
  readonly signal: AbortSignal
  give: (startSec: number) => Promise<void>
}

describe('a smaller picture made slower than the film plays', () => {
  let dir: string
  let logger: RecordingLogger
  let clock: number
  let sessions: StreamSessions
  let children: Child[]

  const read = async function* (job: FilmJob, signal: AbortSignal): AsyncGenerator<FilmPiece> {
    const waiting: { startSec: number; taken: () => void }[] = []
    let wake: () => void = () => undefined
    let closed = false
    let last: (() => void) | null = null
    children.push({
      job,
      signal,
      give: (startSec) =>
        new Promise((taken) => {
          if (closed) return taken()
          waiting.push({ startSec, taken })
          wake()
        }),
    })
    signal.addEventListener('abort', () => wake(), { once: true })
    try {
      yield { kind: 'init', bytes: new Uint8Array([1]) }
      while (!signal.aborted) {
        // Asked for the next one: the one before was taken in full.
        last?.()
        last = null
        const next = waiting.shift()
        if (next === undefined) {
          await new Promise<void>((resolve) => {
            wake = resolve
          })
          continue
        }
        last = next.taken
        const { startSec } = next
        const time = { startSec, key: startSec % SEGMENT_SEC === 0 }
        yield { kind: 'fragment', bytes: new Uint8Array([2]), time }
      }
    } finally {
      closed = true
      last?.()
      for (const left of waiting) left.taken()
    }
  }

  const lines = (message: string) => logger.lines.filter((line) => line.message === message)
  const ended = () => lines('conversion ended').map((line) => line.meta?.['reason'])
  const open = async (startSec = 0) => {
    const result = await sessions.start({
      ...{ itemId: 'm', userId: 'ann', clientId: 'phone' },
      plan: { ...PLAN, startSec },
    })
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    const entry = sessions.byToken(result.url.split('/')[2] ?? '')
    if (entry === null) throw new Error('no such stream')
    return entry
  }
  /** The child that works now, once it started. */
  const child = async (count: number): Promise<Child> => {
    await until(() => children.length === count, `child ${String(count)} started`)
    const found = children.at(-1)
    if (found === undefined) throw new Error('no child')
    return found
  }
  /**
   * The child makes `filmSec` of film from `fromSec`, a picture a second of film, at `speed` times
   * the pace the film plays; `each` runs after every picture.
   */
  const work = async (
    from: Child,
    fromSec: number,
    filmSec: number,
    speed: number,
    each: (atSec: number) => Promise<void> = async () => undefined,
  ): Promise<void> => {
    for (let sec = fromSec; sec < fromSec + filmSec; sec += 1) {
      await from.give(sec)
      clock += 1000 / speed
      await each(sec)
    }
  }

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'convert-slow-')), 'sessions')
    logger = recordingLogger()
    clock = 1_700_000_000_000
    children = []
    sessions = new StreamSessions({
      source: async () => ({
        ...{ state: 'visible', path: '/films/a.mkv' },
        size: 1_000_000_000,
        mtimeMs: 1,
      }),
      read,
      readSubtitles: async () => undefined,
      enabled: () => true,
      maxConversions: () => 4,
      maxEncodes: () => 2,
      detectionBusy: () => false,
      folder: () => dir,
      space: async () => ({ freeBytes: 500 * GB, totalBytes: 1000 * GB }),
      addressOf: (token) => `/x/${token}`,
      logger,
      now: () => clock,
      ...{ settleMs: 5, holdMs: 10_000, shutdownMs: 5_000 },
    })
  })
  afterEach(async () => {
    await sessions.shutdown()
    rmSync(join(dir, '..'), { recursive: true, force: true })
  })

  it('ten seeks three seconds apart, on a hub that makes it at 1.7 times, never end it', async () => {
    const entry = await open()
    for (let seek = 0; seek < 10; seek += 1) {
      const at = await child(seek + 1)
      const fromSec = seek * 600
      // A second and a half to start, then as much of work: its segment is never finished.
      clock += 1500
      await sessions.tick()
      await at.give(fromSec)
      await work(at, fromSec + 1, 3, 1.7, () => sessions.tick())
      // The player jumps ten minutes on: the child is sent there, and this one's work is lost.
      void entry.conversion.segment((seek + 1) * 60, stay)
    }
    await child(11)
    await sessions.tick()
    expect(entry.session.state).toBe('running')
    expect(ended()).toEqual([])
  })

  it('an hour at three times, then half the pace: ended after about thirty seconds of that', async () => {
    const entry = await open()
    const first = await child(1)
    // The player follows: the child never waits for it.
    const follow = async (atSec: number): Promise<void> => {
      if (atSec % SEGMENT_SEC === 0 && atSec > 0)
        await entry.conversion.segment(atSec / SEGMENT_SEC - 1, stay)
      await sessions.renew({ streamId: entry.session.streamId, userId: 'ann' })
      await sessions.tick()
    }
    await work(first, 0, 3600, 3, follow)
    expect(entry.session.state).toBe('running')

    const slowFrom = clock
    let slowMs: number | null = null
    await work(first, 3600, 60, 0.5, async (atSec) => {
      if (slowMs !== null) return
      await follow(atSec)
      if (entry.session.state === 'ended') slowMs = clock - slowFrom
    })
    await until(() => ended().length === 1, 'the stream ended')
    expect(ended()).toEqual(['too-slow'])
    expect(slowMs).toBeGreaterThanOrEqual(SLOW_AFTER_MS - 6000)
    expect(slowMs).toBeLessThanOrEqual(SLOW_AFTER_MS + 6000)
    // The log says the pace it was ended for, not the pace of the whole hour.
    expect(lines('conversion ended')[0]?.meta?.['recentSpeed']).toBeLessThan(0.9)
    expect(lines('conversion ended')[0]?.meta?.['speed']).toBeGreaterThan(2)
  }, 60_000)

  it('half the pace is ended even when the player seeks every twenty-five seconds', async () => {
    const entry = await open()
    for (let seek = 0; seek < 3 && entry.session.state !== 'ended'; seek += 1) {
      const at = await child(seek + 1)
      const fromSec = seek * 600
      await at.give(fromSec)
      await work(at, fromSec + 1, 12, 0.5, () => sessions.tick())
      void entry.conversion.segment((seek + 1) * 60, stay)
    }
    await until(() => ended().length === 1, 'the stream ended')
    expect(ended()).toEqual(['too-slow'])
  })

  it('a hub too slow to finish one segment is ended all the same', async () => {
    await open()
    const only = await child(1)
    // A fifth of the pace: six seconds of film in thirty of work, and no segment yet.
    await work(only, 0, 8, 0.2, () => sessions.tick())
    await until(() => ended().length === 1, 'the stream ended')
    expect(ended()).toEqual(['too-slow'])
  })

  it('a child that gives no picture at all is ended once it worked that long', async () => {
    await open()
    await child(1)
    clock += SLOW_AFTER_MS - 1
    await sessions.tick()
    expect(ended()).toEqual([])
    clock += 1
    await sessions.tick()
    await until(() => ended().length === 1, 'the stream ended')
    expect(ended()).toEqual(['too-slow'])
  })

  it('a paused player is not slowness, however long the child waits for it', async () => {
    const entry = await open()
    const only = await child(1)
    // Seventy seconds of film at twice the pace: a minute ahead of a player that stays at 0.
    void work(only, 0, 80, 2)
    await entry.conversion.segment(0, stay)
    await until(() => entry.session.store.has(6), 'the child is ahead')
    for (let i = 0; i < 40; i += 1) {
      clock += 10_000
      await sessions.renew({ streamId: entry.session.streamId, userId: 'ann' })
      await sessions.tick()
    }
    expect(entry.session.state).toBe('running')
    expect(ended()).toEqual([])
  })
})
