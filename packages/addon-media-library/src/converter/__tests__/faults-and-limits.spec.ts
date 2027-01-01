import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaTranscodePlan } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversion, type FilmReader } from '../conversion.js'
import { SegmentStore } from '../segment-store.js'
import { SLOT_SILENCE_MS, slotsPerPerson, StreamSessions, type SessionsDeps } from '../sessions.js'
import { type RecordingLogger, recordingLogger, until } from './fixtures.js'

const stay = new AbortController().signal
const GB = 1024 ** 3
const SLOTS = 4
const SLOTS_PER_PERSON = 3

/** A hundred segments of ten seconds, of a film nobody has to read. */
const PLAN: MediaTranscodePlan = {
  ...{ videoStream: 0, videoCodec: 'h264', audioStream: null, convertSound: false },
  segmentStartsSec: Array.from({ length: 100 }, (_, i) => i * 10),
  ...{ durationSec: 1000, startSec: 0, size: 1000, mtimeMs: 1, cause: 'container' },
}

/** A child that copies at once, and ends as soon as it is told to. */
const quick: FilmReader = async function* (job, signal) {
  yield { kind: 'init', bytes: new Uint8Array([1]) }
  const from = PLAN.segmentStartsSec.findIndex((start) => start >= (job.seekSec ?? 0) - 1)
  for (const startSec of PLAN.segmentStartsSec.slice(from)) {
    if (signal.aborted) return
    yield { kind: 'fragment', bytes: new Uint8Array([2]), time: { startSec, key: true } }
  }
}
let crash = false
/** A child that dies on its next start once `crash` is set. */
const crashing: FilmReader = async function* (job, signal) {
  if (crash) throw new Error('killed by the system')
  yield* quick(job, signal)
}
/** A child in a read of a disk that does not answer: killing it does nothing. */
const stuck: FilmReader = async function* () {
  yield* []
  await new Promise(() => undefined)
}

/** What a network disk that went away answers. */
const stale = (): Error => Object.assign(new Error('ESTALE: stale handle'), { code: 'ESTALE' })

describe('a disk that refuses, a child that does not die, a person with many devices', () => {
  let dir: string
  let logger: RecordingLogger
  let clock: number
  let sessions: StreamSessions
  const rejections: unknown[] = []
  const onRejection = (error: unknown): void => void rejections.push(error)

  const make = (more: Partial<SessionsDeps> = {}): StreamSessions => {
    sessions = new StreamSessions({
      source: async () => ({ state: 'visible', path: '/films/a.mkv', size: 1000, mtimeMs: 1 }),
      read: quick,
      readSubtitles: async () => undefined,
      enabled: () => true,
      maxConversions: () => SLOTS,
      maxEncodes: () => SLOTS,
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
  const start = (clientId = 'phone', userId = 'ann') =>
    sessions.start({ itemId: 'm', userId, clientId, plan: PLAN })
  const opened = async (clientId?: string, userId?: string) => {
    const result = await start(clientId, userId)
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    const entry = sessions.byToken(result.url.split('/')[2] ?? '')
    if (entry === null) throw new Error('no such stream')
    return { streamId: result.streamId, userId: userId ?? 'ann', entry }
  }
  const ended = () => logger.lines.filter((line) => line.message === 'conversion ended')
  const folders = (): readonly string[] => (existsSync(dir) ? readdirSync(dir) : [])

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'convert-faults-')), 'sessions')
    logger = recordingLogger()
    clock = 1_700_000_000_000
    rejections.length = 0
    process.on('unhandledRejection', onRejection)
    make()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await sessions.shutdown()
    // Node reports a rejection nobody took one turn later.
    await new Promise((resolve) => setTimeout(resolve, 5))
    process.off('unhandledRejection', onRejection)
    rmSync(join(dir, '..'), { recursive: true, force: true })
    expect(rejections).toEqual([])
  })

  it.each([
    ['of a request', 1],
    ['of the child that moves', 2],
  ])('a deletion %s that fails ends the stream, with its reason and its files', async (_w, nth) => {
    const { entry } = await opened()
    expect(await entry.conversion.segment(0, stay)).toBe('ready')
    const { prune } = SegmentStore.prototype
    let calls = 0
    vi.spyOn(SegmentStore.prototype, 'prune').mockImplementation(function (
      this: SegmentStore,
      keep,
    ) {
      calls += 1
      return calls === nth ? Promise.reject(stale()) : prune.call(this, keep)
    })
    expect(await entry.conversion.segment(60, stay)).toBe('stopped')
    await until(() => ended().length === 1, 'the stream ended')
    expect(ended()[0]).toMatchObject({
      level: 'warn',
      meta: { reason: 'converter-failed', error: expect.stringContaining('ESTALE') },
    })
    expect(folders()).toEqual([])
  })

  it('a conversion that faulted in its queue can still be stopped and closed', async () => {
    const faults: string[] = []
    const store = new SegmentStore(join(dir, 'one'))
    const conversion = new Conversion({
      ...{ path: '/films/a.mkv', plan: PLAN, store, read: quick, logger, tags: {} },
      ...{ mayWrite: () => true, now: () => clock, settleMs: 5, holdMs: 10_000 },
      onFault: (reason) => void faults.push(reason),
    })
    vi.spyOn(store, 'prune').mockRejectedValueOnce(stale())
    conversion.begin()
    await until(() => faults.length === 1, 'it faults')
    await expect(conversion.stop()).resolves.toBeUndefined()
    await expect(conversion.close()).resolves.toBeUndefined()
    expect(faults).toEqual(['converter-failed'])
  })

  it('a stream whose files cannot be deleted as it falls asleep ends', async () => {
    const { entry } = await opened()
    await entry.conversion.segment(0, stay)
    vi.spyOn(SegmentStore.prototype, 'prune').mockRejectedValueOnce(stale())
    clock += SLOT_SILENCE_MS
    await sessions.tick()
    await until(() => ended().length === 1, 'the stream ended')
    expect(ended()[0]?.meta['reason']).toBe('converter-failed')
    expect(folders()).toEqual([])
  })

  it('the folder goes even when the conversion or its open segment cannot be closed', async () => {
    const first = await opened()
    await first.entry.conversion.segment(0, stay)
    vi.spyOn(first.entry.conversion, 'close').mockImplementationOnce(async () => {
      await first.entry.conversion.stop()
      throw stale()
    })
    await sessions.close(first)
    const second = await opened()
    await second.entry.conversion.segment(0, stay)
    await second.entry.conversion.stop()
    vi.spyOn(second.entry.session.store, 'abandon').mockRejectedValueOnce(stale())
    await sessions.close(second)
    expect(folders()).toEqual([])
    expect(
      logger.lines.filter((line) => line.message.includes('could not be deleted')),
    ).toHaveLength(2)
  })

  it('a shutdown does not wait for ever for a child that cannot be killed, and says so', async () => {
    make({ read: stuck, shutdownMs: 100 })
    await opened()
    await new Promise((resolve) => setTimeout(resolve, 5))
    const from = performance.now()
    await sessions.shutdown()
    expect(performance.now() - from).toBeLessThan(2_000)
    expect(logger.lines).toContainEqual(
      expect.objectContaining({ level: 'warn', meta: { streams: 1, limitMs: 100 } }),
    )
  })

  it('one person cannot take every slot, whatever their devices are called', async () => {
    const streams = []
    for (let i = 0; i < SLOTS_PER_PERSON; i += 1) streams.push(await opened(`d${String(i)}`))
    // Nothing about the slots of others: whether one is taken is not this person's to know.
    const slots = { of: 'person', own: 3, ownLimit: SLOTS_PER_PERSON }
    expect(await start('one-more')).toEqual({ ok: false, reason: 'converter-busy', slots })
    expect(logger.lines.at(-1)?.meta).toMatchObject(slots)
    expect((await start('d0')).ok).toBe(true)
    expect((await start('phone', 'bob')).ok).toBe(true)

    // Nor by letting one sleep and waking it once its place is taken.
    clock += SLOT_SILENCE_MS
    await sessions.tick()
    for (let i = 0; i < SLOTS_PER_PERSON; i += 1) await opened(`e${String(i)}`)
    const [, asleep] = streams
    expect(asleep === undefined ? null : sessions.wake(asleep.entry)).toBe('converter-busy')
  })

  it('with one or two slots a person may hold them all; from three up, never the last', async () => {
    expect([1, 2, 3, 4].map(slotsPerPerson)).toEqual([1, 2, 2, 3])
    make({ maxConversions: () => 2 })
    await opened('phone')
    await opened('tv')
    expect(await start('tablet')).toMatchObject({ slots: { of: 'everybody', used: 2, limit: 2 } })
  })

  it('two starts at the same moment: one gets the last slot', async () => {
    make({ maxConversions: () => 1 })
    const both = await Promise.all([start('phone', 'ann'), start('phone', 'bob')])
    expect(both.filter((result) => result.ok)).toHaveLength(1)
    expect(both.find((result) => !result.ok)).toMatchObject({ reason: 'converter-busy' })
    expect(sessions.running).toBe(1)
  })

  it('the number of slots is read at each start, and a lower one ends nothing', async () => {
    let slots = 2
    make({ maxConversions: () => slots })
    await opened('phone', 'ann')
    await opened('phone', 'bob')
    expect(await start('phone', 'cid')).toMatchObject({ ok: false, reason: 'converter-busy' })
    slots = 3
    await opened('phone', 'cid')
    slots = 1
    expect(sessions.running).toBe(3)
    expect(ended()).toEqual([])
    // A device that changes its film takes no slot more, whatever the number is by now.
    expect(await start('phone', 'ann')).toMatchObject({ ok: true })
    expect(sessions.running).toBe(3)
    expect(await start('tv', 'ann')).toMatchObject({ ok: false })
  })

  it.each<[string, (stream: Awaited<ReturnType<typeof opened>>) => Promise<unknown>]>([
    ['the player closed it', (stream) => sessions.close(stream)],
    [
      'the player went away without a word',
      async () => {
        clock += SLOT_SILENCE_MS
        await sessions.tick()
      },
    ],
    [
      'its child crashed',
      async ({ entry }) => {
        crash = true
        void entry.conversion.segment(60, stay)
        await until(() => ended().length === 1, 'the stream ended')
      },
    ],
  ])('the slot is free again when %s', async (_what, leave) => {
    crash = false
    make({ maxConversions: () => 1, read: crashing })
    const stream = await opened()
    await stream.entry.conversion.segment(0, stay)
    expect(await start('phone', 'bob')).toMatchObject({ ok: false, reason: 'converter-busy' })
    await leave(stream)
    expect(sessions.running).toBe(0)
    crash = false
    expect(await start('phone', 'bob')).toMatchObject({ ok: true })
  })

  it('slow detection refuses new streams by name; a device may still change its film', async () => {
    let busy = false
    make({ detectionBusy: () => busy })
    await opened()
    busy = true
    expect(await start('phone', 'bob')).toEqual({
      ...{ ok: false, reason: 'detection-busy', slots: null },
    })
    expect(await start()).toMatchObject({ ok: true })
    expect(sessions.running).toBe(1)
  })

  it('makes way with the stream that took its slot last, one at a time', async () => {
    const old = await opened('phone', 'ann')
    clock += SLOT_SILENCE_MS
    await sessions.tick()
    clock += 1
    const second = await opened('phone', 'bob')
    clock += 1
    // Opened first, but it took a slot again after the other.
    expect(sessions.wake(old.entry)).toBe('awake')
    sessions.stopNewest({ timesNormal: 1.8 })
    await until(() => ended().length === 1, 'the stream ended')
    expect(ended()[0]).toMatchObject({
      level: 'warn',
      meta: { reason: 'detection-busy', timesNormal: 1.8 },
    })
    expect(await sessions.renew(old)).toEqual({
      ...{ state: 'ended', endReason: 'detection-busy', waitingFor: null },
    })
    expect(await sessions.renew(second)).toMatchObject({ state: 'running' })
  })
})
