import { lockCredentialsCapability, type LockCredentialsRefusal } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  changeOutcome,
  hasLockCredentialsBinding,
  lockAccessTabVisible,
  pinProblem,
  PIN_PATTERN,
  refreshedState,
  refusalMessage,
  userLabel,
  userNameProblem,
} from '../lock-access-model'

const ALL_REFUSALS: readonly LockCredentialsRefusal[] = [
  'unsupported',
  'read-only',
  'not-found',
  'refresh-first',
  'no-free-slot',
  'stale-table',
  'rejected',
]

describe('Access tab visibility', () => {
  const bound = [{ capName: 'lock-control' }, { capName: 'lock-credentials' }]
  it('shows for an admin, a present cap and a bound device', () => {
    expect(lockAccessTabVisible({ isAdmin: true, presence: 'present', entries: bound })).toBe(true)
  })
  it('hides for a non-admin', () => {
    expect(lockAccessTabVisible({ isAdmin: false, presence: 'present', entries: bound })).toBe(
      false,
    )
  })
  it('hides while the registry has not answered, or when it failed (D315)', () => {
    for (const presence of ['pending', 'unknown', 'absent'] as const) {
      expect(lockAccessTabVisible({ isAdmin: true, presence, entries: bound })).toBe(false)
    }
  })
  it('hides without a lock-credentials binding, and while the bindings are unanswered', () => {
    expect(hasLockCredentialsBinding([{ capName: 'lock-control' }])).toBe(false)
    expect(hasLockCredentialsBinding(undefined)).toBe(false)
  })
})

describe('PIN validation', () => {
  it('uses the same pattern as the cap schema', () => {
    const schema = lockCredentialsCapability.methods.setCredential.input
    for (const pin of ['1234', '1234567890', '123', '12345678901', '12a4', '', ' 1234']) {
      const schemaOk = schema.safeParse({ deviceId: 1, userIndex: 1, kind: 'pin', pin }).success
      expect(PIN_PATTERN.test(pin)).toBe(schemaOk)
    }
  })
  it('names the problem without echoing the value', () => {
    expect(pinProblem('1234')).toBeNull()
    expect(pinProblem('12')).toBe('length')
    expect(pinProblem('12345678901')).toBe('length')
    expect(pinProblem('12a4')).toBe('not-digits')
  })
})

describe('user name', () => {
  it('is 1..10 characters after trimming', () => {
    expect(userNameProblem('  ')).toBe('empty')
    expect(userNameProblem('Anna')).toBeNull()
    expect(userNameProblem('1234567890')).toBeNull()
    expect(userNameProblem('12345678901')).toBe('too-long')
  })
  it('a null name reads as the slot', () => {
    expect(userLabel({ name: null, userIndex: 3 })).toEqual({ kind: 'slot', userIndex: 3 })
    expect(userLabel({ name: 'Anna', userIndex: 1 })).toEqual({ kind: 'named', name: 'Anna' })
  })
})

describe('last read', () => {
  it('null is never read, not zero', () => {
    expect(refreshedState(null)).toEqual({ kind: 'never' })
    expect(refreshedState(5)).toEqual({ kind: 'at', at: 5 })
  })
})

describe('refusal mapping', () => {
  it('every reason has its own message key', () => {
    const keys = ALL_REFUSALS.map((r) => refusalMessage(r, null).key)
    expect(new Set(keys).size).toBe(ALL_REFUSALS.length)
    for (const k of keys) expect(k.startsWith('lockAccess.refusal.')).toBe(true)
  })
  it('only a rejection carries the lock code, in its own message', () => {
    expect(refusalMessage('rejected', 133)).toEqual({
      key: 'lockAccess.refusal.rejectedCode',
      values: { code: 133 },
    })
    expect(refusalMessage('rejected', null).key).toBe('lockAccess.refusal.rejected')
    expect(refusalMessage('no-free-slot', 7).values).toEqual({})
  })
  it('a stale table and a never-read table offer the refresh button, nothing else does', () => {
    for (const reason of ALL_REFUSALS) {
      const out = changeOutcome({ ok: false, reason, code: null })
      expect(out.ok).toBe(false)
      if (!out.ok) {
        expect(out.offerRefresh).toBe(reason === 'stale-table' || reason === 'refresh-first')
      }
    }
  })
  it('a success is a success', () => {
    expect(changeOutcome({ ok: true, userIndex: 1 })).toEqual({ ok: true })
  })
})
