/**
 * NcOutbox `prepareDrain` failure logging: an unreachable target catalog warns once per
 * interval with a failure count, and the first success after failures says it is back.
 * The drain itself carries on with the last known limits either way.
 */
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcOutbox } from '../outbox.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const INTERVAL_MS = 15 * 60_000

function makeRig() {
  const warn = vi.fn()
  const info = vi.fn()
  let now = 100_000
  let failing = true
  const prepareDrain = vi.fn(async (): Promise<void> => {
    if (failing) throw new Error('catalog unreachable')
  })
  const outbox = new NcOutbox({
    records: makeNcRecords().records,
    logger: { ...makeSilentLogger(), warn, info },
    deliver: async () => ({ ok: true }),
    now: () => now,
    prepareDrain,
  })
  return {
    outbox,
    warn,
    info,
    advance: (ms: number): void => {
      now += ms
    },
    recover: (): void => {
      failing = false
    },
  }
}

describe('NcOutbox prepareDrain failures', () => {
  it('warns once for failures inside one interval', async () => {
    const r = makeRig()
    for (let i = 0; i < 5; i++) {
      await r.outbox.drainOnce()
      r.advance(2_000)
    }
    expect(r.warn).toHaveBeenCalledTimes(1)
    expect(r.warn.mock.calls[0]?.[1]).toMatchObject({ meta: { failures: 1 } })
  })

  it('warns again after the interval, carrying the failures since the last warning', async () => {
    const r = makeRig()
    await r.outbox.drainOnce()
    r.advance(2_000)
    await r.outbox.drainOnce()
    r.advance(INTERVAL_MS)
    await r.outbox.drainOnce()
    expect(r.warn).toHaveBeenCalledTimes(2)
    expect(r.warn.mock.calls[1]?.[1]).toMatchObject({ meta: { failures: 2 } })
  })

  it('logs one info on the first success after failures, none without failures', async () => {
    const r = makeRig()
    await r.outbox.drainOnce()
    await r.outbox.drainOnce()
    r.recover()
    await r.outbox.drainOnce()
    await r.outbox.drainOnce()
    expect(r.info).toHaveBeenCalledTimes(1)
    expect(r.info.mock.calls[0]?.[0]).toBe('outbox drain: target limits reachable again')
    expect(r.info.mock.calls[0]?.[1]).toMatchObject({ meta: { failures: 2 } })

    const clean = makeRig()
    clean.recover()
    await clean.outbox.drainOnce()
    expect(clean.info).not.toHaveBeenCalled()
  })
})
