/**
 * A slow statement on the serving thread says what the checkpoint worker was
 * doing meanwhile (planning#1742): the two lines used to be matched by hand
 * on their timestamps.
 */

import type { IScopedLogger, LogExtras } from '@dominevo/types'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type CheckpointFlight,
  createCheckpointFlight,
  markCheckpointEnd,
  markCheckpointStart,
} from '../checkpoint-flight.js'
import { RecordsEngine } from '../records/records-engine.js'
import { declaration } from './support/records-harness.js'

interface Warned {
  readonly message: string
  readonly extras?: LogExtras
}

const WALL_NOW = 50_000
const STATEMENT_MS = 400

function recordingLogger(warned: Warned[]): IScopedLogger {
  const quiet = (): void => {}
  const logger: IScopedLogger = {
    debug: quiet,
    info: quiet,
    warn: (message: string, extras?: LogExtras): void => {
      warned.push(extras === undefined ? { message } : { message, extras })
    },
    error: quiet,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** One `get` that the monotonic clock says took `STATEMENT_MS`; returns the slow-statement meta. */
async function slowGet(flight: CheckpointFlight | undefined): Promise<unknown> {
  const warned: Warned[] = []
  const engine = new RecordsEngine(new Database(':memory:'), {
    databaseId: 'settings',
    logger: recordingLogger(warned),
    now: () => WALL_NOW,
    ...(flight === undefined ? {} : { checkpointFlight: flight }),
  })
  await engine.declareKinds({ owner: 'spec', kinds: { ev: declaration() } })
  warned.length = 0
  vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(STATEMENT_MS)
  await engine.get({ owner: 'spec', kind: 'ev', id: 'a' })
  const line = warned.find((w) => w.message === 'records: slow statement')
  return line?.extras?.meta
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('records: slow statement names the checkpoint', () => {
  it('a checkpoint still running is in-flight, with how long it has run', async () => {
    const flight = createCheckpointFlight()
    markCheckpointStart(flight, WALL_NOW - 1_200)
    expect(await slowGet(flight)).toEqual({
      op: 'get',
      kind: 'ev',
      ms: STATEMENT_MS,
      database: 'settings',
      checkpoint: 'in-flight',
      checkpointMs: 1_200,
    })
  })

  it('a checkpoint that ended while the statement ran is ended-during', async () => {
    const flight = createCheckpointFlight()
    markCheckpointStart(flight, WALL_NOW - 900)
    markCheckpointEnd(flight, WALL_NOW - 100)
    expect(await slowGet(flight)).toMatchObject({ checkpoint: 'ended-during', checkpointMs: 800 })
  })

  it('a checkpoint that ended before the statement began is none', async () => {
    const flight = createCheckpointFlight()
    markCheckpointStart(flight, WALL_NOW - 5_000)
    markCheckpointEnd(flight, WALL_NOW - 4_000)
    expect(await slowGet(flight)).toMatchObject({ checkpoint: 'none' })
  })

  it('an engine given no view of the worker says unknown, never none', async () => {
    expect(await slowGet(undefined)).toMatchObject({ checkpoint: 'unknown' })
  })
})
