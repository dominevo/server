import { describe, expect, it } from 'vitest'
import { DASHBOARDS_NOT_READY, isNotReady, NOT_READY_RETRY } from '../read-errors'

const notReady = Object.assign(new Error('x'), { data: { i18n: { code: DASHBOARDS_NOT_READY } } })

describe('a failed read', () => {
  it('is asked again only while the hub is not ready, a few times, further apart', () => {
    expect([0, 1, 2, 3].map((n) => NOT_READY_RETRY.retry(n, notReady))).toEqual([
      true,
      true,
      true,
      false,
    ])
    expect([0, 1, 2].map(NOT_READY_RETRY.retryDelay)).toEqual([1_000, 2_000, 4_000])
    expect(NOT_READY_RETRY.retry(0, new Error('down'))).toBe(false)
  })

  it('is "not ready" only by its code', () => {
    expect(isNotReady(notReady)).toBe(true)
    for (const other of [null, 'x', new Error(DASHBOARDS_NOT_READY), { data: null }]) {
      expect(isNotReady(other)).toBe(false)
    }
  })
})
