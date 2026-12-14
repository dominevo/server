import { readLockOperation } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { lockPrincipalOf } from '../lock-principal.js'

const AT = 1_700_000_000_000
const alice = { kind: 'lock-user', userRef: '3', name: 'Alice', method: 'pin', source: 'matter' }
const slice = (state: string, at: number, operation = 'unlock') => ({
  state,
  lastOperation: { operation, at, principal: alice },
})

describe('lockPrincipalOf', () => {
  it('is undefined for a sensor that is not a lock', () => {
    expect(lockPrincipalOf('contact', slice('unlocked', AT), AT)).toBeUndefined()
  })

  it('names the user when the operation explains the edge', () => {
    expect(lockPrincipalOf('lock', slice('unlocked', AT - 500), AT)).toEqual(alice)
  })

  it('reads a stale operation as nobody (an old Alice is not the cause of this edge)', () => {
    expect(lockPrincipalOf('lock', slice('unlocked', AT - 60_000), AT)).toBeNull()
  })

  it('reads an operation that leads elsewhere as nobody', () => {
    expect(lockPrincipalOf('lock', slice('locked', AT, 'unlock'), AT)).toBeNull()
  })

  it('reads a lock that reports no operation as nobody', () => {
    expect(lockPrincipalOf('lock', { state: 'unlocked' }, AT)).toBeNull()
  })
})

describe('readLockOperation freshness', () => {
  it('distinguishes unreported (nothing to wait for) from stale (a report may follow)', () => {
    expect(readLockOperation({ state: 'unlocked' }, AT).freshness).toBe('unreported')
    expect(readLockOperation(slice('unlocked', AT - 60_000), AT).freshness).toBe('stale')
    expect(readLockOperation(slice('unlocked', AT), AT).freshness).toBe('current')
  })
})
