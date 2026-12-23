/**
 * planning#1505 — a store write that FAILED is not a dedup hit. `enqueue` answers per row,
 * remembers no failed id, and before it writes that id again looks the stored row up: a write
 * that landed after all (the store reported a failure it had already survived) is adopted.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { outboxEntryId } from '../outbox-key.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

type PutMode = 'ok' | 'fail' | 'lands-then-fails'

function input(): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: 'calendar-events',
    recordId: 'cal-window-1',
    dedupRef: 'cal-window-1',
    payload: {
      ruleName: 'r',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: 104, className: 'calendar', zones: [], timestamp: 1_000 },
    },
  }
}

function harness() {
  const world = makeNcRecords()
  const mode = { current: 'ok' as PutMode, lookupFails: false, puts: 0 }
  const wrapHandle = <H extends object>(handle: H): H =>
    new Proxy(handle, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        if (prop === 'get' && typeof value === 'function') {
          return async (...args: unknown[]) => {
            if (mode.lookupFails) throw new Error('read timed out')
            return value.apply(target, args)
          }
        }
        if (prop === 'put' && typeof value === 'function') {
          return async (...args: unknown[]) => {
            mode.puts += 1
            if (mode.current === 'fail') throw new Error('disk full')
            const written = await value.apply(target, args)
            if (mode.current === 'lands-then-fails') throw new Error('timeout after commit')
            return written
          }
        }
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  const records = new Proxy(world.records, {
    get(target, prop) {
      const value = Reflect.get(target, prop)
      if (prop === 'kind' && typeof value === 'function') {
        return (...args: unknown[]) => wrapHandle(value.apply(target, args))
      }
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const outbox = new NcOutbox({
    records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: true }),
    now: () => 100_000,
  })
  return { world, outbox, mode }
}

describe('NcOutbox.enqueue when the store refuses the write (planning#1505)', () => {
  it('answers `failed`, and the next attempt writes the row — it is not a duplicate', async () => {
    const h = harness()
    const id = outboxEntryId(input())
    h.mode.current = 'fail'
    const first = await h.outbox.enqueue([input()])
    expect(first.inserted).toBe(0)
    expect(first.rows).toEqual([
      { id, status: 'failed', error: expect.stringContaining('disk full') },
    ])
    expect(ncTable(h.world, 'outbox').has(id)).toBe(false)

    h.mode.current = 'ok'
    const second = await h.outbox.enqueue([input()])
    expect(second.inserted).toBe(1)
    expect(second.rows).toEqual([{ id, status: 'queued' }])
    expect(ncTable(h.world, 'outbox').get(id)?.['status']).toBe('pending')
    expect(h.outbox.pendingCount()).toBe(1)
    // Now it IS known: a third attempt is the duplicate it should be.
    expect((await h.outbox.enqueue([input()])).rows[0]?.status).toBe('duplicate')
  })

  it('adopts a write that landed although the store reported a failure — one row, one send', async () => {
    const h = harness()
    const id = outboxEntryId(input())
    h.mode.current = 'lands-then-fails'
    expect((await h.outbox.enqueue([input()])).rows[0]?.status).toBe('failed')
    expect(ncTable(h.world, 'outbox').has(id)).toBe(true)

    h.mode.current = 'ok'
    const retry = await h.outbox.enqueue([input()])
    expect(retry.rows).toEqual([{ id, status: 'queued' }])
    expect(h.outbox.pendingCount()).toBe(1)
    expect(ncTable(h.world, 'outbox').size).toBe(1)
  })

  it('a lookup that FAILS is not "absent": the row stays failed and nothing is written over it', async () => {
    const h = harness()
    const id = outboxEntryId(input())
    h.mode.current = 'lands-then-fails'
    expect((await h.outbox.enqueue([input()])).rows[0]?.status).toBe('failed')
    const putsBefore = h.mode.puts

    // The row may already have been SENT by now; the store cannot say. Writing it again would put
    // it back to pending and send it twice.
    h.mode.current = 'ok'
    h.mode.lookupFails = true
    const unknown = await h.outbox.enqueue([input()])
    expect(unknown.inserted).toBe(0)
    expect(unknown.rows).toEqual([
      { id, status: 'failed', error: expect.stringContaining('could not be confirmed') },
    ])
    expect(h.mode.puts).toBe(putsBefore)

    // Once the store answers, the landed row is adopted, still without a second write.
    h.mode.lookupFails = false
    expect((await h.outbox.enqueue([input()])).rows).toEqual([{ id, status: 'queued' }])
    expect(h.mode.puts).toBe(putsBefore)
  })
})
