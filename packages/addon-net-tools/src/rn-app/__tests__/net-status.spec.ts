import { describe, expect, it } from 'vitest'
import { keyStatus, stepStatus } from '../net-status.js'

describe('status of a host fact', () => {
  it('maps a setup step: passed online, to do degraded, failed failed, not checked unknown', () => {
    expect(stepStatus('ok')).toBe('online')
    expect(stepStatus('todo')).toBe('degraded')
    expect(stepStatus('failed')).toBe('failed')
    expect(stepStatus('unknown')).toBe('unknown')
  })

  it('a step nobody answered is never offline', () => {
    for (const state of ['ok', 'todo', 'failed', 'unknown'] as const)
      expect(stepStatus(state)).not.toBe('offline')
  })

  it('a confirmed fingerprint is online, an unconfirmed one degraded', () => {
    expect(keyStatus('pinned')).toBe('online')
    expect(keyStatus('unconfirmed')).toBe('degraded')
  })
})
