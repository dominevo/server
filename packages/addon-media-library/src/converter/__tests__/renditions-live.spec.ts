/** Smaller pictures of films being watched: how many at once, the same one again, one too slow. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaTranscodePlan } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FilmJob, FilmPiece } from '../runner.js'
import { SLOT_SILENCE_MS, SLOW_AFTER_MS, StreamSessions, type SessionsDeps } from '../sessions.js'
import { type RecordingLogger, recordingLogger, until } from './fixtures.js'

const stay = new AbortController().signal
const GB = 1024 ** 3

/** A hundred segments of ten seconds, of a film of 8 megabits a second. */
const COPY: MediaTranscodePlan = {
  ...{ videoStream: 0, videoCodec: 'h264', audioStream: null, convertSound: false },
  segmentStartsSec: Array.from({ length: 100 }, (_, i) => i * 10),
  ...{ durationSec: 1000, startSec: 0, size: 1_000_000_000, mtimeMs: 1, cause: 'container' },
}
const SMALL: MediaTranscodePlan = { ...COPY, rendition: '480p', cause: 'quality' }

describe('smaller pictures of films being watched', () => {
  let dir: string
  let logger: RecordingLogger
  let clock: number
  let sessions: StreamSessions
  let jobs: FilmJob[]
  /** How many segments a child gives before it waits to be told to go on. */
  let gives: number

  const read = async function* (job: FilmJob, signal: AbortSignal): AsyncGenerator<FilmPiece> {
    jobs.push(job)
    yield { kind: 'init', bytes: new Uint8Array([1]) }
    const from = COPY.segmentStartsSec.findIndex((start) => start >= (job.seekSec ?? 0) - 1)
    for (const startSec of COPY.segmentStartsSec.slice(from, from + gives)) {
      if (signal.aborted) return
      yield { kind: 'fragment', bytes: new Uint8Array([2]), time: { startSec, key: true } }
    }
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
  }

  const make = (more: Partial<SessionsDeps> = {}): StreamSessions => {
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
      ...more,
    })
    return sessions
  }
  const start = (userId: string, plan: MediaTranscodePlan = SMALL, clientId = 'phone') =>
    sessions.start({ itemId: 'm', userId, clientId, plan })
  const entryOf = (result: Awaited<ReturnType<typeof start>>) => {
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    const entry = sessions.byToken(result.url.split('/')[2] ?? '')
    if (entry === null) throw new Error('no such stream')
    return entry
  }
  const lines = (message: string) => logger.lines.filter((line) => line.message === message)

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'convert-renditions-')), 'sessions')
    logger = recordingLogger()
    clock = 1_700_000_000_000
    jobs = []
    gives = 100
    make()
  })
  afterEach(async () => {
    await sessions.shutdown()
    rmSync(join(dir, '..'), { recursive: true, force: true })
  })

  it('as many at once as the hub makes, then refused by name with the numbers', async () => {
    expect(await start('ann')).toMatchObject({ ok: true })
    expect(await start('bob')).toMatchObject({ ok: true })
    expect(await start('cid')).toEqual({
      ...{ ok: false, reason: 'encoder-busy' },
      slots: { of: 'everybody', used: 2, limit: 2 },
    })
    // A film whose picture is copied is not one of them.
    expect(await start('cid', COPY)).toMatchObject({ ok: true })
    expect(sessions.running).toBe(3)
  })

  it('a hub that makes none refuses every smaller picture, and still copies', async () => {
    make({ maxEncodes: () => 0 })
    expect(await start('ann')).toMatchObject({ ok: false, reason: 'encoder-busy' })
    expect(await start('ann', COPY)).toMatchObject({ ok: true })
  })

  it('a device that changes its smaller picture for another takes no encoder more', async () => {
    await start('ann')
    await start('bob')
    expect(await start('ann', { ...SMALL, rendition: '360p' })).toMatchObject({ ok: true })
    // From a copy to a smaller picture it does take one.
    await start('cid', COPY)
    expect(await start('cid', SMALL)).toMatchObject({ ok: false, reason: 'encoder-busy' })
  })

  it('the child is told which picture to make', async () => {
    await start('ann')
    await until(() => jobs.length === 1, 'a child started')
    expect(jobs[0]?.plan.rendition).toBe('480p')
  })

  it('the same film asked again the same way is the same stream, with what it made', async () => {
    const first = await start('ann')
    const entry = entryOf(first)
    expect(await entry.conversion.segment(0, stay)).toBe('ready')
    const again = await start('ann', { ...SMALL, startSec: 300 })
    expect(again).toEqual(first)
    expect(sessions.byToken(entry.session.token)).toBe(entry)
    expect(lines('conversion ended')).toEqual([])
    expect(lines('conversion reused')).toHaveLength(1)
    // Another size, another sound or another device is another stream.
    expect(await start('ann', { ...SMALL, rendition: '360p' })).not.toEqual(first)
    await until(() => lines('conversion ended').length === 1, 'the first one ended')
    expect(lines('conversion ended')[0]).toMatchObject({ meta: { reason: 'replaced' } })
  })

  it('asleep, the same stream wakes when it is asked again; without an encoder it is refused', async () => {
    const first = await start('ann')
    clock += SLOT_SILENCE_MS
    await sessions.tick()
    expect(sessions.running).toBe(0)
    await start('bob')
    await start('cid')
    expect(await start('ann')).toMatchObject({ ok: false, reason: 'encoder-busy' })
    await sessions.close({ streamId: entryOf(await start('bob')).session.streamId, userId: 'bob' })
    expect(await start('ann')).toEqual(first)
    expect(sessions.running).toBe(2)
  })

  it('one made slower than the film plays is stopped, and says so', async () => {
    // The second fragment ends the first segment: ten seconds of film, then nothing more.
    gives = 2
    const entry = entryOf(await start('ann'))
    expect(await entry.conversion.segment(0, stay)).toBe('ready')
    // The child gives no picture more: until that has lasted the whole stretch, nothing is judged.
    clock += SLOW_AFTER_MS - 1
    await sessions.tick()
    expect(lines('conversion ended')).toEqual([])
    clock += 1
    await sessions.tick()
    await until(() => lines('conversion ended').length === 1, 'the stream ended')
    expect(lines('conversion ended')[0]).toMatchObject({
      level: 'warn',
      meta: { reason: 'too-slow', filmSec: 10 },
    })
    const { streamId } = entry.session
    expect(await sessions.renew({ streamId, userId: 'ann' })).toMatchObject({
      endReason: 'too-slow',
    })
  })

  it('a copied picture is never judged slow, nor a child that waits for its player', async () => {
    gives = 2
    const copied = entryOf(await start('ann', COPY))
    gives = 100
    const ahead = entryOf(await start('bob'))
    await copied.conversion.segment(0, stay)
    await ahead.conversion.segment(0, stay)
    // It made the minute a player may be ahead, and waits.
    await until(() => ahead.session.store.has(6), 'the child is ahead')
    for (let i = 0; i < 3; i += 1) {
      clock += SLOW_AFTER_MS / 2
      await sessions.renew({ streamId: copied.session.streamId, userId: 'ann' })
      await sessions.renew({ streamId: ahead.session.streamId, userId: 'bob' })
      await sessions.tick()
    }
    expect(lines('conversion ended')).toEqual([])
  })

  it('expects of the disk what the smaller picture takes, not what the film does', async () => {
    // Three minutes of this film are 180 MB; of its 480p, 45 MB.
    make({ space: async () => ({ freeBytes: 100 * GB + 100_000_000, totalBytes: 1000 * GB }) })
    expect(await start('ann', COPY)).toMatchObject({ ok: false, reason: 'disk-full' })
    expect(await start('ann')).toMatchObject({ ok: true })
  })
})
