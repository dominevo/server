import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { PendingMoveLog } from '../pending-move-log.js'
import { type PendingWriterMove, writersOnPlan } from '../pending-writer-moves.js'
import { type RecordingsLocation, recordingsLocationOfMode } from '../roots.js'

interface Said {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly deviceId: unknown
  readonly meta: Record<string, unknown> | undefined
}

function recording(said: Said[]): IScopedLogger {
  const at =
    (level: Said['level']) =>
    (
      message: string,
      extras?: { tags?: { deviceId?: unknown }; meta?: Record<string, unknown> },
    ) => {
      said.push({ level, message, deviceId: extras?.tags?.deviceId, meta: extras?.meta })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const move = (deviceId: number, plannedFor = 'recordings:b'): PendingWriterMove => ({
  deviceId,
  profile: 'high',
  writingTo: 'recordings:a',
  plannedFor,
})

const heard = (said: readonly Said[]): Said[] => said.filter((line) => line.level !== 'debug')

describe('PendingMoveLog', () => {
  it('a camera whose move stays pending is said once, whatever the other cameras do', () => {
    const said: Said[] = []
    const log = new PendingMoveLog(recording(said))
    log.report([move(1), move(2)], [])
    expect(heard(said).map((line) => [line.level, line.deviceId])).toEqual([
      ['warn', 1],
      ['warn', 2],
    ])
    // The set changes on every pass (a subset is planned, writers come and go): camera 1 does not.
    for (let pass = 0; pass < 20; pass += 1) {
      log.report(pass % 2 === 0 ? [move(1)] : [move(1), move(2)], [])
    }
    expect(heard(said)).toHaveLength(2)
    // Nothing is dropped: the repeats are there, at debug, with the device.
    expect(said.filter((line) => line.level === 'debug' && line.deviceId === 1)).toHaveLength(20)
  })

  it('a camera that joins later is said, alone', () => {
    const said: Said[] = []
    const log = new PendingMoveLog(recording(said))
    log.report([move(1)], [])
    log.report([move(1), move(3)], [])
    expect(heard(said).map((line) => line.deviceId)).toEqual([1, 3])
    expect(heard(said)[1]?.meta).toMatchObject({
      writingTo: 'recordings:a',
      plannedFor: 'recordings:b',
    })
  })

  it('a new destination is said again', () => {
    const said: Said[] = []
    const log = new PendingMoveLog(recording(said))
    log.report([move(1)], [])
    log.report([move(1, 'recordings:c')], [])
    expect(heard(said).map((line) => line.meta?.['plannedFor'])).toEqual([
      'recordings:b',
      'recordings:c',
    ])
  })

  it('a pass that did not judge the camera ends nothing; the writer on its planned location does, once', () => {
    let now = 0
    const said: Said[] = []
    const log = new PendingMoveLog(recording(said), () => now)
    log.report([move(1)], [])
    log.report([], [])
    expect(heard(said)).toHaveLength(1)
    now = 90_000
    const onPlan = [{ deviceId: 1, profile: 'high' as const, location: 'recordings:b' }]
    log.report([], onPlan)
    log.report([], onPlan)
    expect(heard(said).map((line) => line.level)).toEqual(['warn', 'info'])
    expect(heard(said)[1]).toMatchObject({
      deviceId: 1,
      meta: { profile: 'high', location: 'recordings:b', pendingForMs: 90_000 },
    })
    // Pending again later is a new episode.
    log.report([move(1)], [])
    expect(heard(said).at(-1)?.level).toBe('warn')
  })

  it('a move still pending after six hours is said again, with how long', () => {
    let now = 0
    const said: Said[] = []
    const log = new PendingMoveLog(recording(said), () => now)
    log.report([move(1)], [])
    now = 6 * 60 * 60 * 1000
    log.report([move(1)], [])
    expect(heard(said).map((line) => line.level)).toEqual(['warn', 'warn'])
    expect(heard(said)[1]?.meta?.['pendingForMs']).toBe(now)
  })
})

describe('writersOnPlan', () => {
  const locations: readonly RecordingsLocation[] = [
    recordingsLocationOfMode({ id: 'recordings:a', type: 'recordings', root: '/mnt/a' }, 'active'),
    recordingsLocationOfMode({ id: 'recordings:b', type: 'recordings', root: '/mnt/b' }, 'active'),
  ]

  it('names only the planned writers found on their planned location', () => {
    const writers = [
      { deviceId: 1, profile: 'high' as const, outDir: '/mnt/b/1/high' },
      { deviceId: 2, profile: 'high' as const, outDir: '/mnt/a/2/high' },
      { deviceId: 3, profile: 'high' as const, outDir: '/mnt/b/3/high' },
    ]
    const planned = new Map([
      ['1:high', 'recordings:b'],
      ['2:high', 'recordings:b'],
    ])
    expect(writersOnPlan(writers, planned, locations)).toEqual([
      { deviceId: 1, profile: 'high', location: 'recordings:b' },
    ])
  })
})
