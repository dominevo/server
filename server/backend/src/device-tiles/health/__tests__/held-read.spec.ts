/**
 * How long an answer is served again (planning#1669). Disarm: hold a `null` for
 * {@link SOURCE_HELD_MS} and the second spec fails.
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { SharedReadClock } from '../../shared-read.js'
import { heldRead, SOURCE_FAILED_MS, SOURCE_HELD_MS } from '../held-read.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

/** Asks twice, `afterMs` apart, a source that answers `answers` in turn. */
async function askedTwice(answers: readonly (number | null)[], afterMs: number) {
  let now = 1_000
  let reads = 0
  const clock: SharedReadClock = { now: () => now, after: () => () => undefined }
  const read = heldRead('a source', async () => answers[reads++] ?? null, { clock, logger })
  const first = await read()
  now += afterMs
  return { first, second: await read(), reads }
}

describe('heldRead', () => {
  it('serves a value again until its time is over', async () => {
    expect(await askedTwice([4, 5], SOURCE_HELD_MS - 1)).toEqual({ first: 4, second: 4, reads: 1 })
    expect(await askedTwice([4, 5], SOURCE_HELD_MS)).toEqual({ first: 4, second: 5, reads: 2 })
  })

  it('holds "not known" only as long as a failure', async () => {
    expect(await askedTwice([null, 5], SOURCE_FAILED_MS - 1)).toMatchObject({ reads: 1 })
    expect(await askedTwice([null, 5], SOURCE_FAILED_MS)).toEqual({
      first: null,
      second: 5,
      reads: 2,
    })
  })
})
