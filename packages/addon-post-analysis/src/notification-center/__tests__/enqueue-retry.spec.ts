/**
 * planning#1505 — what a producer's retry state belongs to: one rule, as it reads NOW. An edit, a
 * removal or a disable lets go of the rows held for it, so nothing old is sent late.
 */
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { EnqueueRetry, enqueueRetryKey } from '../enqueue-retry.js'
import type { NcOutboxEnqueueInput } from '../outbox.js'
import { failedResult } from './enqueue-fixtures.js'

const ROW = { ruleId: 'r1', targetId: 't' } as unknown as NcOutboxEnqueueInput
const RULE = { id: 'r1', name: 'a' }

function fail(retry: EnqueueRetry, rule: { readonly id: string }, window: number): void {
  retry.settle(enqueueRetryKey(rule, window), [ROW], failedResult(), makeSilentLogger(), 1, {})
}

describe('EnqueueRetry belongs to the rule as it reads now (planning#1505)', () => {
  it('holds the rows of a refused window for the same rule', () => {
    const retry = new EnqueueRetry()
    fail(retry, RULE, 100)
    expect(retry.held(enqueueRetryKey(RULE, 100))).toEqual([ROW])
  })

  it('an edited rule finds nothing held, and its old entry is gone', () => {
    const retry = new EnqueueRetry()
    fail(retry, RULE, 100)
    const edited = { ...RULE, name: 'b' }
    expect(retry.held(enqueueRetryKey(edited, 100))).toBeUndefined()
    expect(retry.held(enqueueRetryKey(RULE, 100))).toBeUndefined()
  })

  it('retain drops every rule that is no longer live (removed or disabled), and keeps the rest', () => {
    const retry = new EnqueueRetry()
    const other = { id: 'r2' }
    fail(retry, RULE, 100)
    fail(retry, other, 100)
    retry.retain(['r2'])
    expect(retry.held(enqueueRetryKey(RULE, 100))).toBeUndefined()
    expect(retry.held(enqueueRetryKey(other, 100))).toEqual([ROW])
  })

  it('forget drops one rule', () => {
    const retry = new EnqueueRetry()
    fail(retry, RULE, 100)
    retry.forget('r1')
    expect(retry.held(enqueueRetryKey(RULE, 100))).toBeUndefined()
  })

  it('a window held for over an hour is abandoned on the record, never retried forever', () => {
    let clock = 1_000
    const retry = new EnqueueRetry(() => clock)
    const error = vi.fn()
    const logger = { ...makeSilentLogger(), error }
    fail(retry, RULE, 100)
    clock += 30 * 60_000
    retry.retain(['r1'], logger)
    expect(retry.held(enqueueRetryKey(RULE, 100))).toEqual([ROW])
    clock += 31 * 60_000
    retry.retain(['r1'], logger)
    expect(retry.held(enqueueRetryKey(RULE, 100))).toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
  })
})
